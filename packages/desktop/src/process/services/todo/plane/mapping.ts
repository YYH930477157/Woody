/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ITodoItem } from '@/common/types/todo/todoTypes';
import type {
  PlaneIssueKind,
  PlanePriority,
  PlaneStateGroup,
  PlaneUser,
  TodoPlaneRef,
} from '@/common/types/todo/planeTypes';

/**
 * Pure mapping between Plane's public API (v1) objects and todos. Field names follow open-source
 * Plane; where versions differ (assignees vs assignee_ids, objects vs ids) both are read.
 */

export type PlaneProject = {
  id: string;
  name: string;
  identifier?: string;
  archived_at?: string | null;
  /** False for a public project the user can see but never joined; Plane refuses its contents. */
  is_member?: boolean;
};
export type PlaneState = {
  id: string;
  name: string;
  group: PlaneStateGroup;
  color?: string;
  sequence?: number;
  default?: boolean;
};
export type PlaneLabel = { id: string; name: string };
/** A work item type, on deployments that have them (task, defect, …). */
export type PlaneIssueType = { id: string; name?: string; is_default?: boolean; is_active?: boolean };
/** A custom property of a work item type. */
export type PlaneIssueProperty = {
  id: string;
  name?: string;
  display_name?: string;
  property_type?: string;
  relation_type?: string | null;
  is_required?: boolean;
  is_multi?: boolean;
  is_active?: boolean;
};
export type PlaneMember = {
  id: string;
  display_name?: string;
  first_name?: string;
  last_name?: string;
  email?: string;
  member?: PlaneMember;
};

type Ref = string | { id?: string; name?: string } | null | undefined;

export type PlaneIssue = {
  id: string;
  name: string;
  description_html?: string | null;
  description_stripped?: string | null;
  priority?: string | null;
  target_date?: string | null;
  sequence_id?: number | null;
  state?: Ref;
  state_id?: string | null;
  assignees?: Ref[];
  assignee_ids?: string[];
  labels?: Ref[];
  label_ids?: string[];
  /** Work item type, where the deployment has types. */
  type?: Ref;
  issue_type?: Ref;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  completed_at?: string | null;
  archived_at?: string | null;
  is_draft?: boolean;
  /** The project, where the work item was looked up by its readable id. */
  project?: Ref;
  project_id?: string | null;
  parent?: Ref;
  start_date?: string | null;
};

/** A comment on a work item; the author comes as an id, or with details on some deployments. */
export type PlaneComment = {
  id: string;
  comment_html?: string | null;
  comment_stripped?: string | null;
  actor?: string | null;
  actor_detail?: PlaneMember | null;
  created_by?: string | null;
  created_at?: string;
};

export type PlaneLink = { id: string; title?: string | null; url?: string | null };

/** One entry of a work item's history. An assignee change names the user in old_identifier or new_identifier. */
export type PlaneActivity = {
  field?: string | null;
  old_identifier?: string | null;
  new_identifier?: string | null;
  created_at?: string | null;
};

export type PlaneAttachment = {
  id: string;
  attributes?: { name?: string; size?: number; type?: string } | null;
  asset?: string | null;
  asset_url?: string | null;
};

/** One image found in a work item's description, comments or attachments. */
export type PlaneImageSource = {
  n: number;
  where: 'description' | 'comment' | 'attachment';
  source: string;
  name?: string;
  author?: string;
};

/** Done work items stay on the list this long, so the done view shows recent ones. */
export const RECENT_DONE_MS = 30 * 24 * 60 * 60 * 1000;
const NOTES_MAX = 2000;
const DEFECT_PATTERN = /缺陷|bug|defect|故障|问题单/i;
const PRIORITIES = new Set<string>(['urgent', 'high', 'medium', 'low', 'none']);
// First path segments of Plane pages that are not a workspace.
const RESERVED_SEGMENTS = new Set([
  'api',
  'accounts',
  'create-workspace',
  'god-mode',
  'invitations',
  'onboarding',
  'profile',
  'sign-in',
  'sign-up',
  'workspace-invitations',
]);

/** Plane address and workspace from any page URL of the workspace, e.g. https://plane.example.com/team/projects/. */
export function parsePlaneUrl(input: string): { base_url: string; workspace_slug: string } | null {
  const text = input.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const slug = url.pathname.split('/').find(Boolean);
  if (!slug || RESERVED_SEGMENTS.has(slug.toLowerCase())) return null;
  return { base_url: url.origin, workspace_slug: decodeURIComponent(slug) };
}

