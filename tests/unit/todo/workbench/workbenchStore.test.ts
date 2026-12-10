/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  belongsToWorkbench,
  cleanAliases,
  cleanPlaneProjects,
  normalizeProjectName,
  workbenchFor,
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
    const scope = { names };
    expect(belongsToWorkbench({ project: 'bc a1' }, scope)).toBe(true);
    expect(belongsToWorkbench({ project: '北辰A1' }, scope)).toBe(true);
    expect(belongsToWorkbench({ project: '天枢' }, scope)).toBe(false);
    expect(belongsToWorkbench({}, scope)).toBe(false);
    expect(belongsToWorkbench({ project: '  ' }, scope)).toBe(false);
  });

  it('stores aliases trimmed and capped, without repeats or the workbench name', () => {
    const long = 'x'.repeat(200);
    expect(cleanAliases([' BC-A1 ', 'bc a1', '北辰 A1', 3, long], '北辰A1')).toEqual(['BC-A1', 'x'.repeat(80)]);
    expect(cleanAliases(Array.from({ length: 40 }, (_, index) => `P${index}`))).toHaveLength(20);
  });
});

const fromMeter = (project: string) => ({ project, plane_ref: { connection_id: 'c1', project_id: 'p-meter' } });

describe('workbenches bound to Plane projects', () => {
  const meter = { connection_id: 'c1', project_id: 'p-meter', name: '电表项目', identifier: 'METER' };

  it('claims every work item of a bound project, whatever the project is called', () => {
    const scope = { names: ['北辰 A1'], plane_projects: [meter] };
    expect(belongsToWorkbench(fromMeter('电表项目（改名后）'), scope)).toBe(true);
    // Same project id on another Plane deployment is another project.
    expect(belongsToWorkbench({ project: 'x', plane_ref: { connection_id: 'c2', project_id: 'p-meter' } }, scope)).toBe(
      false
    );
  });

  it('keeps a work item of a project bound elsewhere off a workbench that only shares its name', () => {
    const named = { names: ['电表项目'], plane_projects: [], taken: [meter] };
    const bound = { names: ['北辰 A1'], plane_projects: [meter], taken: [] };
    expect(belongsToWorkbench(fromMeter('电表项目'), named)).toBe(false);
    expect(belongsToWorkbench(fromMeter('电表项目'), bound)).toBe(true);
    // An email todo of that name still belongs to the named workbench.
    expect(belongsToWorkbench({ project: '电表项目' }, named)).toBe(true);
  });

  it('places a todo on the bound workbench before one that matches its name', () => {
    const named = { id: 'named', names: ['电表项目'] };
    const bound = { id: 'bound', names: ['北辰 A1'], plane_projects: [meter] };
    expect(workbenchFor(fromMeter('电表项目'), [named, bound])?.id).toBe('bound');
    expect(workbenchFor({ project: '电表项目' }, [named, bound])?.id).toBe('named');
    expect(workbenchFor({ project: '天枢' }, [named, bound])).toBeNull();
  });

  it('stores bound projects complete, once each and capped', () => {
    const cleaned = cleanPlaneProjects([
      meter,
      { ...meter, name: 'again' },
      { connection_id: 'c1', name: 'no id' },
      null,
      'text',
      ...Array.from({ length: 30 }, (_, index) => ({
        connection_id: 'c1',
        project_id: `p${index}`,
        name: `P${index}`,
      })),
    ]);
    expect(cleaned[0]).toEqual(meter);
    expect(cleaned[1]).toEqual({ connection_id: 'c1', project_id: 'p0', name: 'P0', identifier: '' });
    expect(cleaned).toHaveLength(20);
    expect(cleanPlaneProjects(undefined)).toEqual([]);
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
    expect(store.get('team-1')).toEqual({
      team_id: 'team-1',
      aliases: [],
      plane_projects: [],
      requirements_dir: null,
      updated_at: 0,
    });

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

  it('gives bound projects the names the last Plane sync listed', () => {
    const file = path.join(dir, 'workbench.json');
    const store = createWorkbenchStore(file);
    const meter = { connection_id: 'c1', project_id: 'p-meter', name: '电表项目', identifier: 'METER' };
    const gone = { connection_id: 'c1', project_id: 'p-old', name: '老项目', identifier: 'OLD' };
    // The same project id on another Plane deployment is another project.
    const elsewhere = { connection_id: 'c2', project_id: 'p-meter', name: '外网电表', identifier: 'WM' };
    store.save({ team_id: 'team-1', plane_projects: [meter, gone] });
    store.save({ team_id: 'team-2', plane_projects: [elsewhere] });

    expect(store.renamePlaneProjects('c1', [{ id: 'p-meter', name: '北辰电表', identifier: 'BCDB' }])).toBe(true);
    expect(store.get('team-1').plane_projects).toEqual([
      { connection_id: 'c1', project_id: 'p-meter', name: '北辰电表', identifier: 'BCDB' },
      gone,
    ]);
    expect(store.get('team-2').plane_projects).toEqual([elsewhere]);
  });

  it('leaves the file alone when no bound project was renamed', () => {
    const file = path.join(dir, 'workbench.json');
    const store = createWorkbenchStore(file);
    const meter = { connection_id: 'c1', project_id: 'p-meter', name: '电表项目', identifier: 'METER' };
    store.save({ team_id: 'team-1', plane_projects: [meter] });
    const before = readFileSync(file, 'utf8');

    expect(store.renamePlaneProjects('c1', [{ id: 'p-meter', name: '电表项目', identifier: 'METER' }])).toBe(false);
    expect(store.renamePlaneProjects('c1', [])).toBe(false);
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('binds Plane projects, and keeps them when other parts are saved', () => {
    const store = createWorkbenchStore(path.join(dir, 'workbench.json'));
    const meter = { connection_id: 'c1', project_id: 'p-meter', name: '电表项目', identifier: 'METER' };
    store.save({ team_id: 'team-1', plane_projects: [meter, meter] });
    expect(store.save({ team_id: 'team-1', aliases: ['BC-A1'] }).plane_projects).toEqual([meter]);
    expect(store.save({ team_id: 'team-1', plane_projects: [] }).plane_projects).toEqual([]);
  });

  it('refuses a Plane project another live workbench is bound to', () => {
    const store = createWorkbenchStore(path.join(dir, 'workbench.json'));
    const meter = { connection_id: 'c1', project_id: 'p-meter', name: '电表项目', identifier: 'METER' };
    store.save({ team_id: 'team-1', plane_projects: [meter] });
    expect(() => store.save({ team_id: 'team-2', plane_projects: [meter] })).toThrow('workbench.planeProjectTaken');
    expect(store.get('team-2').plane_projects).toEqual([]);
    // team-1 was deleted: its leftover settings no longer hold the project.
    expect(store.save({ team_id: 'team-2', plane_projects: [meter] }, '', new Set(['team-2'])).plane_projects).toEqual([
      meter,
    ]);
  });

  it('reads settings written before Plane projects could be bound', () => {
    const file = path.join(dir, 'workbench.json');
    writeFileSync(
      file,
      JSON.stringify({ version: 1, workbenches: [{ team_id: 't', aliases: ['A'], requirements_dir: null }] })
    );
    expect(createWorkbenchStore(file).get('t').plane_projects).toEqual([]);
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
