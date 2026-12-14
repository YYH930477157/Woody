/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlaneErrorCode, PlaneUser } from '@/common/types/todo/planeTypes';
import {
  toPlaneUser,
  type PlaneActivity,
  type PlaneAttachment,
  type PlaneComment,
  type PlaneIssue,
  type PlaneIssueProperty,
  type PlaneIssueType,
  type PlaneLink,
  type PlaneLabel,
  type PlaneMember,
  type PlaneProject,
  type PlaneState,
} from './mapping';

/** A failed Plane call; the message (PLANE_<CODE>) is what reaches the renderer. */
export class PlaneApiError extends Error {
  constructor(
    readonly code: PlaneErrorCode,
    readonly status?: number
  ) {
    super(`PLANE_${code}`);
    this.name = 'PlaneApiError';
  }
}

/** Thrown when a downloaded file exceeds the configured byte limit. */
export class PlaneDownloadTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super('PLANE_TOO_LARGE');
    this.name = 'PlaneDownloadTooLargeError';
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_DOWNLOAD_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
// A page of a thousand work items takes the server a while.
const LIST_TIMEOUT_MS = 60_000;
const ME_PATH = '/users/me/';
// Plane serves up to 1000 items a page; older versions stop at 100 and answer 400 to more.
const LARGE_PAGE = 1000;
const SMALL_PAGE = 100;
const MAX_PAGES = 100;
// Plane throttles API keys (60 requests a minute by default); wait out a 429 a few times.
const RATE_LIMIT_RETRIES = 3;
const RATE_LIMIT_MAX_WAIT_MS = 65_000;