/** The id of a field Plane sends as an id or as an object. */
export const idOf = (value: Ref): string | null => (typeof value === 'string' ? value : (value?.id ?? null));

const idsOf = (values: Ref[] | undefined, fallback: string[] | undefined): string[] =>
  (values ?? fallback ?? []).map((value) => idOf(value)).filter((id): id is string => Boolean(id));

export const issueStateId = (issue: PlaneIssue): string | null => issue.state_id || idOf(issue.state);
export const issueAssignees = (issue: PlaneIssue): string[] => idsOf(issue.assignees, issue.assignee_ids);

export function memberName(member: PlaneMember | undefined): string | undefined {
  const user = member?.member ?? member;
  if (!user) return undefined;
  const full = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return user.display_name?.trim() || full || user.email || undefined;
}

export const toPlaneUser = (user: PlaneMember): PlaneUser => ({
  id: user.id,
  display_name: memberName(user) ?? user.id,
  ...(user.email ? { email: user.email } : {}),
});

/** Defect tickets are told apart by the work item type or a label such as 缺陷 or Bug. */
export function issueKind(issue: PlaneIssue, labels: Map<string, string>): PlaneIssueKind {
  const typeName = [issue.type, issue.issue_type]
    .map((value) => (typeof value === 'object' && value ? value.name : typeof value === 'string' ? value : ''))
    .join(' ');
  if (DEFECT_PATTERN.test(typeName)) return 'defect';
  const labelNames = (issue.labels ?? issue.label_ids ?? []).map((value) =>
    typeof value === 'object' && value?.name ? value.name : (labels.get(idOf(value) ?? '') ?? '')
  );
  return labelNames.some((name) => DEFECT_PATTERN.test(name)) ? 'defect' : 'task';
}

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  amp: '&',
};

const decodeEntities = (text: string): string =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === '#') {
      const value = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : match;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match;
  });

const cleanLines = (text: string, max: number): string =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, max);

const htmlToPlain = (html: string): string =>
  decodeEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr)>/gi, '\n')
      .replace(/<li[^>]*>/gi, '- ')
      .replace(/<[^>]+>/g, '')
  );

/** Plain text of Plane rich text: line breaks kept at block ends, tags dropped; `fallback` when there is no HTML. */
export function richText(html: string | null | undefined, fallback: string | null | undefined, max: number): string {
  const trimmed = html?.trim();
  return cleanLines(trimmed ? htmlToPlain(trimmed) : (fallback ?? ''), max);
}

