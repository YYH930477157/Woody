import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createExpertsStore } from '@process/services/codebaseMemory/experts';

const file = {
  version: 1 as const,
  experts: [{ id: 'sensor', name: 'Sensor 专家', summary: 'Sensor sampling', paths: ['sensor.c'] }],
  shared: [],
};
const looksLikeText = (bytes: Buffer) => !bytes.includes(0);
let root: string;

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'woody-experts-')));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('module experts store', () => {
  const store = createExpertsStore({ canonical: (repoPath) => fs.realpathSync.native(repoPath), looksLikeText });

  it('reports no saved experts and the feature cards a project already has', () => {
    fs.mkdirSync(path.join(root, '.woody', 'features'), { recursive: true });
    for (const name of ['sensor.md', 'power-save.md', 'Notes.md', 'readme.txt']) {
      fs.writeFileSync(path.join(root, '.woody', 'features', name), '# card\n');
    }
    expect(store.read(root)).toEqual({
      file: path.join(root, '.woody', 'experts.json'),
      saved: null,
      cards: ['power-save', 'sensor'],
      business: false,
    });
  });

  it('tells whether the project has a business overview', () => {
    fs.mkdirSync(path.join(root, '.woody', 'business.md'), { recursive: true });
    // A folder with the overview's name is not an overview.
    expect(store.read(root).business).toBe(false);
    fs.rmSync(path.join(root, '.woody', 'business.md'), { recursive: true });
    fs.writeFileSync(path.join(root, '.woody', 'business.md'), '# Business overview\n');
    expect(store.read(root).business).toBe(true);
    expect(store.save(root, file).business).toBe(true);
  });

  it('saves the list as formatted JSON in .woody and reads it back', () => {
    const state = store.save(root, file);
    expect(state.saved).toEqual(file);
    const written = fs.readFileSync(path.join(root, '.woody', 'experts.json'), 'utf8');
    expect(written).toBe(`${JSON.stringify(file, null, 2)}\n`);
    expect(fs.readdirSync(path.join(root, '.woody'))).toEqual(['experts.json']);
    expect(store.read(root).saved).toEqual(file);
  });

  it('never overwrites a file it cannot read', () => {
    fs.mkdirSync(path.join(root, '.woody'));
    fs.writeFileSync(path.join(root, '.woody', 'experts.json'), '{ broken');
    expect(() => store.read(root)).toThrow('not valid JSON');
    expect(() => store.save(root, file)).toThrow('not valid JSON');
    expect(fs.readFileSync(path.join(root, '.woody', 'experts.json'), 'utf8')).toBe('{ broken');
  });

  it('refuses invalid experts before writing anything', () => {
    expect(() => store.save(root, { ...file, experts: [{ ...file.experts[0], paths: ['../x.c'] }] })).toThrow(
      'invalid paths'
    );
    expect(fs.existsSync(path.join(root, '.woody'))).toBe(false);
  });

  it('reads a file this process sees as ciphertext through the plain reader', () => {
    fs.mkdirSync(path.join(root, '.woody'));
    fs.writeFileSync(path.join(root, '.woody', 'experts.json'), Buffer.from([1, 0, 2, 0]));
    expect(() => store.read(root)).toThrow('PowerShell 7 was not found');
    const plain = createExpertsStore({
      canonical: (repoPath) => repoPath,
      looksLikeText,
      plainReader: () => Buffer.from(JSON.stringify(file)),
    });
    expect(plain.read(root).saved).toEqual(file);
    const stillCipher = createExpertsStore({
      canonical: (repoPath) => repoPath,
      looksLikeText,
      plainReader: () => Buffer.from([0]),
    });
    expect(() => stillCipher.read(root)).toThrow('also reads it as ciphertext');
  });

  it('refuses an experts file larger than the plain reader returns', () => {
    fs.mkdirSync(path.join(root, '.woody'));
    fs.writeFileSync(path.join(root, '.woody', 'experts.json'), ' '.repeat(64 * 1024 + 1));
    expect(() => store.read(root)).toThrow('larger than 64 KB');
  });

  it('repairs a drifted v2/grouped experts file back into valid v1 without losing experts', () => {
    fs.mkdirSync(path.join(root, '.woody'));
    fs.writeFileSync(
      path.join(root, '.woody', 'experts.json'),
      JSON.stringify({
        version: 2,
        experts: [{ id: 'sensor', name: 'Sensor 专家', summary: 'Sensor sampling', paths: ['sensor.c'] }],
        shared: { common: ['common.h'] },
      })
    );
    expect(() => store.read(root)).toThrow('Unsupported version; expected 1');
    const repaired = store.repair(root);
    expect(repaired.saved).toEqual({
      version: 1,
      experts: [{ id: 'sensor', name: 'Sensor 专家', summary: 'Sensor sampling', paths: ['sensor.c'] }],
      shared: ['common.h'],
    });
    expect(store.read(root).saved).toEqual(repaired.saved);
  });

  it('refuses to repair invalid JSON syntax and preserves the original bytes', () => {
    fs.mkdirSync(path.join(root, '.woody'));
    fs.writeFileSync(path.join(root, '.woody', 'experts.json'), '{ broken');
    expect(() => store.repair(root)).toThrow('not valid JSON');
    expect(fs.readFileSync(path.join(root, '.woody', 'experts.json'), 'utf8')).toBe('{ broken');
  });

  it('resets an unreadable experts file cleanly while keeping existing feature cards', () => {
    fs.mkdirSync(path.join(root, '.woody', 'features'), { recursive: true });
    fs.writeFileSync(path.join(root, '.woody', 'features', 'sensor.md'), '# card\n');
    const raw = '{ "version": 2, "experts": [] }';
    fs.writeFileSync(path.join(root, '.woody', 'experts.json'), raw);
    const backup = path.join(root, '.woody', 'experts.json.bak');
    const reset = store.reset(root);
    expect(reset).toEqual({
      file: path.join(root, '.woody', 'experts.json'),
      saved: null,
      cards: ['sensor'],
      business: false,
      backup,
    });
    expect(fs.existsSync(path.join(root, '.woody', 'experts.json'))).toBe(false);
    expect(fs.readFileSync(backup, 'utf8')).toBe(raw);
    expect(store.read(root).saved).toBeNull();
  });

  it('backs up the original file, overwrites an older backup, and reports dropped entries on repair', () => {
    const woodyDir = path.join(root, '.woody');
    const expertsPath = path.join(woodyDir, 'experts.json');
    const backupPath = path.join(woodyDir, 'experts.json.bak');
    fs.mkdirSync(woodyDir, { recursive: true });
    fs.writeFileSync(backupPath, 'older backup');
    const originalBytes = JSON.stringify({
      version: 2,
      experts: [
        { id: 'sensor', name: 'Sensor 专家', summary: 'Sensor sampling', paths: ['sensor.c'] },
        { id: '!!!', name: 'Invalid id', summary: 'Dropped', paths: ['a.c'] },
        { id: 'no-paths', name: 'No paths', summary: 'Dropped', paths: [] },
      ],
      shared: [],
    });
    fs.writeFileSync(expertsPath, originalBytes);

    const repaired = store.repair(root);
    expect(repaired.backup).toBe(backupPath);
    expect(repaired.dropped).toBe(2);
    expect(repaired.saved?.experts).toHaveLength(1);
    expect(fs.readFileSync(backupPath, 'utf8')).toBe(originalBytes);
  });

  it('moves experts.json to experts.json.bak on reset and returns no backup when no file exists', () => {
    const woodyDir = path.join(root, '.woody');
    const expertsPath = path.join(woodyDir, 'experts.json');
    const backupPath = path.join(woodyDir, 'experts.json.bak');

    const missingReset = store.reset(root);
    expect(missingReset.backup).toBeUndefined();
    expect('backup' in missingReset).toBe(false);
    expect(fs.existsSync(backupPath)).toBe(false);

    fs.mkdirSync(woodyDir, { recursive: true });
    fs.writeFileSync(backupPath, 'stale backup');
    const originalBytes = '{ "version": 2, "experts": [{ "id": "a" }] }';
    fs.writeFileSync(expertsPath, originalBytes);

    const reset = store.reset(root);
    expect(reset.backup).toBe(backupPath);
    expect(fs.existsSync(expertsPath)).toBe(false);
    expect(fs.readFileSync(backupPath, 'utf8')).toBe(originalBytes);
  });
});
