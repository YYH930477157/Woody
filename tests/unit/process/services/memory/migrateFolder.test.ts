import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyLegacyNotes } from '@process/services/memory/migrateFolder';
import { legacyMemoryDirectory, memoryDirectory } from '@process/services/memory/paths';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'woody-memory-migrate-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function snapshot(directory: string): Record<string, Buffer> {
  const result: Record<string, Buffer> = {};
  for (const name of fs.readdirSync(directory).toSorted()) {
    result[name] = fs.readFileSync(path.join(directory, name));
  }
  return result;
}

describe('copying legacy memory notes', () => {
  it('copies missing notes with mtime, updates MEMORY.md, and leaves source unchanged', async () => {
    const from = path.join(root, 'old');
    const to = path.join(root, 'new');
    fs.mkdirSync(from, { recursive: true });
    fs.mkdirSync(to, { recursive: true });

    const past = new Date('2024-03-15T10:20:30.000Z');
    const oldCopied = '---\nname: Copied\n---\n\nCopied body\n';
    const newExisting = '---\nname: New Existing\n---\n\nNew body\n';
    fs.writeFileSync(path.join(from, 'existing.md'), '---\nname: Old Existing\n---\n\nOld body\n');
    fs.writeFileSync(path.join(from, 'copied.md'), oldCopied);
    fs.utimesSync(path.join(from, 'copied.md'), past, past);
    fs.writeFileSync(
      path.join(from, 'MEMORY.md'),
      '# Project notes\n- [Old Existing](existing.md) — old\n- [Copied](copied.md) — from old index\n'
    );
    const before = snapshot(from);

    fs.writeFileSync(path.join(to, 'existing.md'), newExisting);
    fs.writeFileSync(path.join(to, 'MEMORY.md'), '- [New Existing](existing.md) — keep new\n');

    expect(await copyLegacyNotes(from, to)).toBe(1);
    expect(fs.readFileSync(path.join(to, 'existing.md'), 'utf8')).toBe(newExisting);
    expect(fs.readFileSync(path.join(to, 'copied.md'), 'utf8')).toBe(oldCopied);
    expect(fs.statSync(path.join(to, 'copied.md')).mtimeMs).toBe(past.getTime());
    expect(fs.readFileSync(path.join(to, 'MEMORY.md'), 'utf8')).toBe(
      '- [New Existing](existing.md) — keep new\n- [Copied](copied.md) — from old index\n'
    );
    const marker = fs.readFileSync(path.join(to, '.woody-migrated'), 'utf8');
    expect(marker).toContain(from);
    expect(marker).toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(snapshot(from)).toEqual(before);
  });

  it('copies nothing on a second call even after deleting a copied note', async () => {
    const from = path.join(root, 'old');
    const to = path.join(root, 'new');
    fs.mkdirSync(from, { recursive: true });
    fs.writeFileSync(path.join(from, 'note.md'), '---\nname: Note\n---\n\nBody\n');

    expect(await copyLegacyNotes(from, to)).toBe(1);
    fs.rmSync(path.join(to, 'note.md'));

    expect(await copyLegacyNotes(from, to)).toBe(0);
    expect(fs.existsSync(path.join(to, 'note.md'))).toBe(false);
  });

  it('creates nothing for an ASCII workspace or an empty, missing, or index-only old folder', async () => {
    const env = { AIONRS_MEMORY_DIR: path.join(root, 'base') };
    const asciiLegacy = legacyMemoryDirectory('D:\\work', 'ignored', env);
    const asciiNew = memoryDirectory('D:\\work', 'ignored', env);
    expect(asciiLegacy).toBe(asciiNew);
    expect(await copyLegacyNotes(asciiLegacy, asciiNew)).toBe(0);
    expect(fs.existsSync(asciiNew)).toBe(false);

    const missingTo = path.join(root, 'target-missing');
    expect(await copyLegacyNotes(path.join(root, 'missing'), missingTo)).toBe(0);
    expect(fs.existsSync(missingTo)).toBe(false);

    const emptyFrom = path.join(root, 'empty');
    const emptyTo = path.join(root, 'target-empty');
    fs.mkdirSync(emptyFrom, { recursive: true });
    expect(await copyLegacyNotes(emptyFrom, emptyTo)).toBe(0);
    expect(fs.existsSync(emptyTo)).toBe(false);

    const indexOnlyFrom = path.join(root, 'index-only');
    const indexOnlyTo = path.join(root, 'target-index-only');
    fs.mkdirSync(path.join(indexOnlyFrom, 'nested.md'), { recursive: true });
    fs.writeFileSync(path.join(indexOnlyFrom, 'MEMORY.md'), '# Header\n');
    fs.writeFileSync(path.join(indexOnlyFrom, 'notes.txt'), 'ignored');
    expect(await copyLegacyNotes(indexOnlyFrom, indexOnlyTo)).toBe(0);
    expect(fs.existsSync(indexOnlyTo)).toBe(false);
  });

  it('builds fallback index lines and skips case-insensitive collisions and non-regular files', async () => {
    const from = path.join(root, 'old');
    const to = path.join(root, 'new');
    fs.mkdirSync(path.join(from, 'subdir.md'), { recursive: true });
    fs.mkdirSync(to, { recursive: true });

    fs.writeFileSync(path.join(from, 'Same.md'), 'Old Same');
    fs.writeFileSync(
      path.join(from, 'unindexed.md'),
      '---\nname: Unindexed\ndescription: from frontmatter\n---\n\nBody\n'
    );
    fs.writeFileSync(path.join(from, 'plain.md'), 'Just body');
    fs.writeFileSync(path.join(from, 'notes.txt'), 'ignored');
    fs.writeFileSync(path.join(from, 'memory.md'), 'ignored index');
    fs.writeFileSync(path.join(to, 'same.md'), 'Keep Same');

    expect(await copyLegacyNotes(from, to)).toBe(2);
    expect(fs.readFileSync(path.join(to, 'same.md'), 'utf8')).toBe('Keep Same');
    expect(fs.existsSync(path.join(to, 'subdir.md'))).toBe(false);
    expect(fs.existsSync(path.join(to, 'notes.txt'))).toBe(false);
    expect(fs.readFileSync(path.join(to, 'MEMORY.md'), 'utf8')).toBe(
      '- [plain](plain.md)\n- [Unindexed](unindexed.md) — from frontmatter\n'
    );
  });

  it('rejects when the destination folder cannot be created', async () => {
    const from = path.join(root, 'old');
    const blockingFile = path.join(root, 'blocked');
    fs.mkdirSync(from, { recursive: true });
    fs.writeFileSync(path.join(from, 'note.md'), '---\nname: Note\n---\n\nBody\n');
    fs.writeFileSync(blockingFile, 'not a directory');

    await expect(copyLegacyNotes(from, blockingFile)).rejects.toThrow();
  });
});
