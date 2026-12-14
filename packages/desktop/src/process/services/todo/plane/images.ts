/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash, randomUUID } from 'node:crypto';
import type { Stats } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { PlaneApiError, PlaneDownloadTooLargeError, type PlaneClient } from './client';
import type { PlaneItemImage } from './details';
import type { PlaneImageSource } from './mapping';

/**
 * Local store for Plane work item images downloaded on behalf of an agent. Files live under
 * `<root>/<safe(connection.id)>/<safe(issueId)>/<sha256-16><ext>` so they can be reused across
 * calls and pruned cleanly once the todo is done or a detached work item has gone unused for 3 days.
 */

export const MAX_IMAGES = 10;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const DETACHED_TTL_MS = 3 * 24 * 60 * 60 * 1000;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA_IMAGE_PATTERN = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=\s]+)$/i;
const TOO_MANY_ERROR = `not downloaded: only the first ${MAX_IMAGES} images are fetched at a time`;

type ImageClient = Pick<PlaneClient, 'assetUrl' | 'download'>;
type ImageExtension = '.png' | '.jpg' | '.gif' | '.webp';

const safe = (value: string): string => value.replace(/[^A-Za-z0-9_-]/g, '_') || '_';

const stemOf = (source: string): string => createHash('sha256').update(source).digest('hex').slice(0, 16);

const isInsideRoot = (resolvedRoot: string, candidate: string): boolean => {
  const resolvedCandidate = path.resolve(candidate);
  const relative = path.relative(resolvedRoot, resolvedCandidate);
  return (
    Boolean(relative) &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !relative.startsWith('../') &&
    !path.isAbsolute(relative)
  );
};

/** Identify PNG, JPEG, GIF or WebP by magic bytes; anything else is refused. */
function detectImageExtension(bytes: Uint8Array): ImageExtension | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return '.png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return '.jpg';
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return '.gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return '.webp';
  }
  return null;
}

function errorReason(error: unknown, fromAssetLookup: boolean): string {
  if (error instanceof PlaneDownloadTooLargeError) return 'larger than 10 MB';
  if (error instanceof PlaneApiError) {
    if (error.code === 'NOT_FOUND')
      return fromAssetLookup
        ? 'Plane gives no download for it: an older Plane, or the file was removed'
        : 'image not found';
    if (error.code === 'FORBIDDEN' || error.code === 'AUTH') return 'no access to it';
    if (error.code === 'NETWORK') return 'Plane could not be reached';
    if (error.code === 'RATE_LIMIT') return 'Plane is throttling requests, try again in a minute';
    return 'download failed';
  }
  return 'download failed';
}

async function findCachedFile(dir: string, stem: string): Promise<string | null> {
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return null;
  }
  const prefix = `${stem}.`;
  for (const entry of entries) {
    if (!entry.startsWith(prefix) || entry.endsWith('.tmp')) continue;
    const candidate = path.join(dir, entry);
    try {
      const stat = await fs.lstat(candidate);
      if (!stat.isSymbolicLink() && stat.isFile()) return candidate;
    } catch {
      continue;
    }
  }
  return null;
}

type Loaded = { bytes: Uint8Array } | { error: string };

/** An asset by its id: the public assets endpoint gives a presigned URL, which never receives X-API-Key. */
async function loadAsset(client: ImageClient, baseUrl: string, assetId: string): Promise<Loaded> {
  let rawUrl: string;
  try {
    rawUrl = await client.assetUrl(assetId);
  } catch (error) {
    return { error: errorReason(error, true) };
  }
  let resolved: URL;
  try {
    resolved = new URL(rawUrl, baseUrl);
  } catch {
    return { error: 'download failed' };
  }
  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    return { error: 'unsupported image source' };
  }
  try {
    return await client.download(resolved.toString(), false, MAX_IMAGE_BYTES);
  } catch (error) {
    return { error: errorReason(error, false) };
  }
}

