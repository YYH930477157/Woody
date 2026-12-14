/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { PlaneClient, type FetchLike } from '@process/services/todo/plane/client';
import {
  createPlaneImageStore,
  DETACHED_TTL_MS,
  MAX_IMAGE_BYTES,
  MAX_IMAGES,
} from '@process/services/todo/plane/images';
import type { PlaneImageSource } from '@process/services/todo/plane/mapping';

const BASE = 'https://plane.example.test';
const CONNECTION = { id: 'conn_1', base_url: BASE };
const TOKEN = 'plane_api_secret_token';
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const GIF_BYTES = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00]);
const WEBP_BYTES = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

const clientFor = (fetch: FetchLike) =>
  new PlaneClient({
    base_url: BASE,
    workspace_slug: 'meter-team',
    token: TOKEN,
    fetch,
    sleep: async () => {},
  });

const planeTodo = (connectionId: string, issueId: string, status: ITodoItem['status']): ITodoItem => ({
  id: `todo_${issueId}`,
  title: issueId,
  status,
  source: 'plane',
  created_at: 1,
  updated_at: 1,
  plane_ref: {
    connection_id: connectionId,
    issue_id: issueId,
    project_id: 'p1',
    identifier: 'BC-1',
    url: `${BASE}/meter-team/projects/p1/issues/${issueId}`,
    state_id: 's1',
    state_name: status === 'done' ? 'Done' : 'Todo',
    state_group: status === 'done' ? 'completed' : 'unstarted',
    kind: 'defect',
    priority: 'high',
  },
});

