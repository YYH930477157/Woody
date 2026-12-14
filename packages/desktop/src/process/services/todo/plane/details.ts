/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The details of one Plane work item for an agent: which item a request means (a todo, a readable
 * id such as METER-12, or a link to its page), and the text the agent reads back. Reading only:
 * nothing here changes Plane.
 */

import type { PlaneErrorCode, PlaneIssueKind, PlaneStateGroup, TodoPlaneRef } from '@/common/types/todo/planeTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import type { PlaneImageSource } from './mapping';

/** What the agent asks for: one of these is enough. */
export type PlaneItemQuery = { todo_id?: string; identifier?: string; url?: string; images?: boolean };

/** One image of a work item, optionally downloaded to a local file or annotated with a failure reason. */
export type PlaneItemImage = PlaneImageSource & { file?: string; error?: string };

/** A work item to read: known from a todo, or to be looked up by its ids or its readable id. */
export type PlaneItemTarget =
  | { kind: 'ref'; ref: TodoPlaneRef; todo_id: string }
  | { kind: 'ids'; project_id: string; issue_id: string; origin?: string; workspace_slug?: string }
  | { kind: 'identifier'; identifier: string; origin?: string; workspace_slug?: string };

export type PlaneItemDetails = {
  connection: string;
  identifier: string;
  url: string;
  title: string;
  kind: PlaneIssueKind;
  state: string | null;
  state_group: PlaneStateGroup | null;
  priority: string;
  project: string | null;
  assignees: string[];
  labels: string[];
  start_date: string | null;
  target_date: string | null;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
  completed_at: string | null;
  parent: string | null;
  description: string;
  comments: { author: string; at: string | null; text: string }[];
  /** Comments left out because the item has more than are shown. */
  older_comments: number;
  links: { title: string; url: string }[];
  attachments: { name: string; size?: number }[];
  images: PlaneItemImage[];
  /** True when the request asked to download the work item's images. */
  downloaded: boolean;
  /** Parts Plane did not return, so the agent knows they may exist. */
  unread: ('comments' | 'links' | 'attachments')[];
  /** The todo for this work item, when it is on the user's list. */
  todo_id?: string;
};

export const DESCRIPTION_MAX = 20_000;
export const COMMENT_MAX = 4_000;
export const COMMENTS_SHOWN = 50;

const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,24}-\d{1,9}$/;
// Plane ids are UUIDs; anything plain is accepted, nothing that could change the API path.
const PLAIN_ID = /^[A-Za-z0-9_-]{1,64}$/;

const sameIdentifier = (left: string, right: string): boolean => left.toUpperCase() === right.toUpperCase();

/** The readable id in a request, e.g. "meter-12" → "METER-12"; null when it is not one. */
export function normalizeIdentifier(value: string | undefined): string | null {
  const text = value?.trim() ?? '';
  return IDENTIFIER.test(text) ? text.toUpperCase() : null;
}

/** The work item a Plane page link points at: its ids (…/projects/P/issues/I) or its readable id (…/browse/METER-12). */
export function parseItemUrl(
  value: string
):
  | Omit<Extract<PlaneItemTarget, { kind: 'ids' }>, 'kind'>
  | Omit<Extract<PlaneItemTarget, { kind: 'identifier' }>, 'kind'>
  | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const where = { origin: url.origin, ...(segments[0] ? { workspace_slug: segments[0] } : {}) };
  const projects = segments.indexOf('projects');
  if (projects >= 0) {
    const [projectId, collection, issueId] = segments.slice(projects + 1, projects + 4);
    if (
      projectId &&
      issueId &&
      (collection === 'issues' || collection === 'work-items') &&
      PLAIN_ID.test(projectId) &&
      PLAIN_ID.test(issueId)
    )
      return { project_id: projectId, issue_id: issueId, ...where };
  }
  const identifier = segments.map(normalizeIdentifier).find(Boolean);
  return identifier ? { identifier, ...where } : null;
}

type PlaneTodo = ITodoItem & { plane_ref: TodoPlaneRef };

const fromTodo = (todo: PlaneTodo | undefined): PlaneItemTarget | null =>
  todo ? { kind: 'ref', ref: todo.plane_ref, todo_id: todo.id } : null;

/** Which work item a request means, preferring a todo already on the list (it knows its connection). */
export function resolvePlaneTarget(query: PlaneItemQuery, todos: ITodoItem[]): PlaneItemTarget | null {
  const synced = todos.filter((todo): todo is PlaneTodo => Boolean(todo.plane_ref));
  const todoId = query.todo_id?.trim();
  if (todoId) return fromTodo(synced.find((todo) => todo.id === todoId));
  const identifier = normalizeIdentifier(query.identifier);
  if (identifier) {
    return (
      fromTodo(synced.find((todo) => sameIdentifier(todo.plane_ref.identifier, identifier))) ?? {
        kind: 'identifier',
        identifier,
      }
    );
  }
  const parsed = query.url ? parseItemUrl(query.url) : null;
  if (!parsed) return null;
  if ('issue_id' in parsed) {
    return (
      fromTodo(
        synced.find(
          (todo) => todo.plane_ref.issue_id === parsed.issue_id && todo.plane_ref.project_id === parsed.project_id
        )
      ) ?? { kind: 'ids', ...parsed }
    );
  }
  return (
    fromTodo(synced.find((todo) => sameIdentifier(todo.plane_ref.identifier, parsed.identifier))) ?? {
      kind: 'identifier',
      ...parsed,
    }
  );
}

