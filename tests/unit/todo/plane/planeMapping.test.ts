/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import {
  descriptionText,
  dueFromTargetDate,
  issueKind,
  mergePlaneTodos,
  parsePlaneUrl,
  pickDoneState,
  pickReopenState,
  RECENT_DONE_MS,
  snapshotTodos,
  targetDateFromDue,
  type PlaneSnapshot,
  type PlaneState,
} from '@process/services/todo/plane/mapping';

const NOW = new Date(2026, 11, 6, 10, 0).getTime();

const snapshot = (overrides: Partial<PlaneSnapshot> = {}): PlaneSnapshot => ({
  connection_id: 'intranet',
  me: { id: 'u-me', display_name: '测试用户' },
  base_url: 'https://plane.example.test',
  workspace_slug: 'meter-team',
  members: [{ id: 'm2', member: { id: 'u-lead', display_name: '项目负责人' } }],
  projects: [
    {
      project: { id: 'p1', name: '北辰 A1', identifier: 'BC' },
      states: [
        { id: 's-todo', name: '待处理', group: 'unstarted' },
        { id: 's-done', name: '已完成', group: 'completed' },
      ],
      labels: [{ id: 'l-bug', name: 'Bug' }],
      issues: [
        {
          id: 'i1',
          name: '整理接口文档',
          sequence_id: 7,
          state: 's-todo',
          assignees: ['u-me'],
          priority: 'high',
          target_date: '2026-12-10',
          created_by: 'u-lead',
          created_at: new Date(2026, 11, 1).toISOString(),
        },
      ],
    },
  ],
  ...overrides,
});

describe('parsePlaneUrl', () => {
  it('reads the address and workspace from any page of the workspace', () => {
    expect(parsePlaneUrl('https://plane.example.test/meter-team/projects/abc/issues/')).toEqual({
      base_url: 'https://plane.example.test',
      workspace_slug: 'meter-team',
    });
    expect(parsePlaneUrl('  plane.example.test:8080/meter-team ')).toEqual({
      base_url: 'https://plane.example.test:8080',
      workspace_slug: 'meter-team',
    });
    expect(parsePlaneUrl('http://10.0.0.5/team/')).toEqual({ base_url: 'http://10.0.0.5', workspace_slug: 'team' });
  });

  it('refuses addresses without a workspace', () => {
    expect(parsePlaneUrl('')).toBeNull();
    expect(parsePlaneUrl('https://plane.example.test/')).toBeNull();
    expect(parsePlaneUrl('https://plane.example.test/profile/')).toBeNull();
    expect(parsePlaneUrl('ftp://plane.example.test/team')).toBeNull();
  });
});

describe('Plane fields', () => {
  it('tells defects apart by work item type or label', () => {
    const labels = new Map([['l-bug', '缺陷']]);
    expect(issueKind({ id: 'a', name: 'x', labels: ['l-bug'] }, labels)).toBe('defect');
    expect(issueKind({ id: 'a', name: 'x', type: { name: 'Bug' } }, new Map())).toBe('defect');
    expect(issueKind({ id: 'a', name: 'x', labels: [{ id: 'l', name: '故障' }] }, new Map())).toBe('defect');
    expect(issueKind({ id: 'a', name: 'x', labels: ['l-feature'] }, new Map([['l-feature', '需求']]))).toBe('task');
  });

  it('turns the description into plain lines', () => {
    expect(
      descriptionText({
        id: 'a',
        name: 'x',
        description_html: '<p>第一行&nbsp;说明</p><ul><li>要点 A</li><li>要点 &lt;B&gt;</li></ul>',
      })
    ).toBe('第一行 说明\n- 要点 A\n- 要点 <B>');
  });

  it('keeps deadlines as calendar days both ways', () => {
    const due = dueFromTargetDate('2026-12-10');
    expect(due).toBe(new Date(2026, 11, 10).getTime());
    expect(targetDateFromDue(due)).toBe('2026-12-10');
    expect(targetDateFromDue(new Date(2026, 0, 3, 18, 30).getTime())).toBe('2026-01-03');
    expect(targetDateFromDue(null)).toBeNull();
  });

  it('picks the done and reopen states by group and order', () => {
    const states: PlaneState[] = [
      { id: 'b', name: 'Backlog', group: 'backlog', sequence: 1 },
      { id: 't', name: 'Todo', group: 'unstarted', sequence: 2 },
      { id: 'd2', name: 'Verified', group: 'completed', sequence: 6 },
      { id: 'd1', name: 'Done', group: 'completed', sequence: 5 },
    ];
    expect(pickDoneState(states)?.id).toBe('d1');
    expect(pickReopenState(states)?.id).toBe('t');
    expect(pickReopenState([...states, { id: 'x', name: 'Triage', group: 'backlog', default: true }])?.id).toBe('x');
    expect(pickDoneState(states.filter((state) => state.group !== 'completed'))).toBeUndefined();
  });
});