describe('Plane image store', () => {
  let root: string;
  let extraDirs: string[];
  let clock: number;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'plane-images-'));
    extraDirs = [];
    clock = new Date('2026-12-10T12:00:00Z').getTime();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    for (const dir of extraDirs) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('sends the API key only to the public API and never to presigned, plain same-origin or external URLs', async () => {
    const assetUuid = '11111111-2222-3333-4444-555555555555';
    const presignedUrl = 'https://s3.storage.test/bucket/shot.png?X-Amz-Signature=topsecret';
    const sameOriginUrl = `${BASE}/uploads/screen.jpg`;
    const relativePath = '/media/anim.gif';
    const externalUrl = 'https://cdn.other.test/diagram.webp';
    const apiUrl = `${BASE}/api/v1/workspaces/meter-team/files/plot.png`;
    const legacyAsset = '66666666-7777-4888-9999-000000000000';
    const legacyUrl = `${BASE}/api/assets/v2/workspaces/meter-team/projects/p1/${legacyAsset}/`;
    const legacyPresigned = 'https://s3.storage.test/bucket/legacy.png?X-Amz-Signature=topsecret';
    const calls: { url: string; apiKey: string | undefined }[] = [];

    const fetch: FetchLike = async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, apiKey: headers['X-API-Key'] });
      if (url === `${BASE}/api/v1/workspaces/meter-team/assets/${assetUuid}/`) {
        return new Response(JSON.stringify({ asset_id: assetUuid, asset_url: presignedUrl }), { status: 200 });
      }
      if (url === presignedUrl) return new Response(new Uint8Array(PNG_BYTES), { status: 200 });
      if (url === sameOriginUrl) return new Response(new Uint8Array(JPEG_BYTES), { status: 200 });
      if (url === `${BASE}${relativePath}`) return new Response(new Uint8Array(GIF_BYTES), { status: 200 });
      if (url === externalUrl) return new Response(new Uint8Array(WEBP_BYTES), { status: 200 });
      if (url === apiUrl) return new Response(new Uint8Array(PNG_BYTES), { status: 200 });
      if (url === `${BASE}/api/v1/workspaces/meter-team/assets/${legacyAsset}/`) {
        return new Response(JSON.stringify({ asset_id: legacyAsset, asset_url: legacyPresigned }), { status: 200 });
      }
      if (url === legacyPresigned) return new Response(new Uint8Array(JPEG_BYTES), { status: 200 });
      return new Response('', { status: 404 });
    };

    const store = createPlaneImageStore({ root, now: () => clock });
    const sources: PlaneImageSource[] = [
      { n: 1, where: 'description', source: assetUuid },
      { n: 2, where: 'description', source: sameOriginUrl },
      { n: 3, where: 'comment', source: relativePath, author: 'Wang Wu' },
      { n: 4, where: 'comment', source: externalUrl, author: 'Li Si' },
      { n: 5, where: 'comment', source: apiUrl, author: 'Li Si' },
      { n: 6, where: 'comment', source: legacyUrl, author: 'Li Si' },
    ];

    const saved = await store.fetchImages(clientFor(fetch), CONNECTION, 'issue-1', sources);

    expect(saved.map((entry) => path.extname(entry.file ?? ''))).toEqual([
      '.png',
      '.jpg',
      '.gif',
      '.webp',
      '.png',
      '.jpg',
    ]);
    expect(saved.every((entry) => entry.file && fs.existsSync(entry.file))).toBe(true);
    expect(calls).toEqual([
      { url: `${BASE}/api/v1/workspaces/meter-team/assets/${assetUuid}/`, apiKey: TOKEN },
      { url: presignedUrl, apiKey: undefined },
      { url: sameOriginUrl, apiKey: undefined },
      { url: `${BASE}${relativePath}`, apiKey: undefined },
      { url: externalUrl, apiKey: undefined },
      { url: apiUrl, apiKey: TOKEN },
      { url: `${BASE}/api/v1/workspaces/meter-team/assets/${legacyAsset}/`, apiKey: TOKEN },
      { url: legacyPresigned, apiKey: undefined },
    ]);
  });

  it('decodes data URLs locally without any network request', async () => {
    const fetch = vi.fn<FetchLike>(async () => {
      throw new Error('unexpected network call');
    });
    const dataUrl = `data:image/png;base64,${Buffer.from(PNG_BYTES).toString('base64')}`;
    const store = createPlaneImageStore({ root, now: () => clock });

    const [result] = await store.fetchImages(clientFor(fetch), CONNECTION, 'issue-data', [
      { n: 1, where: 'description', source: dataUrl },
    ]);

    expect(fetch).not.toHaveBeenCalled();
    expect(result.error).toBeUndefined();
    expect(result.file?.endsWith('.png')).toBe(true);
    expect(new Uint8Array(fs.readFileSync(result.file!))).toEqual(PNG_BYTES);
  });

  it('refuses HTML bodies, oversized bodies and unsupported sources without failing other images', async () => {
    const missingUuid = '22222222-3333-4444-5555-666666666666';
    const forbiddenUuid = '33333333-4444-5555-6666-777777777777';
    const throttledUuid = '44444444-5555-6666-7777-888888888888';
    const htmlUrl = 'https://cdn.other.test/login.html';
    const hugeUrl = 'https://cdn.other.test/huge.png';
    const okUrl = 'https://cdn.other.test/good.png';

    const fetch: FetchLike = async (url) => {
      if (url.endsWith('/users/me/')) return new Response(JSON.stringify({ id: 'u1' }), { status: 200 });
      if (url.includes(missingUuid)) return new Response('', { status: 404 });
      if (url.includes(forbiddenUuid)) return new Response('', { status: 403 });
      if (url.includes(throttledUuid)) return new Response('', { status: 429, headers: { 'Retry-After': '1' } });
      if (url === htmlUrl) return new Response('<html><body>Sign in</body></html>', { status: 200 });
      if (url === hugeUrl) {
        return new Response('', { status: 200, headers: { 'Content-Length': String(MAX_IMAGE_BYTES + 1) } });
      }
      if (url === okUrl) return new Response(new Uint8Array(PNG_BYTES), { status: 200 });
      return new Response('', { status: 500 });
    };

    const store = createPlaneImageStore({ root, now: () => clock });
    const results = await store.fetchImages(clientFor(fetch), CONNECTION, 'issue-mix', [
      { n: 1, where: 'description', source: htmlUrl },
      { n: 2, where: 'description', source: hugeUrl },
      { n: 3, where: 'description', source: 'ftp://files.example.test/a.png' },
      { n: 4, where: 'description', source: missingUuid },
      { n: 5, where: 'description', source: forbiddenUuid },
      { n: 6, where: 'description', source: throttledUuid },
      { n: 7, where: 'description', source: okUrl },
    ]);

    expect(results.map((entry) => entry.error)).toEqual([
      'not a PNG, JPEG, GIF or WebP image',
      'larger than 10 MB',
      'unsupported image source',
      'Plane gives no download for it: an older Plane, or the file was removed',
      'no access to it',
      'Plane is throttling requests, try again in a minute',
      undefined,
    ]);
    expect(results[6].file && fs.existsSync(results[6].file)).toBe(true);
  });

  it('reuses an existing file on a second call without network requests and refreshes its mtime', async () => {
    const url = 'https://cdn.other.test/cached.png';
    const fetch = vi.fn<FetchLike>(async () => new Response(new Uint8Array(PNG_BYTES), { status: 200 }));
    const store = createPlaneImageStore({ root, now: () => clock });
    const input: PlaneImageSource[] = [{ n: 1, where: 'description', source: url }];

    const [first] = await store.fetchImages(clientFor(fetch), CONNECTION, 'issue-cache', input);
    expect(fetch).toHaveBeenCalledTimes(1);
    const firstMtime = fs.statSync(first.file!).mtimeMs;

    clock += 2 * 24 * 60 * 60 * 1000;
    const [second] = await store.fetchImages(clientFor(fetch), CONNECTION, 'issue-cache', input);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(second.file).toBe(first.file);
    const refreshedMtime = fs.statSync(second.file!).mtimeMs;
    expect(refreshedMtime).toBeGreaterThan(firstMtime);
  });

  it('fetches at most 10 images per call and marks the rest as not downloaded', async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response(new Uint8Array(PNG_BYTES), { status: 200 }));
    const store = createPlaneImageStore({ root, now: () => clock });
    const sources: PlaneImageSource[] = Array.from({ length: MAX_IMAGES + 2 }, (_, index) => ({
      n: index + 1,
      where: 'description',
      source: `https://cdn.other.test/img-${index + 1}.png`,
    }));

    const results = await store.fetchImages(clientFor(fetch), CONNECTION, 'issue-many', sources);

    expect(fetch).toHaveBeenCalledTimes(MAX_IMAGES);
    expect(results.slice(0, MAX_IMAGES).every((entry) => Boolean(entry.file))).toBe(true);
    expect(results.slice(MAX_IMAGES).map((entry) => entry.error)).toEqual([
      'not downloaded: only the first 10 images are fetched at a time',
      'not downloaded: only the first 10 images are fetched at a time',
    ]);
  });

  it('prunes done and expired detached items while keeping open, fresh and outside-root files', async () => {
    const fetch: FetchLike = async () => new Response(new Uint8Array(PNG_BYTES), { status: 200 });
    const store = createPlaneImageStore({ root, now: () => clock });
    const save = (connId: string, issueId: string) =>
      store.fetchImages(clientFor(fetch), { id: connId, base_url: BASE }, issueId, [
        { n: 1, where: 'description', source: `https://cdn.other.test/${connId}-${issueId}.png` },
      ]);

    const [doneImg] = await save('conn_done', 'issue-done');
    const [openImg] = await save('conn_keep', 'issue-open');
    const [oldDetached] = await save('conn_old', 'issue-old');

    // Advance 4 days, then add a fresh detached work item.
    clock += DETACHED_TTL_MS + 60_000;
    const [freshDetached] = await save('conn_keep', 'issue-fresh');

    // Create an external folder with a file and link it inside root via junction/symlink.
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'plane-images-outside-'));
    extraDirs.push(outside);
    const outsideFile = path.join(outside, 'keep.txt');
    fs.writeFileSync(outsideFile, 'do not delete');
    const linkParent = path.join(root, 'conn_link');
    fs.mkdirSync(linkParent, { recursive: true });
    fs.symlinkSync(outside, path.join(linkParent, 'issue-linked'), process.platform === 'win32' ? 'junction' : 'dir');

    // Also create a sibling folder sharing the root prefix to verify containment checks.
    const sibling = `${root}-sibling`;
    extraDirs.push(sibling);
    fs.mkdirSync(sibling, { recursive: true });
    const siblingFile = path.join(sibling, 'untouched.txt');
    fs.writeFileSync(siblingFile, 'safe');

    await store.prune([
      planeTodo('conn_done', 'issue-done', 'done'),
      planeTodo('conn_keep', 'issue-open', 'pending'),
      planeTodo('conn_link', 'issue-linked', 'done'),
    ]);

    expect(fs.existsSync(doneImg.file!)).toBe(false);
    expect(fs.existsSync(path.join(root, 'conn_done'))).toBe(false);
    expect(fs.existsSync(oldDetached.file!)).toBe(false);
    expect(fs.existsSync(path.join(root, 'conn_old'))).toBe(false);

    expect(fs.existsSync(openImg.file!)).toBe(true);
    expect(fs.existsSync(freshDetached.file!)).toBe(true);
    expect(fs.existsSync(outsideFile)).toBe(true);
    expect(fs.existsSync(siblingFile)).toBe(true);

    // Pruning a non-existent root is a silent no-op.
    const missingStore = createPlaneImageStore({ root: path.join(root, 'does-not-exist'), now: () => clock });
    await expect(missingStore.prune([])).resolves.toBeUndefined();
  });
});
