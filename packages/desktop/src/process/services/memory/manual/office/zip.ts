/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Reading and writing Office packages (zip archives) whole, so unchanged parts stay as they are. */

import fs from 'fs';
import yauzl from 'yauzl';
import { crc32, deflateRawSync } from 'zlib';

export type ZipEntry = { name: string; data: Buffer };

const FILE_MAX_BYTES = 100 * 1024 * 1024;
const TOTAL_MAX_BYTES = 400 * 1024 * 1024;

/** Every file in the archive, in its order. */
export async function readZip(file: string): Promise<ZipEntry[]> {
  const stat = await fs.promises.stat(file);
  if (stat.size > FILE_MAX_BYTES) throw new Error('manual.tooLarge');
  const buffer = await fs.promises.readFile(file);
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (openError, zip) => {
      if (openError || !zip) {
        reject(new Error('manual.unreadable'));
        return;
      }
      const entries: ZipEntry[] = [];
      let total = 0;
      const fail = (reason: string) => {
        zip.close();
        reject(new Error(reason));
      };
      zip.on('entry', (entry: yauzl.Entry) => {
        if (entry.fileName.endsWith('/')) {
          zip.readEntry();
          return;
        }
        zip.openReadStream(entry, (streamError, stream) => {
          if (streamError || !stream) {
            fail('manual.unreadable');
            return;
          }
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => {
            total += chunk.length;
            if (total > TOTAL_MAX_BYTES) {
              stream.destroy();
              fail('manual.tooLarge');
              return;
            }
            chunks.push(chunk);
          });
          stream.on('error', () => fail('manual.unreadable'));
          stream.on('end', () => {
            entries.push({ name: entry.fileName, data: Buffer.concat(chunks) });
            zip.readEntry();
          });
        });
      });
      zip.on('end', () => resolve(entries));
      zip.on('error', () => fail('manual.unreadable'));
      zip.readEntry();
    });
  });
}

/** 1980-01-01, the earliest date a zip can hold: the same content gives the same file. */
const DOS_DATE = 0x21;
const UTF8_NAMES = 0x0800;

/** The archive as bytes. */
export function zipBytes(entries: readonly ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const packed = deflateRawSync(data);
    const head = Buffer.alloc(26);
    head.writeUInt16LE(20, 0);
    head.writeUInt16LE(UTF8_NAMES, 2);
    head.writeUInt16LE(8, 4);
    head.writeUInt16LE(DOS_DATE, 8);
    head.writeUInt32LE(crc32(data), 10);
    head.writeUInt32LE(packed.length, 14);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt16LE(nameBytes.length, 22);
    parts.push(Buffer.from('PK\x03\x04', 'latin1'), head, nameBytes, packed);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), head, tail, nameBytes);
    offset += 4 + head.length + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** Writes through a temporary file, so a failure never leaves half a document. */
export async function writeZip(file: string, entries: readonly ZipEntry[]): Promise<void> {
  const tmp = `${file}.tmp`;
  await fs.promises.writeFile(tmp, zipBytes(entries));
  try {
    await fs.promises.rename(tmp, file);
  } catch (error) {
    await fs.promises.rm(tmp, { force: true });
    throw error;
  }
}
