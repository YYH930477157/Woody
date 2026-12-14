/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ITodoItem, TodoStoreData } from '@/common/types/todo/todoTypes';
import { createPlaneService, type PlaneServiceDeps, type TokenCipher } from '@process/services/todo/plane';
import { fakePlane, sampleWorkspace } from './planeFake';

const INTRANET = 'https://plane.intranet.test';
const INTERNET = 'https://plane.internet.test';
const NOW = new Date(2026, 11, 6, 10, 0).getTime();

/** Reverses the text: enough to prove the stored token is not the plain one. */
const cipher: TokenCipher = {
  isAvailable: () => true,
  encrypt: (plaintext) => Buffer.from([...plaintext].toReversed().join(''), 'utf8'),
  decrypt: (encrypted) => [...encrypted.toString('utf8')].toReversed().join(''),
};

function memoryStore(todos: ITodoItem[] = []) {
  const data: TodoStoreData = { version: 1, todos, processed_message_ids: [] };
  return {
    data,
    list: () => data.todos.map((todo) => ({ ...todo })),
    withLock: async <T>(mutate: (store: TodoStoreData) => T | Promise<T>) => mutate(data),
    update: vi.fn(
      async (input: {
        id: string;
        title?: string;
        due_at?: number | null;
        subtasks?: { id: string; text: string; done: boolean }[];
      }) => {
        const item = data.todos.find((todo) => todo.id === input.id);
        if (!item) return null;
        if (input.title !== undefined) item.title = input.title;
        if (input.due_at !== undefined) item.due_at = input.due_at;
        if (input.subtasks !== undefined) item.subtasks = input.subtasks;
        return { ...item };
      }
    ),
  };
}

