/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import type { TeamAssistant, TTeam } from '@/common/types/team/teamTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import type { WorkbenchSettings } from '@/common/types/todo/workbench';

vi.mock('@/common/adapter/httpBridge', () => ({ httpRequest: vi.fn() }));

import {
  describeWorkbenchDirectory,
  sameFolder,
  selectWorkbenches,
  teamOutputDir,
  workbenchInfo,
  type WorkbenchBackend,
} from '@process/services/todo/workbenchInfo';

const member = (slot_id: string, name: string, role: 'leader' | 'teammate', conversation_id = `c-${slot_id}`) =>
  ({ slot_id, assistant_name: name, role, conversation_id }) as TeamAssistant;

const team = (id: string, name: string, workspace: string, assistants: TeamAssistant[] = []): TTeam =>
  ({ id, name, workspace, assistants }) as TTeam;

const DAY = 86_400_000;
const todo = (id: string, project: string | undefined, extra: Partial<ITodoItem> = {}): ITodoItem => ({
  id,
  title: `todo ${id}`,
  project,
  status: 'pending',
  source: 'manual',
  created_at: 1,
  updated_at: 1,
  ...extra,
});

const beichen = team('t1', '北辰 A1', 'D:\\work\\beichen-a1', [
  member('s2', '告警专家', 'teammate'),
  member('s1', '电表总管', 'leader'),
]);
const tianshu = team('t2', '天枢平台', 'D:\\work\\tianshu');
const tianshuPlane = { connection_id: 'c1', project_id: 'p-ts', name: 'TS 平台', identifier: 'TS' };
const settingsOf = (id: string): WorkbenchSettings => ({
  team_id: id,
  aliases: id === 't1' ? ['BC-A1'] : [],
  plane_projects: id === 't2' ? [tianshuPlane] : [],
  requirements_dir: id === 't1' ? '\\\\fileserver\\北辰A1\\需求文档' : null,
  updated_at: 1,
});

describe('which workbench an agent means', () => {
  it('compares folders the way Windows does', () => {
    expect(sameFolder('D:\\Work\\Beichen-A1\\', 'd:/work/beichen-a1')).toBe(true);
    expect(sameFolder('D:\\work\\beichen-a1', 'D:\\work\\beichen-a2')).toBe(false);
    expect(sameFolder('', '')).toBe(false);
  });

  it('picks by name or alias first, else by the agent workspace, else lists all of them', () => {
    const teams = [beichen, tianshu];
    expect(selectWorkbenches(teams, settingsOf, { name: 'bc a1', workspace: 'D:\\work\\tianshu' })).toEqual({
      teams: [beichen],
      matched: true,
    });
    expect(selectWorkbenches(teams, settingsOf, { workspace: 'd:/work/tianshu/' }).teams).toEqual([tianshu]);
    expect(selectWorkbenches(teams, settingsOf, { workspace: 'E:\\other' })).toEqual({ teams, matched: false });
    expect(selectWorkbenches(teams, settingsOf, {})).toEqual({ teams, matched: false });
  });

  it('also knows a workbench by the name or identifier of its bound Plane project', () => {
    const teams = [beichen, tianshu];
    expect(selectWorkbenches(teams, settingsOf, { name: 'ts平台' }).teams).toEqual([tianshu]);
    expect(selectWorkbenches(teams, settingsOf, { name: 'TS' }).teams).toEqual([tianshu]);
  });
});

describe('the workbench list an email scan reads', () => {
  it('names each workbench with the other names its project goes by', () => {
    const text = describeWorkbenchDirectory([beichen, tianshu], settingsOf);
    expect(text).toContain('set project to the workbench name exactly as written here');
    expect(text).toContain('- 北辰 A1 — also called: BC-A1');
    expect(text).toContain('- 天枢平台 — also called: Plane project TS 平台 (TS)');
  });

  it('lists a workbench without other names alone, and says nothing without workbenches', () => {
    const bare = (id: string): WorkbenchSettings => ({ ...settingsOf(id), aliases: [], plane_projects: [] });
    expect(describeWorkbenchDirectory([tianshu], bare).split('\n')).toContain('- 天枢平台');
    expect(describeWorkbenchDirectory([], settingsOf)).toBe('');
  });
});

