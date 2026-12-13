import { constants, type Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { INDEX_FILE, indexLine, parseMemory, updateIndex } from './store';

const MARKER_FILE = '.woody-migrated';

type SourceNote = { file: string; source: string; stat: Stats };

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function readDirOrEmpty(directory: string): Promise<string[]> {
  try {
    return await fs.readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

async function readTextOrMissing(file: string): Promise<string | undefined> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function listSourceNotes(directory: string): Promise<SourceNote[]> {
  const names = await readDirOrEmpty(directory);
  const candidates = names
    .filter((file) => /\.md$/i.test(file) && file.toLowerCase() !== INDEX_FILE.toLowerCase())
    .toSorted();
  if (!candidates.length) return [];
  const inspected = await Promise.all(
    candidates.map(async (file): Promise<SourceNote | undefined> => {
      const source = path.join(directory, file);
      try {
        const stat = await fs.lstat(source);
        return stat.isFile() ? { file, source, stat } : undefined;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw error;
      }
    })
  );
  return inspected.filter((item): item is SourceNote => item !== undefined);
}

async function copyOneNote(note: SourceNote, to: string, oldIndexLines: readonly string[]): Promise<boolean> {
  const target = path.join(to, note.file);
  try {
    await fs.copyFile(note.source, target, constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  }
  const link = `](${note.file})`;
  let line = oldIndexLines.find((item) => item.includes(link));
  if (!line) {
    const parsed = parseMemory(await fs.readFile(target, 'utf8'));
    const entry = { name: parsed.name || note.file.replace(/\.md$/i, ''), description: parsed.description || '' };
    line = indexLine(entry, note.file);
  }
  await fs.utimes(target, note.stat.atime, note.stat.mtime);
  await updateIndex(to, note.file, line);
  return true;
}

/**
 * Copy legacy memory notes once from an old sanitized folder into the new hashed folder.
 * Existing files in `to` are never overwritten and `from` is never modified or deleted.
 */
export async function copyLegacyNotes(from: string, to: string): Promise<number> {
  if (from === to) return 0;
  if (await exists(path.join(to, MARKER_FILE))) return 0;

  const notes = await listSourceNotes(from);
  if (!notes.length) return 0;

  await fs.mkdir(to, { recursive: true });
  const existing = new Set((await readDirOrEmpty(to)).map((name) => name.toLowerCase()));
  const oldIndex = await readTextOrMissing(path.join(from, INDEX_FILE));
  const oldIndexLines = oldIndex ? oldIndex.split(/\r?\n/) : [];

  let copied = 0;
  for (const note of notes) {
    const key = note.file.toLowerCase();
    if (existing.has(key)) continue;
    // One at a time: each copied note updates MEMORY.md.
    // eslint-disable-next-line no-await-in-loop
    const wasCopied = await copyOneNote(note, to, oldIndexLines);
    existing.add(key);
    if (wasCopied) copied++;
  }

  const marker = `from: ${from}\nmigratedAt: ${new Date().toISOString()}\n`;
  await fs.writeFile(path.join(to, MARKER_FILE), marker, 'utf8');
  return copied;
}