async function loadImageBytes(client: ImageClient, baseUrl: string, source: string): Promise<Loaded> {
  if (UUID_PATTERN.test(source)) return loadAsset(client, baseUrl, source);

  const dataMatch = source.match(DATA_IMAGE_PATTERN);
  if (dataMatch) {
    const payload = dataMatch[2].replace(/\s+/g, '');
    if (Math.floor((payload.length * 3) / 4) > MAX_IMAGE_BYTES + 3) {
      return { error: 'larger than 10 MB' };
    }
    const bytes = Buffer.from(payload, 'base64');
    if (bytes.byteLength > MAX_IMAGE_BYTES) return { error: 'larger than 10 MB' };
    return { bytes };
  }

  if (/^https?:\/\//i.test(source) || source.startsWith('/')) {
    let baseOrigin: string;
    let resolved: URL;
    try {
      baseOrigin = new URL(baseUrl).origin;
      resolved = new URL(source, baseUrl);
    } catch {
      return { error: 'unsupported image source' };
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return { error: 'unsupported image source' };
    }
    const sameOrigin = resolved.origin === baseOrigin;
    // Plane accepts the API key on its public API (/api/v1/) only. Older content links images
    // through the web app's asset routes (/api/assets/v2/.../<asset id>/), which need a browser
    // session; their asset id goes through the public assets endpoint instead.
    const lastSegment = resolved.pathname.split('/').filter(Boolean).at(-1) ?? '';
    if (
      sameOrigin &&
      resolved.pathname.startsWith('/api/') &&
      !resolved.pathname.startsWith('/api/v1/') &&
      UUID_PATTERN.test(lastSegment)
    ) {
      const viaAsset = await loadAsset(client, baseUrl, lastSegment);
      if (!('error' in viaAsset)) return viaAsset;
    }
    // Without the key, redirects (to object storage, say) are followed as usual. With it they are
    // not followed across origins, so the key cannot leave Plane.
    const withKey = sameOrigin && resolved.pathname.startsWith('/api/v1/');
    try {
      return await client.download(resolved.toString(), withKey, MAX_IMAGE_BYTES);
    } catch (error) {
      return { error: errorReason(error, false) };
    }
  }

  return { error: 'unsupported image source' };
}

