/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  PlaneActivity,
  PlaneAttachment,
  PlaneComment,
  PlaneIssue,
  PlaneIssueProperty,
  PlaneIssueType,
  PlaneLink,
  PlaneLabel,
  PlaneMember,
  PlaneProject,
  PlaneState,
} from '@process/services/todo/plane/mapping';

/** One made-up Plane workspace served through a fetch function, for client and sync tests. */
export type FakePlaneData = {
  token: string;
  slug: string;
  me: PlaneMember;
  members: PlaneMember[];
  projects: PlaneProject[];
  states: Record<string, PlaneState[]>;
  labels: Record<string, PlaneLabel[]>;
  issues: Record<string, PlaneIssue[]>;
  /** Per work item id. */
  comments?: Record<string, PlaneComment[]>;
  links?: Record<string, PlaneLink[]>;
  /** Work item history per work item id; without it /activities/ answers 404. */
  activities?: Record<string, PlaneActivity[]>;
  attachments?: Record<string, PlaneAttachment[]>;
  /** Asset download URLs keyed by asset id; when undefined, /assets/{id}/ answers 404 (older Plane). */
  assets?: Record<string, { url: string }>;
  /** Binary files keyed by full URL, served for any matching GET (recording apiKey in calls). */
  files?: Record<string, Uint8Array>;
  /** Serve work items only under /work-items/, as newer Plane does. */
  workItemsOnly?: boolean;
  /** Page size for lists, to exercise cursor paging; otherwise the per_page the client asks for. */
  pageSize?: number;
  /** The most per_page allows: 1000 in current Plane, 100 in older versions (400 above it). */
  maxPerPage?: number;
  /** Status a work item list answers when it names its fields, for a deployment that cannot. */
  fieldsError?: number;
  /** Work item lists leave descriptions out, as some deployments do; one work item still has it. */
  listWithoutDescriptions?: boolean;
  /** Projects the user is not a member of: Plane lists public ones but answers 403 inside them. */
  forbidden?: string[];
  /** The user is a workspace guest: the workspace member list answers 403. */
  guest?: boolean;
  /** Members per project, as /projects/{id}/members/ returns them (plain users). */
  projectMembers?: Record<string, PlaneMember[]>;
  /** Work item types per project, served under the given path; without them those paths answer 404. */
  types?: Record<
    string,
    {
      segment: 'issue-types' | 'work-item-types';
      types: PlaneIssueType[];
      properties: Record<string, PlaneIssueProperty[]>;
    }
  >;
};

