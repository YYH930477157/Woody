/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlaneErrorCode, PlaneUser } from '@/common/types/todo/planeTypes';
import {
  toPlaneUser,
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

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const REQUEST_TIMEOUT_MS = 20_000;
const PAGE_SIZE = 100;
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

/**
 * Plane public API v1 client authenticated by a personal API token (X-API-Key). Work items moved
 * from /issues/ to /work-items/ in newer Plane; the client falls back on a 404 and remembers.
 */
export class PlaneClient {
  private issuePath: 'issues' | 'work-items' = 'issues';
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

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const url = `${this.options.base_url}/api/v1${path}`;
    for (let attempt = 0; ; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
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
      if (response.status === 401 || response.status === 403) throw new PlaneApiError('AUTH', response.status);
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

  /** Every item of a list endpoint, whether it pages (cursor) or returns a plain array. */
  private async list<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const query = `per_page=${PAGE_SIZE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const body: T[] | Page<T> = await this.request<T[] | Page<T>>('GET', `${path}?${query}`);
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
    return toPlaneUser(await this.request<PlaneMember>('GET', '/users/me/'));
  }

  projects(): Promise<PlaneProject[]> {
    return this.list<PlaneProject>(`${this.workspace}/projects/`);
  }

  members(): Promise<PlaneMember[]> {
    return this.list<PlaneMember>(`${this.workspace}/members/`);
  }

  states(projectId: string): Promise<PlaneState[]> {
    return this.list<PlaneState>(`${this.workspace}/projects/${projectId}/states/`);
  }

  labels(projectId: string): Promise<PlaneLabel[]> {
    return this.list<PlaneLabel>(`${this.workspace}/projects/${projectId}/labels/`);
  }

  issues(projectId: string): Promise<PlaneIssue[]> {
    return this.withIssuePath((segment) =>
      this.list<PlaneIssue>(`${this.workspace}/projects/${projectId}/${segment}/`)
    );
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
}
