/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  belongsToWorkbench,
  cleanAliases,
  normalizeProjectName,
  workbenchProjectNames,
} from '@/common/types/todo/workbench';
import { createWorkbenchStore, listDocuments } from '@process/services/todo/workbenchStore';

describe('workbench project names', () => {
  it('treats spellings that differ in spaces, case, width and joining marks as one project', () => {
    const key = normalizeProjectName('北辰 A1');
    for (const spelling of ['北辰A1', '北辰 a1', '北辰-A1', '北辰Ａ１', ' 北辰_A1 ']) {
      expect(normalizeProjectName(spelling)).toBe(key);
    }
    expect(normalizeProjectName('北辰 A2')).not.toBe(key);
  });

  it('matches a todo to the workbench name or one of its aliases, never an empty project', () => {
    const names = workbenchProjectNames('北辰 A1', ['BC-A1', '北辰A1', '']);
    expect(names).toEqual(['北辰 A1', 'BC-A1']);
    expect(belongsToWorkbench('bc a1', names)).toBe(true);
    expect(belongsToWorkbench('北辰A1', names)).toBe(true);
    expect(belongsToWorkbench('天枢', names)).toBe(false);
    expect(belongsToWorkbench(undefined, names)).toBe(false);
    expect(belongsToWorkbench('  ', names)).toBe(false);
  });

  it('stores aliases trimmed and capped, without repeats or the workbench name', () => {
    const long = 'x'.repeat(200);
    expect(cleanAliases([' BC-A1 ', 'bc a1', '北辰 A1', 3, long], '北辰A1')).toEqual(['BC-A1', 'x'.repeat(80)]);
    expect(cleanAliases(Array.from({ length: 40 }, (_, index) => `P${index}`))).toHaveLength(20);
  });
});

describe('workbench settings store', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'woody-workbench-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('gives defaults for a team without settings and keeps what was saved', () => {
    const store = createWorkbenchStore(path.join(dir, 'todo', 'workbench.json'));
    expect(store.get('team-1')).toEqual({ team_id: 'team-1', aliases: [], requirements_dir: null, updated_at: 0 });

    const requirements = path.join(dir, 'reqs');
    store.save({ team_id: 'team-1', aliases: ['BC-A1', '北辰 A1'], requirements_dir: requirements }, '北辰A1');
    store.save({ team_id: 'team-2', aliases: ['天枢'] });
    // Saving one part keeps the other.
    const saved = store.save({ team_id: 'team-1', aliases: ['BC-A1', 'BCA'] }, '北辰A1');
    expect(saved.requirements_dir).toBe(requirements);
    expect(saved.aliases).toEqual(['BC-A1', 'BCA']);
    expect(
      store
        .list()
        .map((entry) => entry.team_id)
        .toSorted()
    ).toEqual(['team-1', 'team-2']);

    expect(store.save({ team_id: 'team-1', requirements_dir: null }).requirements_dir).toBeNull();
    expect(store.remove('team-2')).toBe(true);
    expect(store.remove('team-2')).toBe(false);
    expect(store.list().map((entry) => entry.team_id)).toEqual(['team-1']);
  });

  it('refuses a relative requirement folder and a missing team id', () => {
    const store = createWorkbenchStore(path.join(dir, 'workbench.json'));
    expect(() => store.save({ team_id: 'team-1', requirements_dir: 'docs/reqs' })).toThrow(
      'workbench.folderNotAbsolute'
    );
    expect(() => store.save({ team_id: '' })).toThrow('workbench.teamRequired');
  });

  it('reads a damaged file as empty instead of failing', () => {
    const file = path.join(dir, 'workbench.json');
    writeFileSync(file, '{not json');
    expect(createWorkbenchStore(file).list()).toEqual([]);
    writeFileSync(file, JSON.stringify({ version: 1, workbenches: [{ team_id: '' }, { team_id: 't', aliases: [] }] }));
    expect(
      createWorkbenchStore(file)
        .list()
        .map((entry) => entry.team_id)
    ).toEqual(['t']);
  });
});

describe('workbench documents', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'woody-workbench-docs-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const write = (relative: string, modified: number) => {
    const file = path.join(dir, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, 'x');
    utimesSync(file, modified / 1000, modified / 1000);
  };

  it('lists office files, PDFs and text newest first, three folder levels down', async () => {
    write('需求规格说明书_v2.3.docx', 3_000_000);
    write('日冻结补冻需求.PDF', 2_000_000);
    write('协议/通信协议变更清单.xlsx', 4_000_000);
    write('a/b/c/第三层.md', 1_000_000);
    write('a/b/c/d/太深.md', 5_000_000);
    write('~$需求规格说明书_v2.3.docx', 6_000_000);
    write('.hidden/隐藏.docx', 6_000_000);
    write('node_modules/x.md', 6_000_000);
    write('程序.exe', 6_000_000);

    const list = await listDocuments(dir);
    expect(list.problem).toBeUndefined();
    expect(list.truncated).toBe(false);
    expect(list.files.map((file) => file.relative)).toEqual([
      '协议/通信协议变更清单.xlsx',
      '需求规格说明书_v2.3.docx',
      '日冻结补冻需求.PDF',
      'a/b/c/第三层.md',
    ]);
    expect(list.files[2]).toMatchObject({ ext: 'pdf', name: '日冻结补冻需求.PDF', size: 1 });
    expect(list.files[0].path).toBe(path.join(dir, '协议', '通信协议变更清单.xlsx'));
  });

  it('says when it stopped early, and when there is no folder to read', async () => {
    for (let index = 0; index < 5; index++) write(`doc${index}.txt`, 1_000_000 + index);
    const capped = await listDocuments(dir, 3);
    expect(capped.files).toHaveLength(3);
    expect(capped.truncated).toBe(true);

    expect(await listDocuments(null)).toEqual({ dir: null, files: [], truncated: false, problem: 'unset' });
    expect((await listDocuments(path.join(dir, 'gone'))).problem).toBe('missing');
    write('file.md', 1);
    expect((await listDocuments(path.join(dir, 'file.md'))).problem).toBe('missing');
  });
});