describe('snapshotTodos', () => {
  it('maps the user’s work items with project, requester and Plane reference', () => {
    const [todo] = snapshotTodos(snapshot(), NOW);
    expect(todo).toMatchObject({
      title: '整理接口文档',
      status: 'pending',
      project: '北辰 A1',
      requester: '项目负责人',
      due_at: new Date(2026, 11, 10).getTime(),
      plane_ref: {
        connection_id: 'intranet',
        issue_id: 'i1',
        project_id: 'p1',
        identifier: 'BC-7',
        url: 'https://plane.example.test/meter-team/projects/p1/issues/i1',
        state_id: 's-todo',
        state_name: '待处理',
        state_group: 'unstarted',
        kind: 'task',
        priority: 'high',
      },
    });
  });

  it('leaves out work items of others, drafts, archived ones and long-done ones', () => {
    const base = snapshot();
    const data = base.projects[0];
    const old = new Date(NOW - RECENT_DONE_MS - 1000).toISOString();
    const recent = new Date(NOW - 1000).toISOString();
    data.issues = [
      { id: 'other', name: 'a', assignees: ['u-lead'], state: 's-todo' },
      { id: 'draft', name: 'b', assignees: ['u-me'], state: 's-todo', is_draft: true },
      { id: 'archived', name: 'c', assignees: ['u-me'], state: 's-todo', archived_at: recent },
      { id: 'old', name: 'd', assignees: ['u-me'], state: 's-done', completed_at: old },
      { id: 'recent', name: 'e', assignee_ids: ['u-me'], state_id: 's-done', completed_at: recent },
    ];
    const todos = snapshotTodos(base, NOW);
    expect(todos.map((todo) => todo.plane_ref.issue_id)).toEqual(['recent']);
    expect(todos[0]).toMatchObject({ status: 'done', completed_at: NOW - 1000 });
  });
});

describe('mergePlaneTodos', () => {
  const item = (id: string, overrides: Partial<ITodoItem> = {}): ITodoItem => ({
    id,
    title: id,
    status: 'pending',
    source: 'manual',
    created_at: 1,
    updated_at: 1,
    ...overrides,
  });

  it('updates, adds and removes only the todos of the synced connection', () => {
    const [fields] = snapshotTodos(snapshot(), NOW);
    const ref = fields.plane_ref;
    const todos = [
      item('manual'),
      item('mine', {
        source: 'plane',
        title: '旧标题',
        subtasks: [{ id: 's', text: '本地步骤', done: true }],
        plane_ref: ref,
      }),
      item('gone', { source: 'plane', plane_ref: { ...ref, issue_id: 'deleted' } }),
      item('other-plane', { source: 'plane', plane_ref: { ...ref, connection_id: 'internet', issue_id: 'i1' } }),
    ];
    const result = mergePlaneTodos(todos, [fields], {
      connectionId: 'intranet',
      now: NOW,
      newId: () => 'new',
      complete: true,
    });
    expect(result).toMatchObject({ added: 0, updated: 1, removed: 1 });
    expect(result.todos.map((todo) => todo.id)).toEqual(['manual', 'mine', 'other-plane']);
    expect(result.todos[1]).toMatchObject({
      title: '整理接口文档',
      subtasks: [{ id: 's', text: '本地步骤', done: true }],
      updated_at: NOW,
    });
    expect(result.todos[2].title).toBe('other-plane');
  });

  it('adds new work items and keeps missing ones when the read was partial', () => {
    const [fields] = snapshotTodos(snapshot(), NOW);
    const kept = item('kept', { source: 'plane', plane_ref: { ...fields.plane_ref, issue_id: 'elsewhere' } });
    const result = mergePlaneTodos([kept], [fields], {
      connectionId: 'intranet',
      now: NOW,
      newId: () => 'todo_new',
      complete: false,
    });
    expect(result).toMatchObject({ added: 1, updated: 0, removed: 0 });
    expect(result.todos[1]).toMatchObject({
      id: 'todo_new',
      source: 'plane',
      email_ref: null,
      created_at: fields.created_at,
    });
  });

  it('leaves an unchanged todo untouched', () => {
    const [fields] = snapshotTodos(snapshot(), NOW);
    const { created_at: _createdAt, ...synced } = fields;
    const current = item('same', { ...synced, source: 'plane', updated_at: 5 });
    const result = mergePlaneTodos([current], [fields], {
      connectionId: 'intranet',
      now: NOW,
      newId: () => 'x',
      complete: true,
    });
    expect(result.updated).toBe(0);
    expect(result.todos[0]).toBe(current);
  });
});
