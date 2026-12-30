/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { startTodoAgentRpc, type TodoAgentHandlers } from '@process/services/todo/agentRpc';

describe('the todo MCP endpoint in the main process', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  const start = async (given: Partial<TodoAgentHandlers> | undefined) => {
    const handlers: TodoAgentHandlers | undefined = given && {
      planeItem: vi.fn(),
      workbench: vi.fn(),
      workbenchDirectory: vi.fn(),
      docStandard: vi.fn(),
      docLibrary: vi.fn(),
      manualRun: vi.fn(),
      ...given,
    };
    const rpc = await startTodoAgentRpc(() => handlers);
    close = rpc.close;
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(`http://127.0.0.1:${rpc.port}/todo`, {
        method: 'POST',
        headers: { authorization: `Bearer ${rpc.token}`, ...headers },
        body: JSON.stringify(body),
      });
    return { rpc, post };
  };

  it('answers a Plane work item request with the handler text', async () => {
    const planeItem = vi.fn(async () => ({ text: 'BC-2 · defect · 显示屏偶发花屏' }));
    const { post } = await start({ planeItem, workbench: vi.fn(), workbenchDirectory: vi.fn(), docStandard: vi.fn() });
    const response = await post({ action: 'plane_item', identifier: ' BC-2 ' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: 'BC-2 · defect · 显示屏偶发花屏' });
    expect(planeItem).toHaveBeenCalledWith({ identifier: 'BC-2' });

    const withImages = await post({ action: 'plane_item', identifier: 'BC-2', images: true });
    expect(withImages.status).toBe(200);
    expect(planeItem).toHaveBeenLastCalledWith({ identifier: 'BC-2', images: true });

    expect((await post({ action: 'plane_item', identifier: 'BC-2', images: 'yes' })).status).toBe(400);
  });

  it('refuses requests without the secret, from a browser page, or of another shape', async () => {
    const planeItem = vi.fn(async () => ({ text: 'never' }));
    const workbench = vi.fn(async () => ({ text: 'never' }));
    const { rpc, post } = await start({ planeItem, workbench, workbenchDirectory: vi.fn(), docStandard: vi.fn() });
    const url = `http://127.0.0.1:${rpc.port}/todo`;
    expect((await post({ action: 'plane_item', identifier: 'BC-2' }, { authorization: 'Bearer wrong' })).status).toBe(
      403
    );
    expect((await fetch(url)).status).toBe(403);
    expect(
      (await post({ action: 'plane_item', identifier: 'BC-2' }, { origin: 'https://evil.example.test' })).status
    ).toBe(403);
    expect((await post({ action: 'todo_delete', id: 'x' })).status).toBe(400);
    const empty = await post({ action: 'plane_item' });
    expect(empty.status).toBe(400);
    expect((await empty.json()).error).toContain('METER-12');
    expect((await post({ action: 'plane_item', identifier: 'x'.repeat(10_000) })).status).toBe(400);
    expect((await post({ action: 'workbench', name: 'x'.repeat(500) })).status).toBe(400);
    expect((await post({ action: 'workbench', team_id: 'other' })).status).toBe(400);
    expect(planeItem).not.toHaveBeenCalled();
    expect(workbench).not.toHaveBeenCalled();
  });

  it('takes a whole chapter of a manual, but no other request of that size', async () => {
    const manualRun = vi.fn(async () => ({ text: 'write-1 is saved' }));
    const docLibrary = vi.fn();
    const { post } = await start({ manualRun, docLibrary });
    const data = { markdown: 'x'.repeat(200_000) };
    const reply = await post({ action: 'manual_run', op: 'submit', workspace: 'D:/proj', unit: 'write-1', data });
    expect(await reply.json()).toEqual({ text: 'write-1 is saved' });
    expect(manualRun).toHaveBeenCalledWith('D:/proj', expect.objectContaining({ op: 'submit', unit: 'write-1', data }));
    expect((await post({ action: 'manual_run', op: 'submit', data: 'x'.repeat(1_100_000) })).status).toBe(400);
    expect((await post({ action: 'manual_run', op: 'delete' })).status).toBe(400);
    expect((await post({ action: 'manual_run', op: 'write' })).status).toBe(200);
    expect((await post({ action: 'doc_library', op: 'search', query: 'x'.repeat(9000) })).status).toBe(400);
    expect(manualRun).toHaveBeenCalledTimes(2);
    expect(docLibrary).not.toHaveBeenCalled();
  });

  it('answers a workbench request with the workspace and name the todo MCP sends', async () => {
    const workbench = vi.fn(async () => ({ text: 'Workbench: 北辰 A1' }));
    const { post } = await start({ planeItem: vi.fn(), workbench, workbenchDirectory: vi.fn(), docStandard: vi.fn() });
    const response = await post({ action: 'workbench', workspace: 'D:\\work\\beichen', name: ' 北辰A1 ' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ text: 'Workbench: 北辰 A1' });
    expect(workbench).toHaveBeenCalledWith({ workspace: 'D:\\work\\beichen', name: '北辰A1' });
    expect((await post({ action: 'workbench' })).status).toBe(200);
    expect(workbench).toHaveBeenLastCalledWith({});
  });

  it('answers a request for the standard of the user manual', async () => {
    const docStandard = vi.fn(async () => ({ text: 'Document standard for the user manual (manual)' }));
    const { post } = await start({ planeItem: vi.fn(), workbench: vi.fn(), workbenchDirectory: vi.fn(), docStandard });
    const response = await post({ action: 'doc_standard', kind: 'manual' });
    expect(await response.json()).toEqual({ text: 'Document standard for the user manual (manual)' });
    expect(docStandard).toHaveBeenCalledTimes(1);
  });

  it('refuses a document standard request for an unknown kind or with extra fields', async () => {
    const docStandard = vi.fn(async () => ({ text: 'never' }));
    const { post } = await start({ planeItem: vi.fn(), workbench: vi.fn(), workbenchDirectory: vi.fn(), docStandard });
    const unknown = await post({ action: 'doc_standard', kind: 'spec' });
    expect(unknown.status).toBe(400);
    expect((await unknown.json()).error).toContain('manual (user manual)');
    expect((await post({ action: 'doc_standard', kind: 'manual', path: 'C:/x.docx' })).status).toBe(400);
    expect(docStandard).not.toHaveBeenCalled();
  });

  it('passes a document library request with the agent workspace to the handler', async () => {
    const docLibrary = vi.fn(async () => ({ text: 'Document library search: 冻结' }));
    const { post } = await start({ docLibrary });
    const response = await post({ action: 'doc_library', op: 'search', workspace: 'D:/proj', query: '冻结', k: 3 });
    expect(await response.json()).toEqual({ text: 'Document library search: 冻结' });
    expect(docLibrary).toHaveBeenCalledWith({ op: 'search', workspace: 'D:/proj', query: '冻结', k: 3 });
  });

  it('refuses a document library request with an unknown op, a k over 20 or extra fields', async () => {
    const docLibrary = vi.fn(async () => ({ text: 'never' }));
    const { post } = await start({ docLibrary });
    const unknown = await post({ action: 'doc_library', op: 'delete' });
    expect((await unknown.json()).error).toContain('Give op: search');
    expect((await post({ action: 'doc_library', op: 'search', query: 'x', k: 50 })).status).toBe(400);
    expect((await post({ action: 'doc_library', op: 'list', token: 'x' })).status).toBe(400);
    expect(docLibrary).not.toHaveBeenCalled();
  });

  it('answers the workbench list for an email scan, and only with nothing else asked', async () => {
    const workbenchDirectory = vi.fn(async () => ({ text: '- 北辰 A1 — also called: BC-A1' }));
    const workbench = vi.fn(async () => ({ text: 'never' }));
    const { post } = await start({ planeItem: vi.fn(), workbench, workbenchDirectory, docStandard: vi.fn() });
    const response = await post({ action: 'workbench_directory' });
    expect(await response.json()).toEqual({ text: '- 北辰 A1 — also called: BC-A1' });
    expect((await post({ action: 'workbench_directory', name: '北辰' })).status).toBe(400);
    expect(workbenchDirectory).toHaveBeenCalledTimes(1);
    expect(workbench).not.toHaveBeenCalled();
  });

  it('says so while the todo bridge is not ready yet', async () => {
    const { post } = await start(undefined);
    const response = await post({ action: 'plane_item', todo_id: 'todo_2' });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain('starting');
  });
});