type Page<T> = { results?: T[]; next_cursor?: string | null; next_page_results?: boolean };

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Seconds to wait from Retry-After, or from X-RateLimit-Reset (epoch seconds). */
function rateLimitWait(response: Response, now: number): number {
  const retryAfter = Number(response.headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
  const reset = Number(response.headers.get('x-ratelimit-reset'));
  if (Number.isFinite(reset) && reset > 0) return Math.max(1000, reset * 1000 - now);
  return 5000;
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) throw new PlaneDownloadTooLargeError(maxBytes);
    return new Uint8Array(buffer);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (let step = await reader.read(); !step.done; step = await reader.read()) {
      const { value } = step;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch((): undefined => undefined);
        throw new PlaneDownloadTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (chunks.length === 1) return chunks[0];
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

/**
 * Plane public API v1 client authenticated by a personal API token (X-API-Key). Work items moved
 * from /issues/ to /work-items/ in newer Plane; the client falls back on a 404 and remembers.
 */
export class PlaneClient {
  private issuePath: 'issues' | 'work-items' = 'issues';
  private pageSize = LARGE_PAGE;
  /** The deployment failed a work item list that named its fields; it gets whole work items. */
  private fieldsRefused = false;
  private readonly fetch: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly options: {
      base_url: string;
      workspace_slug: string;
      token: string;
      fetch: FetchLike;
      sleep?: (ms: number) => Promise<void>;
    }
  ) {
    this.fetch = options.fetch;
    this.sleep = options.sleep ?? defaultSleep;
  }

  private get workspace(): string {
    return `/workspaces/${encodeURIComponent(this.options.workspace_slug)}`;
  }

  private async request<T>(method: string, path: string, body?: unknown, timeout = REQUEST_TIMEOUT_MS): Promise<T> {
    const url = `${this.options.base_url}/api/v1${path}`;
    for (let attempt = 0; ; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeout);
      let response: Response;
      try {
        response = await this.fetch(url, {
          method,
          headers: {
            'X-API-Key': this.options.token,
            Accept: 'application/json',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        });
      } catch {
        throw new PlaneApiError('NETWORK');
      } finally {
        clearTimeout(timer);
      }
      if (response.status === 429) {
        const wait = rateLimitWait(response, Date.now());
        if (attempt >= RATE_LIMIT_RETRIES || wait > RATE_LIMIT_MAX_WAIT_MS) throw new PlaneApiError('RATE_LIMIT', 429);
        await this.sleep(wait);
        continue;
      }
      if (response.status === 401) throw new PlaneApiError('AUTH', 401);
      if (response.status === 403) throw new PlaneApiError(await this.refusal(path), 403);
      if (response.status === 404) throw new PlaneApiError('NOT_FOUND', 404);
      if (!response.ok) throw new PlaneApiError('HTTP', response.status);
      if (response.status === 204) return undefined as T;
      const text = await response.text();
      if (!text) return undefined as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        // An HTML page (login redirect, proxy error) instead of the API.
        throw new PlaneApiError('HTTP', response.status);
      }
    }
  }

  /**
   * Plane answers 403 both to a token it does not accept and to a project the user is not a member
   * of. /users/me/ needs nothing but a valid token, so it tells which of the two this is.
   */
  private async refusal(path: string): Promise<PlaneErrorCode> {
    if (path === ME_PATH) return 'AUTH';
    try {
      await this.request('GET', ME_PATH);
      return 'FORBIDDEN';
    } catch (error) {
      return error instanceof PlaneApiError && error.code === 'AUTH' ? 'AUTH' : 'FORBIDDEN';
    }
  }

  /** Every item of a list endpoint, whether it pages (cursor) or returns a plain array. */
  private async list<T>(path: string, query = ''): Promise<T[]> {
    try {
      return await this.pages<T>(path, query);
    } catch (error) {
      if (!(error instanceof PlaneApiError) || error.status !== 400 || this.pageSize !== LARGE_PAGE) throw error;
      this.pageSize = SMALL_PAGE;
      try {
        return await this.pages<T>(path, query);
      } catch (retry) {
        // Not the page size, then.
        this.pageSize = LARGE_PAGE;
        throw retry;
      }
    }
  }

  private async pages<T>(path: string, query: string): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = `per_page=${this.pageSize}${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const body: T[] | Page<T> = await this.request<T[] | Page<T>>(
        'GET',
        `${path}?${params}`,
        undefined,
        LIST_TIMEOUT_MS
      );
      if (Array.isArray(body)) return body;
      items.push(...(body?.results ?? []));
      if (!body?.next_page_results || !body.next_cursor || body.next_cursor === cursor) return items;
      cursor = body.next_cursor;
    }
    return items;
  }

  private async withIssuePath<T>(run: (segment: string) => Promise<T>): Promise<T> {
    try {
      return await run(this.issuePath);
    } catch (error) {
      if (!(error instanceof PlaneApiError) || error.code !== 'NOT_FOUND' || this.issuePath === 'work-items') {
        throw error;
      }
      const result = await run('work-items');
      this.issuePath = 'work-items';
      return result;
    }
  }

  /** Where this Plane serves work items, as far as the client has found out. */
  get workItemPath(): 'issues' | 'work-items' {
    return this.issuePath;
  }

  async me(): Promise<PlaneUser> {
    return toPlaneUser(await this.request<PlaneMember>('GET', ME_PATH));
  }

  projects(): Promise<PlaneProject[]> {
    return this.list<PlaneProject>(`${this.workspace}/projects/`);
  }

  /** Everyone in the workspace; Plane refuses it to guests. */
  members(): Promise<PlaneMember[]> {
    return this.list<PlaneMember>(`${this.workspace}/members/`);
  }

  /** The members of one project the user belongs to; open to guests too. */
  projectMembers(projectId: string): Promise<PlaneMember[]> {
    return this.list<PlaneMember>(`${this.workspace}/projects/${projectId}/members/`);
  }

  states(projectId: string): Promise<PlaneState[]> {
    return this.list<PlaneState>(`${this.workspace}/projects/${projectId}/states/`);
  }

  labels(projectId: string): Promise<PlaneLabel[]> {
    return this.list<PlaneLabel>(`${this.workspace}/projects/${projectId}/labels/`);
  }

  /**
   * Every work item of a project. With `fields`, Plane sends only those (leaving out the
   * descriptions, the bulk of a list); a deployment that fails such a list gets asked for whole ones.
   */
  issues(projectId: string, fields?: readonly string[]): Promise<PlaneIssue[]> {
    return this.withIssuePath(async (segment) => {
      const path = `${this.workspace}/projects/${projectId}/${segment}/`;
      if (!fields || this.fieldsRefused) return this.list<PlaneIssue>(path);
      try {
        return await this.list<PlaneIssue>(path, `&fields=${fields.join(',')}`);
      } catch (error) {
        if (!(error instanceof PlaneApiError) || error.code !== 'HTTP') throw error;
        this.fieldsRefused = true;
        return this.list<PlaneIssue>(path);
      }
    });
  }

  updateIssue(
    projectId: string,
    issueId: string,
    patch: { state?: string; name?: string; target_date?: string | null }
  ): Promise<PlaneIssue> {
    return this.withIssuePath((segment) =>
      this.request<PlaneIssue>('PATCH', `${this.workspace}/projects/${projectId}/${segment}/${issueId}/`, patch)
    );
  }

  issue(projectId: string, issueId: string): Promise<PlaneIssue> {
    return this.withIssuePath((segment) =>
      this.request<PlaneIssue>('GET', `${this.workspace}/projects/${projectId}/${segment}/${issueId}/`)
    );
  }

  /** A work item by its readable id, e.g. METER-12; its project_id says which project it is in. */
  issueByIdentifier(identifier: string): Promise<PlaneIssue> {
    return this.withIssuePath((segment) =>
      this.request<PlaneIssue>('GET', `${this.workspace}/${segment}/${encodeURIComponent(identifier)}/`)
    );
  }

  comments(projectId: string, issueId: string): Promise<PlaneComment[]> {
    return this.withIssuePath((segment) =>
      this.list<PlaneComment>(`${this.workspace}/projects/${projectId}/${segment}/${issueId}/comments/`)
    );
  }

  /** A work item's history, oldest first (Plane leaves comments out of it). */
  activities(projectId: string, issueId: string): Promise<PlaneActivity[]> {
    return this.withIssuePath((segment) =>
      this.list<PlaneActivity>(`${this.workspace}/projects/${projectId}/${segment}/${issueId}/activities/`)
    );
  }

  links(projectId: string, issueId: string): Promise<PlaneLink[]> {
    return this.withIssuePath((segment) =>
      this.list<PlaneLink>(`${this.workspace}/projects/${projectId}/${segment}/${issueId}/links/`)
    );
  }

  /** /issues/ calls them issue-attachments, /work-items/ attachments. */
  attachments(projectId: string, issueId: string): Promise<PlaneAttachment[]> {
    return this.withIssuePath((segment) =>
      this.list<PlaneAttachment>(
        `${this.workspace}/projects/${projectId}/${segment}/${issueId}/${segment === 'issues' ? 'issue-attachments' : 'attachments'}/`
      )
    );
  }

  /** Work item types, where the deployment has them: /issue-types/, or /work-item-types/ in newer Plane. */
  async issueTypes(
    projectId: string
  ): Promise<{ types: PlaneIssueType[]; segment: 'issue-types' | 'work-item-types' }> {
    const base = `${this.workspace}/projects/${projectId}`;
    try {
      return { types: await this.list<PlaneIssueType>(`${base}/issue-types/`), segment: 'issue-types' };
    } catch (error) {
      if (!(error instanceof PlaneApiError) || error.code !== 'NOT_FOUND') throw error;
      return { types: await this.list<PlaneIssueType>(`${base}/work-item-types/`), segment: 'work-item-types' };
    }
  }

  /** The custom properties of one work item type. */
  issueTypeProperties(
    projectId: string,
    typeId: string,
    segment: 'issue-types' | 'work-item-types'
  ): Promise<PlaneIssueProperty[]> {
    const properties = segment === 'issue-types' ? 'issue-properties' : 'work-item-properties';
    return this.list<PlaneIssueProperty>(
      `${this.workspace}/projects/${projectId}/${segment}/${encodeURIComponent(typeId)}/${properties}/`
    );
  }

  async addComment(projectId: string, issueId: string, html: string): Promise<void> {
    await this.withIssuePath((segment) =>
      this.request('POST', `${this.workspace}/projects/${projectId}/${segment}/${issueId}/comments/`, {
        comment_html: html,
      })
    );
  }

  /** Presigned download URL for a Plane file asset (embedded image or attachment). */
  async assetUrl(assetId: string): Promise<string> {
    const body = await this.request<{ asset_url?: unknown }>(
      'GET',
      `${this.workspace}/assets/${encodeURIComponent(assetId)}/`
    );
    if (!body || typeof body.asset_url !== 'string' || !body.asset_url.trim()) {
      throw new PlaneApiError('HTTP');
    }
    return body.asset_url.trim();
  }

  /**
   * Download raw bytes from a URL with a 30 s timeout and a byte cap. Sends X-API-Key only when
   * `withKey` is true, and strips it on any cross-origin redirect so the key never leaves Plane.
   */
  async download(url: string, withKey: boolean, maxBytes: number): Promise<{ bytes: Uint8Array }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
    try {
      let currentUrl = url;
      let sendKey = withKey;
      let keyOrigin: string | null = null;
      if (withKey) {
        try {
          keyOrigin = new URL(url).origin;
        } catch {
          throw new PlaneApiError('NETWORK');
        }
      }
      let response: Response | undefined;

      for (let hops = 0; hops <= MAX_DOWNLOAD_REDIRECTS; hops += 1) {
        try {
          response = await this.fetch(currentUrl, {
            method: 'GET',
            ...(sendKey ? { headers: { 'X-API-Key': this.options.token }, redirect: 'manual' as const } : {}),
            signal: controller.signal,
          });
        } catch {
          throw new PlaneApiError('NETWORK');
        }
        if (sendKey && REDIRECT_STATUSES.has(response.status)) {
          const location = response.headers.get('location');
          void response.body?.cancel().catch((): undefined => undefined);
          if (!location || hops === MAX_DOWNLOAD_REDIRECTS) throw new PlaneApiError('HTTP', response.status);
          let next: URL;
          try {
            next = new URL(location, currentUrl);
          } catch {
            throw new PlaneApiError('HTTP', response.status);
          }
          if (next.protocol !== 'http:' && next.protocol !== 'https:') {
            throw new PlaneApiError('HTTP', response.status);
          }
          currentUrl = next.toString();
          sendKey = next.origin === keyOrigin;
          continue;
        }
        break;
      }

      if (!response) throw new PlaneApiError('NETWORK');
      if (response.status === 404) throw new PlaneApiError('NOT_FOUND', 404);
      if (response.status === 401 || response.status === 403) throw new PlaneApiError('FORBIDDEN', response.status);
      if (!response.ok) throw new PlaneApiError('HTTP', response.status);

      const lengthHeader = response.headers.get('content-length')?.trim();
      if (lengthHeader) {
        const length = Number(lengthHeader);
        if (Number.isFinite(length) && length > maxBytes) {
          void response.body?.cancel().catch((): undefined => undefined);
          throw new PlaneDownloadTooLargeError(maxBytes);
        }
      }

      try {
        return { bytes: await readBoundedBytes(response, maxBytes) };
      } catch (error) {
        if (error instanceof PlaneDownloadTooLargeError) throw error;
        throw new PlaneApiError('NETWORK');
      }
    } finally {
      clearTimeout(timer);
    }
  }
}