export type FakeCall = {
  method: string;
  url: string;
  path: string;
  /** The query string, e.g. ?per_page=1000&fields=id,name. */
  query: string;
  body: unknown;
  apiKey: string | undefined;
  /** Length of the response body. */
  bytes?: number;
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export function fakePlane(data: FakePlaneData) {
  const calls: FakeCall[] = [];
  let down = false;

  const page = <T>(items: T[], url: URL) => {
    const size = data.pageSize ?? Number(url.searchParams.get('per_page') || 1000);
    const cursor = url.searchParams.get('cursor');
    const start = cursor ? Number(cursor) : 0;
    const results = items.slice(start, start + size);
    const more = start + size < items.length;
    return { results, next_cursor: more ? String(start + size) : null, next_page_results: more };
  };

  const fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    if (down) throw new TypeError('fetch failed');
    const url = new URL(input);
    const fullUrl = url.toString();
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const call: FakeCall = { method, url: fullUrl, path, query: url.search, body, apiKey: headers['X-API-Key'] };
    calls.push(call);
    if (method === 'GET' && data.files && Object.hasOwn(data.files, fullUrl)) {
      const fileBytes = data.files[fullUrl];
      call.bytes = fileBytes.byteLength;
      return new Response(new Uint8Array(fileBytes), {
        status: 200,
        headers: { 'Content-Length': String(fileBytes.byteLength) },
      });
    }
    const response = respond(url, method, path, headers, body);
    call.bytes = (await response.clone().text()).length;
    return response;
  };

  const respond = (
    url: URL,
    method: string,
    path: string,
    headers: Record<string, string>,
    body: Record<string, unknown> | undefined
  ): Response => {
    // Plane's API key check defines no WWW-Authenticate header, so Django REST answers 403, not 401.
    if (headers['X-API-Key'] !== data.token) return json(403, { detail: 'Given API token is not valid' });
    const refused = () => json(403, { detail: 'You do not have permission to perform this action.' });
    const perPage = Number(url.searchParams.get('per_page') || 0);
    if (perPage > (data.maxPerPage ?? 1000)) {
      return json(400, { detail: `Invalid per_page value. Cannot exceed ${data.maxPerPage ?? 1000}.` });
    }

    if (path === '/users/me/') return json(200, data.me);
    const workspace = `/workspaces/${data.slug}`;
    if (!path.startsWith(`${workspace}/`)) return json(404, { detail: 'Not found' });
    const rest = path.slice(workspace.length);
    if (rest === '/members/') return data.guest ? refused() : json(200, data.members);
    if (rest === '/projects/') return json(200, page(data.projects, url));
    const assetMatch = rest.match(/^\/assets\/([^/]+)\/$/);
    if (assetMatch && method === 'GET') {
      const assetId = decodeURIComponent(assetMatch[1]);
      const asset = data.assets?.[assetId];
      if (!asset) return json(404, { detail: 'Not found' });
      return json(200, {
        asset_id: assetId,
        asset_url: asset.url,
        asset_name: `${assetId}.png`,
        asset_type: 'image/png',
      });
    }
    const issueCollection = data.workItemsOnly ? 'work-items' : 'issues';

    // A work item by its readable id, e.g. /issues/BC-2/.
    const byIdentifier = rest.match(/^\/([a-z-]+)\/([A-Za-z0-9_]+)-(\d+)\/$/);
    if (byIdentifier) {
      const [, collection, projectIdentifier, sequence] = byIdentifier;
      const project = data.projects.find((candidate) => candidate.identifier === projectIdentifier);
      const issue = project
        ? (data.issues[project.id] ?? []).find((candidate) => candidate.sequence_id === Number(sequence))
        : undefined;
      if (collection !== issueCollection || !project || !issue) return json(404, { detail: 'Not found' });
      return json(200, { ...issue, project_id: project.id });
    }

    const match = rest.match(/^\/projects\/([^/]+)\/([^/]+)\/(?:([^/]+)\/)?(?:([a-z-]+)\/)?$/);
    if (!match) return json(404, { detail: 'Not found' });
    const [, projectId, collection, itemId, sub] = match;
    if (data.forbidden?.includes(projectId)) return refused();
    if (collection === 'members' && !itemId) return json(200, data.projectMembers?.[projectId] ?? []);
    if (collection === 'states') return json(200, page(data.states[projectId] ?? [], url));
    if (collection === 'labels') return json(200, data.labels[projectId] ?? []);
    const typeData = data.types?.[projectId];
    if (typeData && collection === typeData.segment && method === 'GET') {
      if (!itemId) return json(200, typeData.types);
      const properties = typeData.segment === 'issue-types' ? 'issue-properties' : 'work-item-properties';
      if (sub === properties) return json(200, typeData.properties[itemId] ?? []);
      return json(404, { detail: 'Not found' });
    }
    if (collection !== issueCollection) return json(404, { detail: 'Not found' });
    const issues = data.issues[projectId] ?? [];
    if (!itemId && method === 'GET') {
      const fields = url.searchParams.get('fields')?.split(',');
      if (fields && data.fieldsError) return json(data.fieldsError, { detail: 'Server error' });
      const listed = data.listWithoutDescriptions
        ? issues.map(({ description_html: _html, description_stripped: _plain, ...rest }) => rest)
        : issues;
      const picked = fields
        ? listed.map((issue) => Object.fromEntries(Object.entries(issue).filter(([key]) => fields.includes(key))))
        : listed;
      return json(200, page(picked, url));
    }
    const issue = issues.find((candidate) => candidate.id === itemId);
    if (!issue) return json(404, { detail: 'Not found' });
    if (sub === 'comments' && method === 'POST') return json(201, { id: 'comment-1', ...body });
    const attachmentsPath = issueCollection === 'issues' ? 'issue-attachments' : 'attachments';
    if (method === 'GET' && sub === 'comments') return json(200, page(data.comments?.[issue.id] ?? [], url));
    if (method === 'GET' && sub === 'links' && data.links) return json(200, data.links[issue.id] ?? []);
    if (method === 'GET' && sub === 'activities' && data.activities)
      return json(200, page(data.activities[issue.id] ?? [], url));
    if (method === 'GET' && sub === attachmentsPath && data.attachments)
      return json(200, data.attachments[issue.id] ?? []);
    if (sub) return json(404, { detail: 'Not found' });
    if (method === 'GET') return json(200, issue);
    if (!sub && method === 'PATCH') {
      Object.assign(issue, body);
      return json(200, issue);
    }
    return json(405, { detail: 'Method not allowed' });
  };

  return {
    fetch,
    calls,
    setDown: (value: boolean) => {
      down = value;
    },
  };
}

/** A workspace with one project, its states and labels, and work items assigned to "me" and to others. */
export function sampleWorkspace(overrides: Partial<FakePlaneData> = {}): FakePlaneData {
  const now = new Date('2026-12-01T09:00:00Z').toISOString();
  return {
    token: 'plane_api_test_token',
    slug: 'meter-team',
    me: { id: 'u-me', display_name: '测试用户', email: 'me@example.test' },
    members: [
      { id: 'm1', member: { id: 'u-me', display_name: '测试用户' } },
      { id: 'm2', member: { id: 'u-lead', display_name: '项目负责人' } },
    ],
    projects: [{ id: 'p1', name: '北辰 A1', identifier: 'BC' }],
    states: {
      p1: [
        { id: 's-backlog', name: '待规划', group: 'backlog', sequence: 1 },
        { id: 's-todo', name: '待处理', group: 'unstarted', sequence: 2, default: true },
        { id: 's-doing', name: '进行中', group: 'started', sequence: 3 },
        { id: 's-done', name: '已完成', group: 'completed', sequence: 4 },
        { id: 's-closed', name: '已关闭', group: 'cancelled', sequence: 5 },
      ],
    },
    labels: { p1: [{ id: 'l-bug', name: '缺陷' }] },
    issues: {
      p1: [
        {
          id: 'i1',
          name: '整理接口文档',
          sequence_id: 1,
          state: 's-doing',
          assignees: ['u-me'],
          priority: 'high',
          target_date: '2026-12-10',
          created_by: 'u-lead',
          created_at: now,
          updated_at: now,
          description_html: '<p>补齐<b>字段</b>说明</p>',
        },
        {
          id: 'i2',
          name: '显示屏偶发花屏',
          sequence_id: 2,
          state: 's-todo',
          assignees: ['u-me'],
          labels: ['l-bug'],
          priority: 'urgent',
          created_by: 'u-me',
          created_at: now,
          updated_at: now,
        },
        {
          id: 'i3',
          name: '别人的任务',
          sequence_id: 3,
          state: 's-todo',
          assignees: ['u-lead'],
          created_at: now,
          updated_at: now,
        },
      ],
    },
    ...overrides,
  };
}