describe('the team output folder', () => {
  it('asks the lead first and falls back to other members', async () => {
    const outputDir = vi.fn(async (conversationId: string) => (conversationId === 'c-s2' ? 'D:\\out' : null));
    const api: WorkbenchBackend = { teams: vi.fn(), outputDir };
    expect(await teamOutputDir(api, beichen)).toBe('D:\\out');
    expect(outputDir.mock.calls.map(([id]) => id)).toEqual(['c-s1', 'c-s2']);

    const failing: WorkbenchBackend = { teams: vi.fn(), outputDir: vi.fn().mockRejectedValue(new Error('404')) };
    expect(await teamOutputDir(failing, beichen)).toBeNull();
  });
});

describe('workbench_info', () => {
  const now = Date.now();
  const todos = [
    todo('a', '北辰A1', { due_at: now + 3 * DAY }),
    todo('b', 'bc-a1', {
      due_at: now - 2 * DAY,
      plane_ref: { identifier: 'DEMO-15', kind: 'defect' } as ITodoItem['plane_ref'],
      handoff: { team_id: 't1', team_name: '北辰 A1', at: now },
    }),
    todo('c', '北辰 A1', { status: 'done' }),
    todo('d', '天枢平台'),
    todo('e', undefined),
    // A work item of the Plane project bound to 天枢平台, though its project name is 北辰's alias.
    todo('f', 'BC-A1', {
      plane_ref: {
        connection_id: 'c1',
        project_id: 'p-ts',
        identifier: 'TS-3',
        kind: 'task',
      } as ITodoItem['plane_ref'],
    }),
  ];
  const api: WorkbenchBackend = {
    teams: vi.fn(async () => [beichen, tianshu]),
    outputDir: vi.fn(async (conversationId: string) =>
      conversationId === 'c-s1' ? 'D:\\work\\beichen-a1\\.woody\\会话文件\\2026-12-06_北辰A1\\成品' : null
    ),
  };

  it('describes the workbench of the agent workspace: folders, team and its open todos by urgency', async () => {
    const reply = await workbenchInfo(api, settingsOf, todos, { workspace: 'D:\\work\\beichen-a1' });
    expect(reply.error).toBeUndefined();
    const text = reply.text;
    expect(text).toContain('Workbench: 北辰 A1');
    expect(text).toContain('Project names its todos carry: 北辰 A1, BC-A1');
    expect(text).toContain('Code folder: D:\\work\\beichen-a1');
    expect(text).toContain('Requirement documents folder: \\\\fileserver\\北辰A1\\需求文档');
    expect(text).toContain('Team output folder: D:\\work\\beichen-a1\\.woody\\会话文件\\2026-12-06_北辰A1\\成品');
    expect(text).toContain('Code team: 告警专家, 电表总管 (lead)');
    expect(text).toContain('Open todos (2):');
    const lines = text.split('\n');
    const first = lines.findIndex((line) => line.startsWith('- b ·'));
    const second = lines.findIndex((line) => line.startsWith('- a ·'));
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    expect(lines[first]).toContain('DEMO-15 (defect)');
    expect(lines[first]).toContain('handed to 北辰 A1');
    expect(text).not.toContain('- c ·');
    expect(text).not.toContain('- d ·');
    expect(text).not.toContain('- f ·');
  });

  it('counts the work items of a bound Plane project and names the project', async () => {
    const reply = await workbenchInfo(api, settingsOf, todos, { name: '天枢平台' });
    expect(reply.text).toContain('Plane projects whose work items are its todos: TS 平台 (TS)');
    expect(reply.text).toContain('- f · TS-3 (task)');
  });

  it('tells an agent outside every workbench which ones exist, and how a workbench without a folder looks', async () => {
    const outside = await workbenchInfo(api, settingsOf, todos, { workspace: 'E:\\scratch' });
    expect(outside.text).toContain('No workbench uses your workspace');
    expect(outside.text).toContain('- 北辰 A1 · code folder D:\\work\\beichen-a1');
    expect(outside.text).toContain('- 天枢平台');

    const named = await workbenchInfo(api, settingsOf, todos, { name: '天枢平台' });
    expect(named.text).toContain('Requirement documents folder: (not chosen');
    expect(named.text).toContain('Team output folder: (none)');
    expect(named.text).toContain('Open todos (2):');

    const empty: WorkbenchBackend = { teams: vi.fn(async () => []), outputDir: vi.fn() };
    expect((await workbenchInfo(empty, settingsOf, todos, {})).text).toContain('no workbenches yet');
  });
});
