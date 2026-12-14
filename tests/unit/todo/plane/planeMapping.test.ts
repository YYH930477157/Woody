/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import {
  createImageCollector,
  descriptionText,
  dueFromTargetDate,
  issueKind,
  mergePlaneTodos,
  parsePlaneUrl,
  pickDoneState,
  pickReopenState,
  RECENT_DONE_MS,
  richText,
  snapshotTodos,
  targetDateFromDue,
  unassignedInHistory,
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

  it('collects image markers across description, comments and attachments while leaving richText unchanged', () => {
    const html =
      '<p>前文<image-component width="400" src="11111111-2222-3333-4444-555555555555"></image-component></p>' +
      `<p><img alt="no src"><img data-src="ignored" src='https://img.example.test/a.png?a=1&amp;b=2'></p>`;
    // richText / descriptionText for todo notes still drop images without markers.
    expect(richText(html, '', 2000)).toBe('前文');
    expect(descriptionText({ id: 'a', name: 'x', description_html: html })).toBe('前文');

    const collector = createImageCollector();
    const desc = collector.text(html, '', 2000, 'description');
    expect(desc).toBe('前文\n[image 1]\n[image 2]');

    const comment = collector.text(
      '<p>看这里</p><IMG SRC="/uploads/shot.webp" /><image-component src="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee">',
      '',
      2000,
      'comment',
      '王五'
    );
    expect(comment).toBe('看这里\n[image 3]\n[image 4]');

    collector.addAttachment({ id: 'att-log', attributes: { name: 'trace.txt', type: 'text/plain' } });
    collector.addAttachment({ id: 'att-svg', attributes: { name: 'icon.svg', type: 'image/svg+xml' } });
    collector.addAttachment({
      id: '22222222-3333-4444-5555-666666666666',
      attributes: { name: 'screen.PNG', type: 'application/octet-stream' },
    });
    collector.addAttachment({
      id: '33333333-4444-5555-6666-777777777777',
      attributes: { name: 'photo', type: 'image/jpeg' },
    });

    expect(collector.images).toEqual([
      { n: 1, where: 'description', source: '11111111-2222-3333-4444-555555555555' },
      { n: 2, where: 'description', source: 'https://img.example.test/a.png?a=1&b=2' },
      { n: 3, where: 'comment', source: '/uploads/shot.webp', author: '王五' },
      { n: 4, where: 'comment', source: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', author: '王五' },
      { n: 5, where: 'attachment', source: '22222222-3333-4444-5555-666666666666', name: 'screen.PNG' },
      { n: 6, where: 'attachment', source: '33333333-4444-5555-6666-777777777777', name: 'photo' },
    ]);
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

describe('unassignedInHistory', () => {
  const entry = (field: string, at: string, change: { old?: string; new?: string }) => ({
    field,
    old_identifier: change.old ?? null,
    new_identifier: change.new ?? null,
    created_at: at,
  });

  it('goes by the latest assignee change that names the user', () => {
    expect(unassignedInHistory([], 'u-me')).toBe(false);
    const handedOver = [
      entry('assignees', '2026-12-01T09:00:00Z', { new: 'u-me' }),
      entry('assignees', '2026-12-02T09:00:00Z', { old: 'u-me' }),
      entry('assignees', '2026-12-02T09:00:00Z', { new: 'u-tester' }),
      // Another field or another person changes nothing for the user.
      entry('state', '2026-12-03T09:00:00Z', { old: 'u-me', new: 's-done' }),
      entry('assignees', '2026-12-03T09:00:00Z', { old: 'u-tester' }),
    ];
    expect(unassignedInHistory(handedOver, 'u-me')).toBe(true);
    expect(unassignedInHistory(handedOver, 'u-tester')).toBe(true);
    expect(unassignedInHistory(handedOver.slice(0, 1), 'u-me')).toBe(false);
    // Newest first, as an order_by=-created_at answer would be: the time decides, not the order.
    expect(unassignedInHistory(handedOver.toReversed(), 'u-me')).toBe(true);
    const back = [...handedOver, entry('assignees', '2026-12-04T09:00:00Z', { new: 'u-me' })];
    expect(unassignedInHistory(back.toReversed(), 'u-me')).toBe(false);
  });

  it('lets the later entry win at the same time, and compares ids without case', () => {
    const sameTime = [
      entry('assignees', '2026-12-02T09:00:00Z', { old: 'U-ME' }),
      entry('assignees', '2026-12-02T09:00:00Z', { new: 'u-me' }),
    ];
    expect(unassignedInHistory(sameTime, 'u-me')).toBe(false);
    expect(unassignedInHistory(sameTime.toReversed(), 'u-me')).toBe(true);
  });
});