async function removeIssueDir(resolvedRoot: string, issueDir: string): Promise<void> {
  if (!isInsideRoot(resolvedRoot, issueDir)) return;
  const dirStat = await fs.lstat(issueDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return;
  const children = await fs.readdir(issueDir);
  let skipped = false;
  for (const child of children) {
    const childPath = path.join(issueDir, child);
    if (!isInsideRoot(resolvedRoot, childPath)) {
      skipped = true;
      continue;
    }
    const childStat = await fs.lstat(childPath);
    if (childStat.isSymbolicLink() || !childStat.isFile()) {
      skipped = true;
      continue;
    }
    await fs.unlink(childPath);
  }
  if (!skipped) await fs.rmdir(issueDir);
}

/**
 * Create a disk-backed store under `root` for Plane work item images, with sequential fetching,
 * reuse by source hash and automatic pruning of done or stale items.
 */
export function createPlaneImageStore(options: { root: string; now?: () => number }) {
  const resolvedRoot = path.resolve(options.root);
  const now = options.now ?? Date.now;

  return {
    /**
     * Download up to `MAX_IMAGES` images for one work item sequentially, reusing cached files and
     * refreshing their mtime. One failing image never fails the others.
     */
    async fetchImages(
      client: ImageClient,
      connection: { id: string; base_url: string },
      issueId: string,
      images: PlaneImageSource[]
    ): Promise<PlaneItemImage[]> {
      if (images.length === 0) return [];
      const issueDir = path.join(resolvedRoot, safe(connection.id), safe(issueId));
      const results: PlaneItemImage[] = [];

      for (const [index, image] of images.entries()) {
        if (index >= MAX_IMAGES) {
          results.push({ ...image, error: TOO_MANY_ERROR });
          continue;
        }
        try {
          if (!isInsideRoot(resolvedRoot, issueDir)) {
            results.push({ ...image, error: 'download failed' });
            continue;
          }
          const stem = stemOf(image.source);
          const cached = await findCachedFile(issueDir, stem);
          if (cached) {
            const timestamp = new Date(now());
            await fs.utimes(cached, timestamp, timestamp).catch((error: unknown) => {
              console.warn('[PlaneImages] failed to refresh image mtime:', error);
            });
            results.push({ ...image, file: cached });
            continue;
          }

          const loaded = await loadImageBytes(client, connection.base_url, image.source);
          if ('error' in loaded) {
            results.push({ ...image, error: loaded.error });
            continue;
          }
          const extension = detectImageExtension(loaded.bytes);
          if (!extension) {
            results.push({ ...image, error: 'not a PNG, JPEG, GIF or WebP image' });
            continue;
          }

          await fs.mkdir(issueDir, { recursive: true });
          const filePath = path.join(issueDir, `${stem}${extension}`);
          if (!isInsideRoot(resolvedRoot, filePath)) {
            results.push({ ...image, error: 'download failed' });
            continue;
          }
          const tmpPath = path.join(issueDir, `.${stem}.${randomUUID().slice(0, 8)}.tmp`);
          try {
            await fs.writeFile(tmpPath, loaded.bytes);
            await fs.rename(tmpPath, filePath);
          } catch (writeError) {
            await fs.unlink(tmpPath).catch((): undefined => undefined);
            throw writeError;
          }
          const timestamp = new Date(now());
          await fs.utimes(filePath, timestamp, timestamp).catch((error: unknown) => {
            console.warn('[PlaneImages] failed to set image mtime:', error);
          });
          results.push({ ...image, file: filePath });
        } catch (error) {
          console.warn('[PlaneImages] failed to save image:', error);
          results.push({ ...image, error: 'download failed' });
        }
      }

      return results;
    },

    /**
     * Delete image folders of done Plane todos and of detached work items unused for more than
     * `DETACHED_TTL_MS`, then remove empty connection folders. Never follows symlinks or deletes
     * outside `root`; logs and swallows filesystem errors.
     */
    async prune(todos: ITodoItem[]): Promise<void> {
      try {
        let rootStat: Stats;
        try {
          rootStat = await fs.lstat(resolvedRoot);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
          throw error;
        }
        if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return;

        const todoStates = new Map<string, 'open' | 'done'>();
        for (const todo of todos) {
          if (!todo.plane_ref) continue;
          const key = `${safe(todo.plane_ref.connection_id)}\n${safe(todo.plane_ref.issue_id)}`;
          const state = todo.status === 'done' ? 'done' : 'open';
          if (todoStates.get(key) !== 'open') todoStates.set(key, state);
        }

        const currentTime = now();
        const connections = await fs.readdir(resolvedRoot);
        for (const connName of connections) {
          const connDir = path.join(resolvedRoot, connName);
          if (!isInsideRoot(resolvedRoot, connDir)) continue;
          try {
            const connStat = await fs.lstat(connDir);
            if (connStat.isSymbolicLink() || !connStat.isDirectory()) continue;

            const issues = await fs.readdir(connDir);
            for (const issueName of issues) {
              const issueDir = path.join(connDir, issueName);
              if (!isInsideRoot(resolvedRoot, issueDir)) continue;
              try {
                const issueStat = await fs.lstat(issueDir);
                if (issueStat.isSymbolicLink() || !issueStat.isDirectory()) continue;

                const state = todoStates.get(`${connName}\n${issueName}`);
                if (state === 'open') continue;
                if (state === 'done') {
                  await removeIssueDir(resolvedRoot, issueDir);
                  continue;
                }

                // Detached work item (not on the todo list): keep until unused for DETACHED_TTL_MS.
                const children = await fs.readdir(issueDir);
                let newestMtime: number | null = null;
                let hasNonFile = false;
                for (const child of children) {
                  const childPath = path.join(issueDir, child);
                  const childStat = await fs.lstat(childPath);
                  if (childStat.isSymbolicLink() || !childStat.isFile()) {
                    hasNonFile = true;
                    continue;
                  }
                  if (newestMtime === null || childStat.mtimeMs > newestMtime) {
                    newestMtime = childStat.mtimeMs;
                  }
                }
                if (newestMtime === null && hasNonFile) continue;
                const lastUsed = newestMtime ?? issueStat.mtimeMs;
                if (currentTime - lastUsed > DETACHED_TTL_MS) {
                  await removeIssueDir(resolvedRoot, issueDir);
                }
              } catch (error) {
                console.warn('[PlaneImages] failed to prune issue folder:', error);
              }
            }

            const remaining = await fs.readdir(connDir);
            if (remaining.length === 0 && isInsideRoot(resolvedRoot, connDir)) {
              await fs.rmdir(connDir);
            }
          } catch (error) {
            console.warn('[PlaneImages] failed to prune connection folder:', error);
          }
        }
      } catch (error) {
        console.warn('[PlaneImages] prune failed:', error);
      }
    },
  };
}