const ERRORS: Partial<Record<PlaneErrorCode, string>> = {
  NOT_CONFIGURED:
    'No switched-on Plane connection can read this work item. The user connects Plane and switches it on under Settings → Plane配置.',
  NOT_FOUND: 'Plane has no such work item, or the user cannot see it.',
  AUTH: 'Plane refused the saved API token. Ask the user to check it under Settings → Plane配置.',
  FORBIDDEN: 'Plane refused this request: the user is not a member of that project, or may not do this there.',
  RATE_LIMIT: 'Plane is limiting requests right now. Try again in a minute.',
  NETWORK: 'Plane could not be reached (network or proxy).',
};

/** What the agent reads when a work item cannot be read. */
export const planeErrorText = (code: PlaneErrorCode): string =>
  ERRORS[code] ?? `Plane answered with an error (${code}).`;

const imageLocation = (image: PlaneItemImage): string => {
  if (image.where === 'description') return 'in the description';
  if (image.where === 'comment') return image.author ? `in a comment by ${image.author}` : 'in a comment';
  return image.name ? `attachment ${image.name}` : 'attachment';
};

const describeImagesSection = (item: PlaneItemDetails): string => {
  const count = item.images.length;
  if (!item.downloaded) {
    return [
      `Images (${count}), marked [image n] above. They are not downloaded: call plane_item again with images: true to save them as local files you can view.`,
      ...item.images.map((image) => `- [image ${image.n}] ${imageLocation(image)}`),
    ].join('\n');
  }
  return [
    `Images (${count}), saved as local files for viewing. Woody deletes them when the todo is done, or 3 days after last use when the work item is not on the todo list.`,
    ...item.images.map((image) => {
      const where = imageLocation(image);
      if (image.file) return `- [image ${image.n}] ${where}: ${image.file}`;
      const reason = image.error || 'download failed';
      const detail = reason.startsWith('not downloaded') ? reason : `not downloaded (${reason})`;
      return `- [image ${image.n}] ${where}: ${detail}. Open the work item page in a browser to see it: ${item.url}`;
    }),
  ].join('\n');
};

/** What the agent reads back: the whole work item as plain text. */
export function describePlaneItem(item: PlaneItemDetails): string {
  const facts = [
    `${item.identifier} · ${item.kind === 'defect' ? 'defect' : 'task'} · ${item.title}`,
    `Plane: ${item.connection}${item.project ? ` · project ${item.project}` : ''}`,
    `State: ${item.state ?? 'unknown'}${item.state_group ? ` (${item.state_group})` : ''} · priority ${item.priority}`,
    item.assignees.length > 0 ? `Assignees: ${item.assignees.join(', ')}` : '',
    item.labels.length > 0 ? `Labels: ${item.labels.join(', ')}` : '',
    item.start_date || item.target_date
      ? `Dates: ${item.start_date ? `start ${item.start_date}` : ''}${item.start_date && item.target_date ? ', ' : ''}${item.target_date ? `due ${item.target_date}` : ''}`
      : '',
    item.created_by || item.created_at
      ? `Created: ${[item.created_by, item.created_at].filter(Boolean).join(', ')}`
      : '',
    item.updated_at ? `Updated: ${item.updated_at}` : '',
    item.completed_at ? `Completed: ${item.completed_at}` : '',
    item.parent ? `Parent work item (read it with plane_item and this url): ${item.parent}` : '',
    `Page: ${item.url}`,
    item.todo_id ? `Todo id: ${item.todo_id}` : 'Not on the user’s todo list.',
  ].filter(Boolean);
  const sections = [facts.join('\n'), `Description:\n${item.description || '(empty)'}`];
  const shown = item.comments.map(
    (comment) => `- ${comment.author}${comment.at ? ` · ${comment.at}` : ''}:\n${comment.text}`
  );
  if (item.older_comments > 0) shown.unshift(`(${item.older_comments} older comments not shown)`);
  sections.push(
    `Comments (${item.comments.length + item.older_comments}, oldest first):\n${shown.join('\n') || '(none)'}`
  );
  if (item.links.length > 0)
    sections.push(`Links:\n${item.links.map((link) => `- ${link.title} — ${link.url}`).join('\n')}`);
  if (item.attachments.length > 0)
    sections.push(
      `Attachments (open them on the Plane page):\n${item.attachments
        .map((file) => `- ${file.name}${file.size ? ` (${Math.max(1, Math.round(file.size / 1024))} KB)` : ''}`)
        .join('\n')}`
    );
  if (item.images.length > 0) sections.push(describeImagesSection(item));
  if (item.unread.length > 0) sections.push(`Not read from this Plane: ${item.unread.join(', ')}.`);
  return sections.join('\n\n');
}