const IMAGE_TAG = /<(?:image-component|img)(?=[\s/>])((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const HTML_ATTR = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp)$/i;

function extractSrc(attributes: string): string {
  for (const match of attributes.matchAll(HTML_ATTR)) {
    if (match[1].toLowerCase() !== 'src') continue;
    const raw = match[2] ?? match[3] ?? match[4] ?? '';
    return decodeEntities(raw).trim();
  }
  return '';
}

/** Whether a work item attachment is a viewable image (PNG, JPEG, GIF or WebP). */
export function isImageAttachment(attachment: PlaneAttachment): boolean {
  const mime = attachment.attributes?.type?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (IMAGE_MIME_TYPES.has(mime)) return true;
  const name = attachment.attributes?.name?.trim() ?? '';
  return IMAGE_EXTENSION.test(name);
}

/**
 * Collects images across one work item (description, shown comments, image attachments) while
 * turning Plane rich text into plain text with `[image n]` markers in place. Used by `plane_item`
 * only; `richText` stays unchanged for todo notes and surveys.
 */
export function createImageCollector() {
  const images: PlaneImageSource[] = [];

  const add = (entry: Omit<PlaneImageSource, 'n'>): PlaneImageSource => {
    const item: PlaneImageSource = { n: images.length + 1, ...entry };
    images.push(item);
    return item;
  };

  return {
    images,
    add,
    addAttachment(attachment: PlaneAttachment): PlaneImageSource | undefined {
      const id = attachment.id?.trim();
      if (!id || !isImageAttachment(attachment)) return undefined;
      return add({ where: 'attachment', source: id, name: attachment.attributes?.name?.trim() || 'file' });
    },
    text(
      html: string | null | undefined,
      fallback: string | null | undefined,
      max: number,
      where: 'description' | 'comment',
      author?: string
    ): string {
      const trimmed = html?.trim();
      if (!trimmed) return cleanLines(fallback ?? '', max);
      const replaced = trimmed.replace(IMAGE_TAG, (_match, attributes: string) => {
        const source = extractSrc(attributes);
        if (!source) return '';
        const collected = add({ where, source, ...(author ? { author } : {}) });
        return `\n[image ${collected.n}]\n`;
      });
      return cleanLines(htmlToPlain(replaced), max);
    },
  };
}

/** Plain text of the description, as short as a todo's notes unless `max` says otherwise. */
export const descriptionText = (issue: PlaneIssue, max = NOTES_MAX): string =>
  richText(issue.description_html, issue.description_stripped, max);

/** Plane deadlines are calendar days: local midnight of that day. */
export function dueFromTargetDate(value: string | null | undefined): number | null {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime() : null;
}

const pad = (value: number): string => String(value).padStart(2, '0');

export function targetDateFromDue(due: number | null | undefined): string | null {
  if (due === null || due === undefined) return null;
  const date = new Date(due);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const isDoneGroup = (group: PlaneStateGroup): boolean => group === 'completed' || group === 'cancelled';

const bySequence = (a: PlaneState, b: PlaneState) => (a.sequence ?? 0) - (b.sequence ?? 0);

/** The state a ticked-off todo moves to: the project's first completed state. */
export const pickDoneState = (states: PlaneState[]): PlaneState | undefined =>
  states.filter((state) => state.group === 'completed').toSorted(bySequence)[0];

/** The state a reopened todo moves to: the default open state, else the first to-do, backlog or started one. */
export function pickReopenState(states: PlaneState[]): PlaneState | undefined {
  const fallback = states.find((state) => state.default && !isDoneGroup(state.group));
  if (fallback) return fallback;
  for (const group of ['unstarted', 'backlog', 'started'] as const) {
    const match = states.filter((state) => state.group === group).toSorted(bySequence)[0];
    if (match) return match;
  }
  return undefined;
}

export const issueUrl = (baseUrl: string, slug: string, projectId: string, issueId: string): string =>
  `${baseUrl}/${encodeURIComponent(slug)}/projects/${projectId}/issues/${issueId}`;

export type PlaneProjectData = {
  project: PlaneProject;
  states: PlaneState[];
  labels: PlaneLabel[];
  issues: PlaneIssue[];
};

/** Everything one sync read from one Plane connection. */
export type PlaneSnapshot = {
  connection_id: string;
  me: PlaneUser;
  base_url: string;
  workspace_slug: string;
  members: PlaneMember[];
  projects: PlaneProjectData[];
};

export type PlaneTodoFields = Required<Pick<ITodoItem, 'title' | 'status' | 'project'>> &
  Pick<ITodoItem, 'notes' | 'due_at' | 'completed_at' | 'requester'> & { plane_ref: TodoPlaneRef; created_at: number };

/** Whether a work item belongs on the user's todo list: assigned to them, live, and open or done lately. */
export function isUserItem(issue: PlaneIssue, states: PlaneState[], meId: string, now: number): boolean {
  if (issue.archived_at || issue.is_draft) return false;
  if (!issueAssignees(issue).includes(meId)) return false;
  const state = states.find((candidate) => candidate.id === issueStateId(issue));
  if (!isDoneGroup(state?.group ?? 'unstarted')) return true;
  const finishedAt = Date.parse(issue.completed_at ?? issue.updated_at ?? '') || now;
  return now - finishedAt <= RECENT_DONE_MS;
}

/**
 * Whether a work item's history ends with the user taken off its assignees. Plane 0.24 keeps a
 * removed assignee in the API's assignee list, so the list alone cannot tell a handed-over item.
 * Entries at the same time count in list order, the order Plane sends them in.
 */
export function unassignedInHistory(activities: PlaneActivity[], userId: string): boolean {
  const user = userId.toLowerCase();
  let latest: { at: number; removed: boolean } | undefined;
  for (const activity of activities) {
    if (activity.field !== 'assignees') continue;
    const added = activity.new_identifier?.toLowerCase() === user;
    const removed = !added && activity.old_identifier?.toLowerCase() === user;
    if (!added && !removed) continue;
    const at = Date.parse(activity.created_at ?? '') || 0;
    if (!latest || at >= latest.at) latest = { at, removed };
  }
  return latest?.removed ?? false;
}

/** Todo fields for one work item, or null when it is not the user's or is long done. */
export function planeTodoFields(
  issue: PlaneIssue,
  data: PlaneProjectData,
  context: { snapshot: PlaneSnapshot; members: Map<string, PlaneMember>; now: number }
): PlaneTodoFields | null {
  const { snapshot, members, now } = context;
  if (!isUserItem(issue, data.states, snapshot.me.id, now)) return null;
  const state = data.states.find((candidate) => candidate.id === issueStateId(issue));
  const group: PlaneStateGroup = state?.group ?? 'unstarted';
  const done = isDoneGroup(group);
  const finishedAt = Date.parse(issue.completed_at ?? issue.updated_at ?? '') || now;
  const labels = new Map(data.labels.map((label) => [label.id, label.name]));
  const priority = PRIORITIES.has(issue.priority ?? '') ? (issue.priority as PlanePriority) : 'none';
  const creator = issue.created_by && issue.created_by !== snapshot.me.id ? members.get(issue.created_by) : undefined;
  const identifier = data.project.identifier
    ? `${data.project.identifier}-${issue.sequence_id ?? ''}`.replace(/-$/, '')
    : '';
  return {
    title: issue.name.trim() || identifier || issue.id,
    notes: descriptionText(issue) || undefined,
    due_at: dueFromTargetDate(issue.target_date),
    status: done ? 'done' : 'pending',
    completed_at: done ? finishedAt : null,
    project: data.project.name.trim() || identifier,
    requester: memberName(creator),
    created_at: Date.parse(issue.created_at ?? '') || now,
    plane_ref: {
      connection_id: snapshot.connection_id,
      issue_id: issue.id,
      project_id: data.project.id,
      identifier,
      url: issueUrl(snapshot.base_url, snapshot.workspace_slug, data.project.id, issue.id),
      state_id: state?.id ?? issueStateId(issue) ?? '',
      state_name: state?.name ?? '',
      state_group: group,
      kind: issueKind(issue, labels),
      priority,
      ...(issue.updated_at ? { updated_at: issue.updated_at } : {}),
    },
  };
}

/** The user's work items in a snapshot, as todo fields. */
export function snapshotTodos(snapshot: PlaneSnapshot, now: number): PlaneTodoFields[] {
  const members = new Map(snapshot.members.map((member) => [member.member?.id ?? member.id, member]));
  return snapshot.projects.flatMap((data) =>
    data.issues
      .map((issue) => planeTodoFields(issue, data, { snapshot, members, now }))
      .filter((fields): fields is PlaneTodoFields => fields !== null)
  );
}

const SYNCED_KEYS = [
  'title',
  'notes',
  'due_at',
  'status',
  'completed_at',
  'project',
  'requester',
  'plane_ref',
] as const;

/**
 * Bring one connection's todos in line with what its Plane returned; todos of other connections and
 * not from Plane pass through. Steps and the local id stay; Plane wins on every synced field. With
 * `complete`, the connection's todos missing from `incoming` (reassigned, deleted or long done)
 * leave the list, except those of `keepProjects` (projects that could not be read this time); a
 * partial read must not pass it.
 */
export function mergePlaneTodos(
  todos: ITodoItem[],
  incoming: PlaneTodoFields[],
  options: {
    connectionId: string;
    now: number;
    newId: () => string;
    complete: boolean;
    keepProjects?: ReadonlySet<string>;
  }
): { todos: ITodoItem[]; added: number; updated: number; removed: number } {
  const byIssue = new Map(incoming.map((fields) => [fields.plane_ref.issue_id, fields]));
  const seen = new Set<string>();
  let updated = 0;
  let removed = 0;
  const next: ITodoItem[] = [];
  for (const item of todos) {
    const issueId = item.plane_ref?.connection_id === options.connectionId ? item.plane_ref.issue_id : undefined;
    if (!issueId) {
      next.push(item);
      continue;
    }
    const fields = byIssue.get(issueId);
    if (!fields || seen.has(issueId)) {
      const unread = options.keepProjects?.has(item.plane_ref?.project_id ?? '') ?? false;
      if (seen.has(issueId) || (options.complete && !unread)) removed += 1;
      else next.push(item);
      continue;
    }
    seen.add(issueId);
    const changed = SYNCED_KEYS.some(
      (key) => JSON.stringify(item[key] ?? null) !== JSON.stringify(fields[key] ?? null)
    );
    if (!changed) {
      next.push(item);
      continue;
    }
    updated += 1;
    const { created_at: _createdAt, ...synced } = fields;
    next.push({ ...item, ...synced, source: 'plane', blocked_reason: undefined, updated_at: options.now });
  }
  let added = 0;
  for (const fields of incoming) {
    if (seen.has(fields.plane_ref.issue_id)) continue;
    seen.add(fields.plane_ref.issue_id);
    added += 1;
    next.push({ id: options.newId(), ...fields, source: 'plane', email_ref: null, updated_at: options.now });
  }
  return { todos: next, added, updated, removed };
}
