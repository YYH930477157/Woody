/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it, vi } from 'vitest';
import { PlaneApiError, PlaneClient, type FetchLike } from '@process/services/todo/plane/client';
import { fakePlane, sampleWorkspace } from './planeFake';

const BASE = 'https://plane.example.test';

const clientFor = (fetch: FetchLike, token = 'plane_api_test_token', sleep = vi.fn(async () => {})) =>
  new PlaneClient({ base_url: BASE, workspace_slug: 'meter-team', token, fetch, sleep });

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'resolved';
  } catch (error) {
    return error instanceof PlaneApiError ? error.code : 'other';
  }
};

describe('PlaneClient', () => {
  it('sends the API key and reads the token owner', async () => {
    const plane = fakePlane(sampleWorkspace());
    const me = await clientFor(plane.fetch).me();
    expect(me).toEqual({ id: 'u-me', display_name: '测试用户', email: 'me@example.test' });
    expect(plane.calls[0]).toMatchObject({ method: 'GET', path: '/users/me/', apiKey: 'plane_api_test_token' });
  });

  it('follows cursor pages and accepts plain arrays', async () => {
    const workspace = sampleWorkspace({ pageSize: 2 });
    const plane = fakePlane(workspace);
    const client = clientFor(plane.fetch);
    expect((await client.issues('p1')).map((issue) => issue.id)).toEqual(['i1', 'i2', 'i3']);
    expect(plane.calls.filter((call) => call.path.endsWith('/issues/'))).toHaveLength(2);
    expect((await client.labels('p1')).map((label) => label.name)).toEqual(['缺陷']);
  });

  it('falls back to /work-items/ once and remembers it', async () => {
    const plane = fakePlane(sampleWorkspace({ workItemsOnly: true }));
    const client = clientFor(plane.fetch);
    expect(await client.issues('p1')).toHaveLength(3);
    await client.updateIssue('p1', 'i1', { state: 's-done' });
    await client.addComment('p1', 'i1', '<p>ok</p>');
    const issueCalls = plane.calls.filter((call) => /\/(issues|work-items)\//.test(call.path)).map((call) => call.path);
    expect(issueCalls).toEqual([
      '/workspaces/meter-team/projects/p1/issues/',
      '/workspaces/meter-team/projects/p1/work-items/',
      '/workspaces/meter-team/projects/p1/work-items/i1/',
      '/workspaces/meter-team/projects/p1/work-items/i1/comments/',
    ]);
    expect(plane.calls.at(-1)?.body).toEqual({ comment_html: '<p>ok</p>' });
  });

  it('waits out a rate limit, then gives up after a few tries', async () => {
    const sleep = vi.fn(async () => {});
    let limited = 2;
    const fetch: FetchLike = async () =>
      limited-- > 0
        ? new Response('{}', { status: 429, headers: { 'Retry-After': '3' } })
        : new Response(JSON.stringify({ id: 'u-me', display_name: 'me' }), { status: 200 });
    await expect(clientFor(fetch, 'x', sleep).me()).resolves.toMatchObject({ id: 'u-me' });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(3000);

    const always: FetchLike = async () => new Response('{}', { status: 429, headers: { 'Retry-After': '1' } });
    expect(await codeOf(clientFor(always, 'x', sleep).me())).toBe('RATE_LIMIT');
  });

  it('names the failure', async () => {
    const plane = fakePlane(sampleWorkspace());
    expect(await codeOf(clientFor(plane.fetch, 'wrong').me())).toBe('AUTH');
    expect(await codeOf(clientFor(plane.fetch).updateIssue('p1', 'missing', { name: 'x' }))).toBe('NOT_FOUND');
    plane.setDown(true);
    expect(await codeOf(clientFor(plane.fetch).me())).toBe('NETWORK');
    const html: FetchLike = async () => new Response('<html>login</html>', { status: 200 });
    expect(await codeOf(clientFor(html).me())).toBe('HTTP');
    const broken: FetchLike = async () => new Response('oops', { status: 502 });
    const error = await clientFor(broken)
      .me()
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PlaneApiError);
    expect((error as PlaneApiError).message).toBe('PLANE_HTTP');
  });

  it('asks for a thousand items a page, and a hundred from a Plane that allows no more', async () => {
    const many = sampleWorkspace();
    many.issues.p1 = Array.from({ length: 2500 }, (_, index) => ({ ...many.issues.p1[2], id: `x${index}` }));
    const current = fakePlane(many);
    expect(await clientFor(current.fetch).issues('p1')).toHaveLength(2500);
    expect(current.calls.map((call) => call.query)).toEqual([
      '?per_page=1000',
      '?per_page=1000&cursor=1000',
      '?per_page=1000&cursor=2000',
    ]);

    const older = fakePlane({ ...many, maxPerPage: 100 });
    const client = clientFor(older.fetch);
    expect(await client.issues('p1')).toHaveLength(2500);
    expect(await client.states('p1')).toHaveLength(5);
    const queries = older.calls.map((call) => call.query);
    expect(queries.filter((query) => query.startsWith('?per_page=1000'))).toEqual(['?per_page=1000']);
    expect(queries).toHaveLength(1 + 25 + 1);
  });

  it('lists only the fields asked for, and whole work items where the deployment fails that', async () => {
    const plane = fakePlane(sampleWorkspace());
    const [first] = await clientFor(plane.fetch).issues('p1', ['id', 'name', 'assignees']);
    expect(first).toEqual({ id: 'i1', name: '整理接口文档', assignees: ['u-me'] });
    expect(plane.calls[0].query).toBe('?per_page=1000&fields=id,name,assignees');

    const strict = fakePlane(sampleWorkspace({ fieldsError: 500 }));
    const client = clientFor(strict.fetch);
    expect((await client.issues('p1', ['id']))[0]).toMatchObject({ description_html: '<p>补齐<b>字段</b>说明</p>' });
    await client.issues('p1', ['id']);
    expect(strict.calls.map((call) => call.query.includes('fields='))).toEqual([true, false, false]);
  });

  it('tells a refused token from a project the user is not a member of, though Plane answers 403 to both', async () => {
    const plane = fakePlane(sampleWorkspace({ forbidden: ['p1'] }));
    const refused = await clientFor(plane.fetch)
      .states('p1')
      .catch((caught: unknown) => caught);
    expect(refused).toMatchObject({ code: 'FORBIDDEN', status: 403, message: 'PLANE_FORBIDDEN' });
    expect(plane.calls.map((call) => call.path)).toEqual(['/workspaces/meter-team/projects/p1/states/', '/users/me/']);
    expect(await codeOf(clientFor(plane.fetch, 'wrong').states('p1'))).toBe('AUTH');
    expect(await codeOf(clientFor(plane.fetch, 'wrong').me())).toBe('AUTH');
    const proxy: FetchLike = async () => new Response('', { status: 401 });
    expect(await codeOf(clientFor(proxy).states('p1'))).toBe('AUTH');
  });
});