describe('Plane service', () => {
  let dir: string;
  let configFile: string;
  let intranet: ReturnType<typeof fakePlane>;
  let internet: ReturnType<typeof fakePlane>;
  let store: ReturnType<typeof memoryStore>;
  let ids: number;
  let clock: number;

  const fetch = (url: string, init?: RequestInit) =>
    url.startsWith(INTRANET) ? intranet.fetch(url, init) : internet.fetch(url, init);

  const createService = (extra: Partial<PlaneServiceDeps> = {}) =>
    createPlaneService({
      configFile,
      cipher,
      store,
      fetch,
      newId: () => `todo_${++ids}`,
      now: () => clock,
      sleep: async () => {},
      newConnectionId: (() => {
        let next = 0;
        return () => `conn_${++next}`;
      })(),
      ...extra,
    });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plane-service-'));
    configFile = path.join(dir, 'plane.json');
    intranet = fakePlane(sampleWorkspace({ token: 'intranet-token' }));
    internet = fakePlane(
      sampleWorkspace({
        token: 'internet-token',
        slug: 'field-team',
        projects: [{ id: 'p1', name: '星河网关', identifier: 'XH' }],
      })
    );
    store = memoryStore([
      { id: 'manual', title: '手动待办', status: 'pending', source: 'manual', created_at: 1, updated_at: 1 },
    ]);
    ids = 0;
    clock = NOW;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const addBoth = async (service: ReturnType<typeof createService>, internetActive = false) => {
    await service.save({ name: '内网 Plane', url: `${INTRANET}/meter-team/`, token: 'intranet-token', active: true });
    await service.save({
      name: '外网 Plane',
      url: `${INTERNET}/field-team/projects/`,
      token: 'internet-token',
      active: internetActive,
    });
  };

  it('keeps one address, token and switch per connection, tokens encrypted and never shown', async () => {
    const service = createService();
    await addBoth(service);
    const view = service.view();
    expect(view.connections).toEqual([
      expect.objectContaining({
        id: 'conn_1',
        name: '内网 Plane',
        base_url: INTRANET,
        workspace_slug: 'meter-team',
        has_token: true,
        active: true,
      }),
      expect.objectContaining({
        id: 'conn_2',
        name: '外网 Plane',
        base_url: INTERNET,
        workspace_slug: 'field-team',
        has_token: true,
        active: false,
      }),
    ]);
    expect(view.connections.every((connection) => !('token' in connection))).toBe(true);
    const raw = fs.readFileSync(configFile, 'utf8');
    expect(raw).not.toContain('intranet-token');
    expect(raw).not.toContain('internet-token');
  });

  it('syncs only active connections, each with its own token', async () => {
    const service = createService();
    await addBoth(service);
    intranet.calls.length = 0;
    internet.calls.length = 0;

    const { results } = await service.sync();
    expect(results).toEqual([
      expect.objectContaining({ id: 'conn_1', name: '内网 Plane', ok: true, count: 2, added: 2, removed: 0 }),
    ]);
    expect(internet.calls).toHaveLength(0);
    expect(intranet.calls.every((call) => call.apiKey === 'intranet-token')).toBe(true);

    const planeTodos = store.data.todos.filter((todo) => todo.plane_ref);
    expect(planeTodos.map((todo) => [todo.title, todo.plane_ref?.identifier, todo.plane_ref?.kind])).toEqual([
      ['整理接口文档', 'BC-1', 'task'],
      ['显示屏偶发花屏', 'BC-2', 'defect'],
    ]);
    expect(planeTodos[0]).toMatchObject({ source: 'plane', project: '北辰 A1', requester: '项目负责人' });
    expect(service.view().connections[0]).toMatchObject({
      user: { id: 'u-me', display_name: '测试用户' },
      last_sync_at: NOW,
      last_sync_error: null,
      last_sync_count: 2,
    });

    // Turning the internet connection on brings its work items in beside the intranet ones.
    await service.save({ id: 'conn_2', name: '外网 Plane', url: `${INTERNET}/field-team/`, active: true });
    await service.sync();
    const byConnection = store.data.todos
      .filter((todo) => todo.plane_ref)
      .map((todo) => `${todo.plane_ref?.connection_id}:${todo.plane_ref?.identifier}`);
    expect(byConnection).toEqual(['conn_1:BC-1', 'conn_1:BC-2', 'conn_2:XH-1', 'conn_2:XH-2']);
    expect(internet.calls.every((call) => call.apiKey === 'internet-token')).toBe(true);
  });

  it('hands the projects of each synced connection on, so bound projects take their new names', async () => {
    const onProjects = vi.fn();
    const service = createService({ onProjects });
    await addBoth(service);
    await service.sync();
    expect(onProjects).toHaveBeenCalledTimes(1);
    expect(onProjects).toHaveBeenCalledWith('conn_1', [{ id: 'p1', name: '北辰 A1', identifier: 'BC' }]);
  });

  it('still reports a sync done when passing the projects on fails', async () => {
    const service = createService({
      onProjects: () => {
        throw new Error('workbench.json is read-only');
      },
    });
    await addBoth(service);
    const { results } = await service.sync();
    expect(results).toEqual([expect.objectContaining({ id: 'conn_1', ok: true, count: 2 })]);
  });

  it('runs the scheduled sync for active connections only', async () => {
    const service = createService();
    await addBoth(service);
    await vi.runOnlyPendingTimersAsync();
    expect(internet.calls).toHaveLength(0);
    expect(store.data.todos.filter((todo) => todo.plane_ref)).toHaveLength(2);

    // With every connection off, nothing is scheduled.
    await service.save({ id: 'conn_1', name: '内网 Plane', url: `${INTRANET}/meter-team/`, active: false });
    intranet.calls.length = 0;
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(intranet.calls).toHaveLength(0);
    service.stop();
  });

  it('keeps syncing the others when one Plane is unreachable', async () => {
    const service = createService();
    await addBoth(service, true);
    intranet.setDown(true);
    const { results } = await service.sync();
    expect(results.map((result) => [result.name, result.ok, result.error])).toEqual([
      ['内网 Plane', false, 'NETWORK'],
      ['外网 Plane', true, undefined],
    ]);
    expect(service.view().connections[0]).toMatchObject({ last_sync_error: 'NETWORK', last_sync_at: NOW });
    expect(store.data.todos.some((todo) => todo.plane_ref?.connection_id === 'conn_2')).toBe(true);
  });

  it('writes ticking, state, title, deadline and comments back to the right Plane', async () => {
    const service = createService();
    await addBoth(service, true);
    await service.sync();
    const todo = store.data.todos.find((item) => item.plane_ref?.identifier === 'XH-1');
    if (!todo) throw new Error('missing synced todo');
    internet.calls.length = 0;

    const done = await service.setDone(todo.id, true);
    expect(done).toMatchObject({
      status: 'done',
      completed_at: NOW,
      plane_ref: { state_id: 's-done', state_name: '已完成' },
    });
    expect(internet.calls.at(-1)).toMatchObject({
      method: 'PATCH',
      path: '/workspaces/field-team/projects/p1/issues/i1/',
      body: { state: 's-done' },
      apiKey: 'internet-token',
    });

    const reopened = await service.setDone(todo.id, false);
    expect(reopened).toMatchObject({ status: 'pending', completed_at: null, plane_ref: { state_id: 's-todo' } });

    const options = await service.states(todo.id);
    expect(options.map((option) => option.name)).toEqual(['待规划', '待处理', '进行中', '已完成', '已关闭']);
    await service.setState(todo.id, 's-closed');
    expect(store.data.todos.find((item) => item.id === todo.id)).toMatchObject({
      status: 'done',
      plane_ref: { state_group: 'cancelled' },
    });

    const due = new Date(2026, 11, 20, 18, 0).getTime();
    const steps = [{ id: 'a', text: '本地步骤', done: false }];
    await service.update(todo.id, { title: '整理接口文档 v2', due_at: due, subtasks: steps });
    expect(internet.calls.at(-1)).toMatchObject({
      method: 'PATCH',
      body: { name: '整理接口文档 v2', target_date: '2026-12-20' },
    });
    expect(store.update).toHaveBeenLastCalledWith({
      id: todo.id,
      title: '整理接口文档 v2',
      due_at: due,
      subtasks: steps,
    });

    // Steps alone stay local.
    const before = internet.calls.length;
    await service.update(todo.id, { subtasks: [] });
    expect(internet.calls).toHaveLength(before);

    expect(await service.comment(todo.id, '已修复 <b>A</b> & B\n请验证')).toBe(true);
    expect(internet.calls.at(-1)).toMatchObject({
      method: 'POST',
      path: '/workspaces/field-team/projects/p1/issues/i1/comments/',
      body: { comment_html: '<p>已修复 &lt;b&gt;A&lt;/b&gt; &amp; B<br>请验证</p>' },
    });
    expect(await service.comment(todo.id, '   ')).toBe(false);
  });

  it('syncs past public projects the user never joined, and keeps the todos of a project it cannot read', async () => {
    const workspace = sampleWorkspace({ token: 'intranet-token' });
    const mine = (id: string, sequence: number) => ({
      ...workspace.issues.p1[0],
      id,
      name: `另一个项目的任务 ${id}`,
      sequence_id: sequence,
      state: 's-todo',
    });
    // P2 is public and says the user is not in it; P3 comes from a Plane that does not say so.
    workspace.projects = [
      { id: 'p1', name: '北辰 A1', identifier: 'BC', is_member: true },
      { id: 'p2', name: '公开项目', identifier: 'GK', is_member: false },
      { id: 'p3', name: '老项目', identifier: 'LX' },
    ];
    workspace.states.p3 = workspace.states.p1;
    workspace.issues.p2 = [mine('g1', 1)];
    workspace.issues.p3 = [mine('x1', 1)];
    workspace.forbidden = ['p2'];
    intranet = fakePlane(workspace);
    const service = createService();
    await addBoth(service);
    expect((await service.sync()).results).toEqual([expect.objectContaining({ ok: true, count: 3 })]);
    expect(store.data.todos.filter((todo) => todo.plane_ref).map((todo) => todo.plane_ref?.identifier)).toEqual([
      'BC-1',
      'BC-2',
      'LX-1',
    ]);
    // The projects a workbench can be bound to: only those the user is a member of.
    expect(service.view().connections[0].projects).toEqual([
      { id: 'p1', name: '北辰 A1', identifier: 'BC' },
      { id: 'p3', name: '老项目', identifier: 'LX' },
    ]);

    // The user leaves P3, or the deployment starts refusing it: the sync goes on without it.
    workspace.forbidden = ['p2', 'p3'];
    intranet.calls.length = 0;
    const { results } = await service.sync();
    expect(results).toEqual([expect.objectContaining({ name: '内网 Plane', ok: true, count: 2, removed: 0 })]);
    expect(service.view().connections[0]).toMatchObject({ last_sync_error: null, last_sync_count: 2 });
    expect(intranet.calls.some((call) => call.path.includes('/projects/p2/'))).toBe(false);
    expect(store.data.todos.filter((todo) => todo.plane_ref).map((todo) => todo.plane_ref?.identifier)).toEqual([
      'BC-1',
      'BC-2',
      'LX-1',
    ]);

    // Once refused, P3 is left alone for an hour, then asked again.
    const intoP3 = () => intranet.calls.filter((call) => call.path.includes('/projects/p3/')).length;
    intranet.calls.length = 0;
    await service.sync();
    expect(intoP3()).toBe(0);
    clock += 61 * 60 * 1000;
    await service.sync();
    expect(intoP3()).toBe(1);
    expect(store.data.todos.some((todo) => todo.plane_ref?.identifier === 'LX-1')).toBe(true);

    // A token Plane stops accepting is still called a token problem, though Plane answers 403 to both.
    workspace.token = 'renewed-token';
    const refused = await service.sync();
    expect(refused.results).toEqual([expect.objectContaining({ ok: false, error: 'AUTH' })]);
    const todo = store.data.todos.find((item) => item.plane_ref?.identifier === 'BC-1');
    await expect(service.setDone(todo!.id, true)).rejects.toThrow('PLANE_AUTH');
  });

  it('reads descriptions of the user’s own work items only, and only when they changed', async () => {
    const workspace = sampleWorkspace({ token: 'intranet-token' });
    // Plane cannot list by assignee, so a sync lists everyone's work items; theirs come without descriptions.
    workspace.issues.p1.push(
      ...Array.from({ length: 2400 }, (_, index) => ({
        ...workspace.issues.p1[2],
        id: `o${index}`,
        sequence_id: 100 + index,
        description_html: `<p>${'别人的工作项描述'.repeat(40)}</p>`,
      }))
    );
    intranet = fakePlane(workspace);
    const service = createService();
    await addBoth(service);
    const sync = async () => {
      intranet.calls.length = 0;
      expect((await service.sync()).results).toEqual([expect.objectContaining({ ok: true })]);
      return intranet.calls.map((call) => call.path.replace('/workspaces/meter-team/projects/p1', ''));
    };
    const lists = ['/issues/', '/issues/', '/issues/'];
    const start = ['/users/me/', '/workspaces/meter-team/members/', '/workspaces/meter-team/projects/'];
    const bc1 = () => store.data.todos.find((todo) => todo.plane_ref?.identifier === 'BC-1');

    // This Plane has no work item history: each sync asks once (and tries /work-items/), then stops.
    const noHistory = (id: string) => [`/issues/${id}/activities/`, `/work-items/${id}/activities/`];
    expect(await sync()).toEqual([
      ...start,
      '/states/',
      '/labels/',
      ...lists,
      ...noHistory('i1'),
      '/issues/i1/',
      '/issues/i2/',
    ]);
    const listed = intranet.calls.filter((call) => call.path.endsWith('/issues/'));
    expect(listed.every((call) => call.query.includes('fields=') && !call.query.includes('description'))).toBe(true);
    const listedBytes = listed.reduce((sum, call) => sum + (call.bytes ?? 0), 0);
    expect(listedBytes).toBeLessThan(JSON.stringify(workspace.issues.p1).length / 2);
    expect(bc1()?.notes).toBe('补齐字段说明');

    // Nothing changed: no description, state or label is read again.
    expect(await sync()).toEqual([...start, ...lists, ...noHistory('i1')]);
    expect(bc1()?.notes).toBe('补齐字段说明');

    // One of the user's work items changes and moves to a state the sync has not seen yet.
    workspace.states.p1.push({ id: 's-review', name: '待评审', group: 'started', sequence: 6 });
    Object.assign(workspace.issues.p1[0], {
      state: 's-review',
      updated_at: '2026-12-05T09:00:00Z',
      description_html: '<p>改过的说明</p>',
    });
    expect(await sync()).toEqual([...start, ...lists, '/states/', '/labels/', ...noHistory('i1'), '/issues/i1/']);
    expect(bc1()).toMatchObject({ notes: '改过的说明', plane_ref: { state_name: '待评审' } });
  });

  it('drops the todo of a work item handed to someone else, though Plane 0.24 still lists the user', async () => {
    const workspace = sampleWorkspace({ token: 'intranet-token' });
    const added = (user: string, at: string) => ({ field: 'assignees', new_identifier: user, created_at: at });
    const removed = (user: string, at: string) => ({
      field: 'assignees',
      old_identifier: user,
      new_identifier: null,
      created_at: at,
    });
    workspace.activities = {
      i1: [{ field: 'state', created_at: '2026-12-01T09:00:00Z' }, added('u-me', '2026-12-01T09:00:00Z')],
      i2: [{ field: 'name', created_at: '2026-12-01T09:00:00Z' }],
    };
    intranet = fakePlane(workspace);
    const service = createService();
    await addBoth(service);
    const sync = async () => {
      intranet.calls.length = 0;
      expect((await service.sync()).results).toEqual([expect.objectContaining({ ok: true })]);
      return intranet.calls.filter((call) => call.path.endsWith('/activities/')).map((call) => call.path);
    };
    const bc = () =>
      store.data.todos
        .filter((todo) => todo.plane_ref)
        .map((todo) => todo.plane_ref?.identifier)
        .toSorted();
    const history = (id: string) => `/workspaces/meter-team/projects/p1/issues/${id}/activities/`;

    expect(await sync()).toEqual([history('i1'), history('i2')]);
    expect(bc()).toEqual(['BC-1', 'BC-2']);
    // Each history is read once per change of its work item.
    expect(await sync()).toEqual([]);

    // Handed to a tester in Plane: the API keeps listing the user as an assignee (Plane 0.24).
    const i1 = workspace.issues.p1[0];
    Object.assign(i1, { assignees: ['u-me', 'u-tester'], updated_at: '2026-12-06T09:00:00Z' });
    workspace.activities.i1.push(removed('u-me', '2026-12-06T09:00:00Z'), added('u-tester', '2026-12-06T09:00:00Z'));
    expect(await sync()).toEqual([history('i1')]);
    expect(bc()).toEqual(['BC-2']);
    // Remembered across restarts, kept out of the settings page.
    const stored = JSON.parse(fs.readFileSync(configFile, 'utf8')) as {
      connections: { unassigned?: Record<string, string> }[];
    };
    expect(stored.connections[0].unassigned).toEqual({ i1: '2026-12-06T09:00:00Z' });
    expect(JSON.stringify(service.view())).not.toContain('unassigned');
    intranet.calls.length = 0;
    expect(await createService().sync()).toMatchObject({ results: [expect.objectContaining({ ok: true })] });
    expect(intranet.calls.filter((call) => call.path.endsWith('/activities/'))).toEqual([]);
    expect(bc()).toEqual(['BC-2']);

    // The tester closes it: it does not come back as one of the user's done todos.
    Object.assign(i1, { state: 's-done', completed_at: '2026-12-06T10:00:00Z', updated_at: '2026-12-06T10:00:00Z' });
    expect(await sync()).toEqual([history('i1')]);
    expect(bc()).toEqual(['BC-2']);

    // Reopened and handed back to the user: the todo returns.
    Object.assign(i1, { state: 's-doing', completed_at: null, updated_at: '2026-12-06T11:00:00Z' });
    workspace.activities.i1.push(added('u-me', '2026-12-06T11:00:00Z'));
    expect(await sync()).toEqual([history('i1')]);
    expect(bc()).toEqual(['BC-1', 'BC-2']);
  });

  it('reads the history of todos synced before the check existed, even when unchanged', async () => {
    const workspace = sampleWorkspace({ token: 'intranet-token' });
    intranet = fakePlane(workspace);
    const service = createService();
    await addBoth(service);
    // A Plane without the history: the assignee list decides, as before.
    await service.sync();
    expect(store.data.todos.filter((todo) => todo.plane_ref)).toHaveLength(2);
    expect(store.data.todos.some((todo) => todo.plane_ref?.assignee_checked_at !== undefined)).toBe(false);

    // The user had already handed BC-2 over before this version; nothing about the item changes now.
    workspace.activities = {
      i2: [
        { field: 'assignees', new_identifier: 'u-me', created_at: '2026-12-01T09:00:00Z' },
        { field: 'assignees', old_identifier: 'U-ME', new_identifier: '', created_at: '2026-12-02T09:00:00Z' },
      ],
    };
    await service.sync();
    expect(store.data.todos.filter((todo) => todo.plane_ref).map((todo) => todo.plane_ref?.identifier)).toEqual([
      'BC-1',
    ]);
  });

  it('leaves the todo as it was when Plane refuses the change', async () => {
    const service = createService();
    await addBoth(service);
    await service.sync();
    const todo = store.data.todos.find((item) => item.plane_ref?.identifier === 'BC-1');
    if (!todo) throw new Error('missing synced todo');
    intranet.setDown(true);
    await expect(service.setDone(todo.id, true)).rejects.toThrow('PLANE_NETWORK');
    expect(store.data.todos.find((item) => item.id === todo.id)?.status).toBe('pending');
    await expect(service.update(todo.id, { title: '新标题' })).rejects.toThrow('PLANE_NETWORK');
    expect(store.update).not.toHaveBeenCalled();
  });

  it('tests an address with a typed or saved token without saving', async () => {
    const service = createService();
    expect(await service.test({ url: `${INTRANET}/meter-team/`, token: 'intranet-token' })).toEqual({
      ok: true,
      user: { id: 'u-me', display_name: '测试用户', email: 'me@example.test' },
      workspace_slug: 'meter-team',
      projects: 1,
    });
    expect(await service.test({ url: `${INTRANET}/meter-team/`, token: 'wrong' })).toEqual({
      ok: false,
      error: 'AUTH',
    });
    expect(await service.test({ url: 'https://plane.intranet.test/' })).toEqual({ ok: false, error: 'INVALID_URL' });
    expect(await service.test({ url: `${INTRANET}/meter-team/` })).toEqual({ ok: false, error: 'NO_TOKEN' });
    expect(fs.existsSync(configFile)).toBe(false);

    await addBoth(service);
    expect(await service.test({ id: 'conn_2', url: `${INTERNET}/field-team/` })).toMatchObject({ ok: true });
  });

  it('refuses a new connection without a token and an address without a workspace', async () => {
    const service = createService();
    await expect(service.save({ name: 'x', url: `${INTRANET}/meter-team/`, active: true })).rejects.toThrow(
      'PLANE_NO_TOKEN'
    );
    await expect(service.save({ name: 'x', url: INTRANET, token: 't', active: true })).rejects.toThrow(
      'PLANE_INVALID_URL'
    );
  });

  it('reads a whole work item for an agent, live and without changing anything', async () => {
    intranet = fakePlane(
      sampleWorkspace({
        token: 'intranet-token',
        comments: {
          i2: [
            {
              id: 'c2',
              comment_html: '<p>已定位到<b>存储驱动</b></p>',
              actor: 'u-me',
              created_at: '2026-12-03T02:00:00Z',
            },
            { id: 'c1', comment_stripped: '样机 3 号可复现', actor: 'u-lead', created_at: '2026-12-02T02:00:00Z' },
          ],
        },
        links: { i2: [{ id: 'k1', title: '测试报告', url: 'https://docs.example.test/report' }] },
        attachments: { i2: [{ id: 'a1', attributes: { name: 'log.txt', size: 2048 } }] },
      })
    );
    const service = createService();
    await addBoth(service);
    await service.sync();
    const todo = store.data.todos.find((item) => item.plane_ref?.identifier === 'BC-2');
    if (!todo) throw new Error('missing synced todo');
    intranet.calls.length = 0;

    const details = await service.itemDetails({ todo_id: todo.id });
    expect(details).toMatchObject({
      connection: '内网 Plane',
      identifier: 'BC-2',
      title: '显示屏偶发花屏',
      kind: 'defect',
      state: '待处理',
      state_group: 'unstarted',
      priority: 'urgent',
      project: '北辰 A1',
      assignees: ['测试用户'],
      labels: ['缺陷'],
      created_by: '测试用户',
      links: [{ title: '测试报告', url: 'https://docs.example.test/report' }],
      attachments: [{ name: 'log.txt', size: 2048 }],
      older_comments: 0,
      unread: [],
      todo_id: todo.id,
    });
    expect(details.url).toBe(`${INTRANET}/meter-team/projects/p1/issues/i2`);
    expect(details.comments.map((comment) => [comment.author, comment.text])).toEqual([
      ['项目负责人', '样机 3 号可复现'],
      ['测试用户', '已定位到存储驱动'],
    ]);
    expect(intranet.calls.every((call) => call.method === 'GET' && call.apiKey === 'intranet-token')).toBe(true);
    expect(internet.calls).toHaveLength(0);

    // The readable id and the page link find the same todo.
    await expect(service.itemDetails({ identifier: 'bc-2' })).resolves.toMatchObject({ todo_id: todo.id });
    await expect(service.itemDetails({ url: details.url })).resolves.toMatchObject({ todo_id: todo.id });
  });

  it('finds work items off the list by readable id, on switched-on connections only', async () => {
    const service = createService();
    await addBoth(service);
    await service.sync();

    // Assigned to someone else, so not on the list; this Plane serves no links or attachments.
    await expect(service.itemDetails({ identifier: 'BC-3' })).resolves.toMatchObject({
      identifier: 'BC-3',
      title: '别人的任务',
      assignees: ['项目负责人'],
      comments: [],
      unread: ['links', 'attachments'],
    });
    expect((await service.itemDetails({ identifier: 'BC-3' })).todo_id).toBeUndefined();

    // The internet Plane is switched off, so its items are not looked up there.
    await expect(service.itemDetails({ identifier: 'XH-1' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(internet.calls).toHaveLength(0);
    await service.save({ id: 'conn_2', name: '外网 Plane', url: `${INTERNET}/field-team/`, active: true });
    await service.sync();
    await expect(service.itemDetails({ identifier: 'XH-1' })).resolves.toMatchObject({ connection: '外网 Plane' });

    // A todo whose connection was switched off again is not read either.
    const xh = store.data.todos.find((item) => item.plane_ref?.identifier === 'XH-1');
    await service.save({ id: 'conn_2', name: '外网 Plane', url: `${INTERNET}/field-team/`, active: false });
    await expect(service.itemDetails({ todo_id: xh?.id })).rejects.toMatchObject({ code: 'NOT_CONFIGURED' });
    await expect(service.itemDetails({ todo_id: 'manual' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('leaves out of a work item’s assignees the people its history shows taken off (Plane 0.24)', async () => {
    const workspace = sampleWorkspace({ token: 'intranet-token' });
    Object.assign(workspace.issues.p1[0], { assignees: ['u-me', 'u-lead'] });
    workspace.activities = {
      i1: [
        { field: 'assignees', new_identifier: 'u-me', created_at: '2026-12-01T09:00:00Z' },
        { field: 'assignees', old_identifier: 'u-me', new_identifier: null, created_at: '2026-12-05T09:00:00Z' },
        { field: 'assignees', new_identifier: 'u-lead', created_at: '2026-12-05T09:00:00Z' },
      ],
    };
    intranet = fakePlane(workspace);
    const service = createService();
    await addBoth(service);

    await expect(service.itemDetails({ identifier: 'BC-1' })).resolves.toMatchObject({ assignees: ['项目负责人'] });
    // Without a history (BC-2 has none here) the assignee list stands as Plane sends it.
    await expect(service.itemDetails({ identifier: 'BC-2' })).resolves.toMatchObject({ assignees: ['测试用户'] });
  });

  it('reports an unreachable Plane rather than a not-found from the other one', async () => {
    const service = createService();
    await addBoth(service, true);
    intranet.setDown(true);
    await expect(service.itemDetails({ identifier: 'XH-9' })).rejects.toMatchObject({ code: 'NETWORK' });
  });

  it('deleting a connection removes its token and only its todos', async () => {
    const service = createService();
    await addBoth(service, true);
    await service.sync();
    const view = await service.remove('conn_1');
    expect(view.connections.map((connection) => connection.id)).toEqual(['conn_2']);
    expect(store.data.todos.some((todo) => todo.plane_ref?.connection_id === 'conn_1')).toBe(false);
    expect(store.data.todos.some((todo) => todo.plane_ref?.connection_id === 'conn_2')).toBe(true);
    expect(store.data.todos.some((todo) => todo.id === 'manual')).toBe(true);
    service.stop();
  });

  it('marks work item images by default, downloads them on request, and prunes done todos', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const descAsset = '11111111-2222-3333-4444-555555555555';
    const attachAsset = '22222222-3333-4444-5555-666666666666';
    const descPresigned = 'https://s3.storage.test/bucket/desc.png?X-Amz-Signature=sig-desc';
    const attachPresigned = 'https://s3.storage.test/bucket/screen.png?X-Amz-Signature=sig-att';
    const commentImage = 'https://cdn.other.test/photo.jpg';

    const workspace = sampleWorkspace({
      token: 'intranet-token',
      comments: {
        i2: [
          {
            id: 'c1',
            comment_html: `<p>现场照片</p><img src="${commentImage}">`,
            actor: 'u-lead',
            created_at: '2026-12-02T02:00:00Z',
          },
        ],
      },
      attachments: {
        i2: [
          { id: 'log-1', attributes: { name: 'log.txt', size: 2048, type: 'text/plain' } },
          { id: attachAsset, attributes: { name: 'screen.png', size: 8192, type: 'image/png' } },
        ],
      },
      assets: {
        [descAsset]: { url: descPresigned },
        [attachAsset]: { url: attachPresigned },
      },
      files: {
        [descPresigned]: png,
        [attachPresigned]: png,
        [commentImage]: jpg,
      },
    });
    workspace.issues.p1[1].description_html = `<p>花屏截图：</p><image-component src="${descAsset}"></image-component>`;
    intranet = fakePlane(workspace);

    const imagesDir = path.join(dir, 'plane-images');
    const service = createService({
      imagesDir,
      fetch: (url, init) => (url.startsWith(INTERNET) ? internet.fetch(url, init) : intranet.fetch(url, init)),
    });
    await addBoth(service);
    await service.sync();
    const todo = store.data.todos.find((item) => item.plane_ref?.identifier === 'BC-2');
    if (!todo) throw new Error('missing synced todo');

    // Without images: true, markers and metadata are returned with zero asset/file downloads.
    intranet.calls.length = 0;
    const withoutDownload = await service.itemDetails({ todo_id: todo.id });
    expect(withoutDownload.downloaded).toBe(false);
    expect(withoutDownload.description).toBe('花屏截图：\n[image 1]');
    expect(withoutDownload.comments[0].text).toBe('现场照片\n[image 2]');
    expect(withoutDownload.attachments).toEqual([
      { name: 'log.txt', size: 2048 },
      { name: 'screen.png', size: 8192 },
    ]);
    expect(withoutDownload.images).toEqual([
      { n: 1, where: 'description', source: descAsset },
      { n: 2, where: 'comment', source: commentImage, author: '项目负责人' },
      { n: 3, where: 'attachment', source: attachAsset, name: 'screen.png' },
    ]);
    expect(intranet.calls.some((call) => call.path.includes('/assets/'))).toBe(false);
    expect(intranet.calls.some((call) => call.url === descPresigned || call.url === commentImage)).toBe(false);

    // With images: true, all three images are downloaded into imagesDir and presigned URLs receive no API key.
    intranet.calls.length = 0;
    const withDownload = await service.itemDetails({ todo_id: todo.id, images: true });
    expect(withDownload.downloaded).toBe(true);
    expect(withDownload.images).toHaveLength(3);
    for (const image of withDownload.images) {
      expect(image.error).toBeUndefined();
      expect(image.file).toBeDefined();
      expect(path.resolve(image.file!).startsWith(path.resolve(imagesDir))).toBe(true);
      expect(fs.existsSync(image.file!)).toBe(true);
    }
    expect(intranet.calls.find((call) => call.url === descPresigned)?.apiKey).toBeUndefined();
    expect(intranet.calls.find((call) => call.url === attachPresigned)?.apiKey).toBeUndefined();
    expect(intranet.calls.find((call) => call.url === commentImage)?.apiKey).toBeUndefined();

    // Marking the todo done and pruning removes the work item's image folder.
    await service.setDone(todo.id, true);
    await service.pruneImages();
    expect(withDownload.images.every((image) => !fs.existsSync(image.file!))).toBe(true);

    // Without imagesDir, asking for images reports that download is not set up.
    const unconfigured = createService({
      fetch: (url, init) => (url.startsWith(INTERNET) ? internet.fetch(url, init) : intranet.fetch(url, init)),
    });
    const noDir = await unconfigured.itemDetails({ todo_id: todo.id, images: true });
    expect(noDir.downloaded).toBe(true);
    expect(noDir.images.every((image) => image.error === 'image download is not set up')).toBe(true);
  });

  it('calls onSynced after every sync regardless of outcome and swallows callback errors', async () => {
    const onSynced = vi.fn();
    const service = createService({ onSynced });
    await addBoth(service);

    await service.sync();
    expect(onSynced).toHaveBeenCalledTimes(1);

    intranet.setDown(true);
    await service.sync();
    expect(onSynced).toHaveBeenCalledTimes(2);

    const throwingService = createService({
      onSynced: () => {
        throw new Error('prune failed');
      },
    });
    intranet.setDown(false);
    await expect(throwingService.sync()).resolves.toMatchObject({
      results: [expect.objectContaining({ id: 'conn_1', ok: true })],
    });
  });
});
