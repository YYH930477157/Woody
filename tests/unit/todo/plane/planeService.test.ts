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
import { createPlaneService, type TokenCipher } from '@process/services/todo/plane';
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

  const fetch = (url: string, init?: RequestInit) =>
    url.startsWith(INTRANET) ? intranet.fetch(url, init) : internet.fetch(url, init);

  const createService = () =>
    createPlaneService({
      configFile,
      cipher,
      store,
      fetch,
      newId: () => `todo_${++ids}`,
      now: () => NOW,
      sleep: async () => {},
      newConnectionId: (() => {
        let next = 0;
        return () => `conn_${++next}`;
      })(),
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
});
