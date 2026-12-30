/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  insideOf,
  isText,
  lookInto,
  nameInside,
  readAround,
  readLines,
} from '../../../packages/manual-app/src/main/projects/scan';
import {
  createProjectStore,
  createSettingsStore,
  hideFromGit,
} from '../../../packages/manual-app/src/main/projects/store';

let root: string;
const folder = (...names: string[]): string => {
  const dir = path.join(root, ...names);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const write = (file: string, content: string | Buffer): string => {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-app-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the projects', () => {
  const input = (name: string, code: string) => ({ name, code, requirements: '', output: path.join(root, 'out') });

  it('are kept, the one used last first', () => {
    let time = 0;
    const store = createProjectStore(root, () => ++time);
    const first = store.save(input('A', folder('a')));
    store.save(input('B', folder('b')));
    store.touch(first.id);

    expect(
      createProjectStore(root)
        .list()
        .map(({ name }) => name)
    ).toEqual(['A', 'B']);
  });

  it('refuse a code folder another project has, however it is written', () => {
    const store = createProjectStore(root);
    const code = folder('Code');
    store.save(input('A', code));

    expect(() => store.save(input('B', `${code.toUpperCase()}${path.sep}`))).toThrow('sameCode');
  });

  it.each([
    ['noName', { name: '  ' }],
    ['noCode', { code: 'C:\\no\\such\\folder' }],
    ['noRequirements', { requirements: 'C:\\no\\such\\folder' }],
    ['noOutput', { output: 'relative' }],
    ['noProject', { id: 'unknown' }],
  ])('say %s when that is wrong', (error, wrong) => {
    expect(() => createProjectStore(root).save({ ...input('A', folder('a')), ...wrong })).toThrow(error);
  });

  it('start the time anew with another code folder only', () => {
    const store = createProjectStore(root);
    const { id } = store.save(input('A', folder('a')));
    store.spent(id, 5000);

    expect(store.save({ ...input('Renamed', folder('a')), id }).spent_ms).toBe(5000);
    expect(store.save({ ...input('Renamed', folder('b')), id }).spent_ms).toBe(0);
  });

  it('are none when the file is broken', () => {
    write('projects.json', '{"projects": [{"id": 1}, ');

    expect(createProjectStore(root).list()).toEqual([]);
  });

  it('leave a .gitignore of the user alone', async () => {
    const code = folder('a');
    await hideFromGit(code);
    const file = path.join(code, '.woody', 'manual', '.gitignore');
    expect(fs.readFileSync(file, 'utf8')).toContain('\n*\n');

    fs.writeFileSync(file, 'mine');
    await hideFromGit(code);
    expect(fs.readFileSync(file, 'utf8')).toBe('mine');
  });
});

describe('the settings', () => {
  it('begin in the language of the computer and keep the choice', () => {
    expect(createSettingsStore(root, 'zh-TW').get()).toEqual({ language: 'zh-CN', theme: 'system' });
    createSettingsStore(root, 'zh-CN').save({ language: 'en-US', theme: 'dark' });

    expect(createSettingsStore(root, 'zh-CN').get()).toEqual({ language: 'en-US', theme: 'dark' });
  });

  it('do not lose the model when something else is saved', () => {
    const store = createSettingsStore(root, 'de-DE');
    store.setModel('large');
    store.save({ theme: 'light' });

    expect([store.model(), store.get().language]).toEqual(['large', 'en-US']);
  });
});

describe('a chosen folder', () => {
  it('is counted without what was built and what is hidden', async () => {
    write('code/src/main.c', 'int main;');
    write('code/build/copy.c', 'int copy;');
    write('code/.git/hook.c', 'int hook;');
    write('code/readme.txt', 'text');

    expect(await lookInto(path.join(root, 'code'), 'code')).toMatchObject({ exists: true, count: 1, encrypted: false });
  });

  it('offers the Excel files of the requirements, but no lock files of Excel', async () => {
    write('docs/list.xlsx', 'x');
    write('docs/~$list.xlsx', 'x');
    write('docs/spec.docx', 'x');

    const look = await lookInto(path.join(root, 'docs'), 'requirements');
    expect(look.count).toBe(2);
    expect(look.lists.map(({ name }) => name)).toEqual(['list.xlsx']);
  });

  it('tells when the source is encrypted', async () => {
    write('code/a.c', Buffer.from([0x62, 0x14, 0x00, 0x01, 0x02]));
    write('code/b.c', Buffer.from([0x62, 0x14, 0x00, 0x03, 0x04]));

    expect((await lookInto(path.join(root, 'code'), 'code')).encrypted).toBe(true);
  });

  it('is told not to be there', async () => {
    expect(await lookInto(path.join(root, 'gone'), 'code')).toMatchObject({ exists: false, count: 0 });
  });

  it('takes text in another encoding for text', () => {
    expect(isText(Buffer.from([0xcf, 0xd4, 0xca, 0xbe, 0x0a]))).toBe(true);
    expect(isText(new Uint8Array())).toBe(true);
  });
});

describe('places in the code', () => {
  const numbered = (count: number) => Array.from({ length: count }, (_, at) => `line ${at + 1}`).join('\n');

  it('are shown with the lines around them', async () => {
    write('code/a.c', numbered(40));

    const view = (await readAround(path.join(root, 'code'), 'a.c', 20))!;
    expect(view.first).toBe(15);
    expect(view.lines[view.hit!]).toBe('line 20');
  });

  it('at the start of a file are still marked', async () => {
    write('code/a.c', numbered(3));

    const view = (await readAround(path.join(root, 'code'), 'a.c', 2))!;
    expect([view.first, view.hit]).toEqual([1, 1]);
  });

  it('are read in GB18030 as well', async () => {
    write('code/a.c', Buffer.from([0xcf, 0xd4, 0xca, 0xbe]));

    expect((await readLines(path.join(root, 'code'), 'a.c', 1, 5))!.lines).toEqual(['显示']);
  });

  it('outside of the project stay unread', async () => {
    write('secret.txt', 'secret');
    const code = folder('code');

    expect(await readLines(code, '../secret.txt', 1, 5)).toBeNull();
    expect(insideOf(code, path.join(root, 'secret.txt'))).toBeNull();
    expect(nameInside(code, path.join(root, 'secret.txt'))).toBe('secret.txt');
  });

  it('are not shown for files that are no text', async () => {
    write('code/a.c', Buffer.from([1, 0, 2]));

    expect(await readLines(path.join(root, 'code'), 'a.c', 1, 5)).toBeNull();
  });
});
