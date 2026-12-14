/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomUUID } from 'node:crypto';
import type {
  PlaneConfigView,
  PlaneConnectionSyncResult,
  PlaneErrorCode,
  PlaneProjectSummary,
  PlaneSaveInput,
  PlaneSaveResult,
  PlaneStateGroup,
  PlaneStateOption,
  PlaneSyncResult,
  PlaneTestResult,
  TodoPlaneRef,
} from '@/common/types/todo/planeTypes';
import type { ITodoItem, TodoStoreData } from '@/common/types/todo/todoTypes';
import type { PlaneSurvey } from '@/common/types/todo/planeSurvey';
import { PlaneApiError, PlaneClient, type FetchLike } from './client';
import { PlaneConfigStore, newConnection, type StoredConnection, type TokenCipher } from './config';
import {
  COMMENT_MAX,
  COMMENTS_SHOWN,
  DESCRIPTION_MAX,
  resolvePlaneTarget,
  type PlaneItemDetails,
  type PlaneItemQuery,
  type PlaneItemTarget,
} from './details';
import { createPlaneImageStore } from './images';
import {
  createImageCollector,
  idOf,
  isDoneGroup,
  issueAssignees,
  issueKind,
  issueStateId,
  issueUrl,
  isUserItem,
  memberName,
  mergePlaneTodos,
  parsePlaneUrl,
  pickDoneState,
  pickReopenState,
  snapshotTodos,
  targetDateFromDue,
  unassignedInHistory,
  type PlaneLabel,
  type PlaneIssue,
  type PlaneMember,
  type PlaneProject,
  type PlaneProjectData,
  type PlaneState,
} from './mapping';
import { collectPlaneSurvey } from './survey';

export { PlaneApiError } from './client';
export type { TokenCipher } from './config';

export const PLANE_SYNC_INTERVAL_MS = 15 * 60 * 1000;
const FIRST_SYNC_DELAY_MS = 20 * 1000;
// Member, label and project names behind a work item's details change rarely.
const LOOKUP_TTL_MS = 10 * 60 * 1000;
// A sync reads a project's states and labels again after this long, or at once when one of the
// user's work items uses one it does not know. A project that refused the user is asked again
// after this long too.
const PROJECT_META_TTL_MS = 60 * 60 * 1000;
/**
 * The work item fields a sync lists. Every work item of a project has to be listed (Plane cannot
 * filter by assignee), but the descriptions, the bulk of a list, are read only for the user's own.
 */
const SYNC_FIELDS = [
  'id',
  'name',
  'state',
  'state_id',
  'assignees',
  'assignee_ids',
  'labels',
  'label_ids',
  'type',
  'type_id',
  'issue_type',
  'priority',
  'target_date',
  'sequence_id',
  'created_by',
  'created_at',
  'updated_at',
  'completed_at',
  'archived_at',
  'is_draft',
] as const;
const NAME_MAX = 40;
const STATE_ORDER: PlaneStateGroup[] = ['backlog', 'unstarted', 'started', 'completed', 'cancelled'];

/** The parts of the todo store the sync needs. */
type TodoStore = {
  list: () => ITodoItem[];
  withLock: <T>(mutate: (store: TodoStoreData) => T | Promise<T>) => Promise<T>;
  update: (input: {
    id: string;
    title?: string;
    due_at?: number | null;
    subtasks?: { id: string; text: string; done: boolean }[];
  }) => Promise<ITodoItem | null>;
};

export type PlaneServiceDeps = {
  configFile: string;
  cipher: TokenCipher;
  store: TodoStore;
  fetch: FetchLike;
  newId: () => string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  newConnectionId?: () => string;
  /** Written into the template survey, so its reader knows which Woody collected it. */
  appVersion?: string;
  /** After each successful sync of a connection: the projects the user is a member of. */
  onProjects?: (connection_id: string, projects: PlaneProjectSummary[]) => void;
  /** Folder where downloaded Plane work item images are stored. */
  imagesDir?: string;
  /** Called after each sync finishes (manual or scheduled), whether it succeeded or not. */
  onSynced?: () => void;
};

type PlaneTodo = ITodoItem & { plane_ref: TodoPlaneRef };

const codeOf = (error: unknown): PlaneErrorCode => (error instanceof PlaneApiError ? error.code : 'HTTP');

/** A part of a work item that some Plane deployments do not serve: undefined instead of an error. */
const optional = <T>(load: () => Promise<T>): Promise<T | undefined> => load().catch((): undefined => undefined);

const pad2 = (value: number): string => String(value).padStart(2, '0');

/** A Plane timestamp as local "YYYY-MM-DD HH:mm". */
const localTime = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
};

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Two-way Plane sync for the todo list, over one or more Plane connections (an intranet and an
 * internet deployment, say). Plane is the source of truth for the work items assigned to the user:
 * a sync pulls them in, and ticking, state, title, deadline and comment changes go to Plane first and
 * reach todo.json only once Plane accepted them. The periodic sync reads only active connections, one
 * after another; one that cannot be reached does not hold up the others. Syncs and changes run one at
 * a time, so a sync never overwrites a change that was being written.
 */
export function createPlaneService(deps: PlaneServiceDeps) {
  const config = new PlaneConfigStore(deps.configFile, deps.cipher);
  const now = deps.now ?? Date.now;
  const imageStore = deps.imagesDir ? createPlaneImageStore({ root: deps.imagesDir, now }) : null;
  const newConnectionId = deps.newConnectionId ?? (() => `plane_${randomUUID().slice(0, 8)}`);
  // Keyed by connection and project.
  const statesCache = new Map<string, PlaneState[]>();
  const metaCache = new Map<string, { at: number; states: PlaneState[]; labels: PlaneLabel[] }>();
  // Projects that refused the user, from a Plane that does not say who is a member: when to ask again.
  const refusedUntil = new Map<string, number>();
  const clients = new Map<string, { key: string; client: PlaneClient }>();
  let queue: Promise<unknown> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run: Promise<T> = queue.then(task, task);
    queue = run.catch((): undefined => undefined);
    return run;
  };

  /** A client for a saved connection; kept so it remembers whether Plane serves /issues/ or /work-items/. */
  const clientOf = (connection: StoredConnection | undefined): PlaneClient => {
    const token = config.token(connection);
    if (!connection?.base_url || !connection.workspace_slug || !token) throw new PlaneApiError('NOT_CONFIGURED');
    const key = `${connection.base_url}\n${connection.workspace_slug}\n${token}`;
    const cached = clients.get(connection.id);
    if (cached?.key === key) return cached.client;
    const client = new PlaneClient({
      base_url: connection.base_url,
      workspace_slug: connection.workspace_slug,
      token,
      fetch: deps.fetch,
      sleep: deps.sleep,
    });
    clients.set(connection.id, { key, client });
    return client;
  };

  const lookups = new Map<string, { at: number; value: unknown }>();
  const remembered = async <T>(key: string, load: () => Promise<T>): Promise<T> => {
    const hit = lookups.get(key);
    if (hit && now() - hit.at < LOOKUP_TTL_MS) return hit.value as T;
    const value = await load();
    lookups.set(key, { at: now(), value });
    return value;
  };

  const forget = (id: string): void => {
    clients.delete(id);
    for (const key of statesCache.keys()) if (key.startsWith(`${id}\n`)) statesCache.delete(key);
    for (const key of metaCache.keys()) if (key.startsWith(`${id}\n`)) metaCache.delete(key);
    for (const key of refusedUntil.keys()) if (key.startsWith(`${id}\n`)) refusedUntil.delete(key);
    for (const key of lookups.keys()) if (key.startsWith(`${id}\n`)) lookups.delete(key);
  };

  const planeTodo = (id: string): PlaneTodo => {
    const item = deps.store.list().find((todo) => todo.id === id);
    if (!item?.plane_ref) throw new PlaneApiError('NOT_FOUND');
    return item as PlaneTodo;
  };

  const statesFor = async (ref: TodoPlaneRef, refresh = false): Promise<PlaneState[]> => {
    const key = `${ref.connection_id}\n${ref.project_id}`;
    const cached = statesCache.get(key);
    if (cached?.length && !refresh) return cached;
    const states = await clientOf(config.connection(ref.connection_id)).states(ref.project_id);
    statesCache.set(key, states);
    return states;
  };

  /** A project's states and labels, read again once they are old or `refresh` says so. */
  const projectMeta = async (client: PlaneClient, connectionId: string, projectId: string, refresh: boolean) => {
    const key = `${connectionId}\n${projectId}`;
    const hit = metaCache.get(key);
    if (hit && !refresh && now() - hit.at < PROJECT_META_TTL_MS) return hit;
    const states = await client.states(projectId);
    const labels = await client.labels(projectId).catch((): PlaneLabel[] => hit?.labels ?? []);
    const meta = { at: now(), states, labels };
    metaCache.set(key, meta);
    statesCache.set(key, states);
    return meta;
  };

  /** The user's work items name only states and labels the cached project data knows. */
  const knownTo = (meta: { states: PlaneState[]; labels: PlaneLabel[] }, issues: PlaneIssue[]): boolean => {
    const states = new Set(meta.states.map((state) => state.id));
    const labels = new Set(meta.labels.map((label) => label.id));
    return issues.every(
      (issue) =>
        states.has(issueStateId(issue) ?? '') &&
        (issue.labels ?? issue.label_ids ?? []).every((label) => labels.has(idOf(label) ?? ''))
    );
  };

  const syncConnection = async (connection: StoredConnection): Promise<PlaneConnectionSyncResult> => {
    const base = { id: connection.id, name: connection.name };
    try {
      const client = clientOf(connection);
      const me = await client.me();
      // Requester names only; a deployment that hides the member list still syncs.
      const members = await client.members().catch((): PlaneMember[] => []);
      // The list also holds public projects the user never joined; Plane refuses their contents.
      const projects = (await client.projects()).filter(
        (project) => !project.archived_at && project.is_member !== false
      );
      const data: PlaneProjectData[] = [];
      const unread = new Set<string>();
      const stored = new Map(
        deps.store
          .list()
          .flatMap((todo) =>
            todo.plane_ref?.connection_id === connection.id ? [[todo.plane_ref.issue_id, todo] as const] : []
          )
      );
      const wasUnassigned = connection.unassigned ?? {};
      const unassigned: Record<string, string> = {};
      // Work items whose history showed the user still assigned: issue id → the updated_at it holds for.
      const checked = new Map<string, string>();
      // This Plane did not serve a work item history this time: the sync stops asking and trusts
      // the assignee list, remembering nothing, so the next sync asks once more.
      let noHistory = false;
      /**
       * Whether a work item the API lists the user on is still theirs by its history, read once per
       * change of the work item.
       */
      const stillAssigned = async (projectId: string, issue: PlaneIssue): Promise<boolean> => {
        const version = issue.updated_at ?? '';
        if (wasUnassigned[issue.id] === version) {
          unassigned[issue.id] = version;
          return false;
        }
        if (stored.get(issue.id)?.plane_ref?.assignee_checked_at === version) {
          checked.set(issue.id, version);
          return true;
        }
        if (noHistory) return true;
        const activities = await client.activities(projectId, issue.id).catch((error: unknown): undefined => {
          if (!(error instanceof PlaneApiError) || !['NOT_FOUND', 'FORBIDDEN', 'HTTP'].includes(error.code)) {
            throw error;
          }
          noHistory = true;
          return undefined;
        });
        if (!activities) return true;
        if (unassignedInHistory(activities, me.id)) {
          unassigned[issue.id] = version;
          return false;
        }
        checked.set(issue.id, version);
        return true;
      };
      for (const project of projects) {
        const key = `${connection.id}\n${project.id}`;
        if ((refusedUntil.get(key) ?? 0) > now()) {
          unread.add(project.id);
          continue;
        }
        try {
          let meta = await projectMeta(client, connection.id, project.id, false);
          const issues = await client.issues(project.id, SYNC_FIELDS);
          const assigned = issues.filter((issue) => isUserItem(issue, [], me.id, now()));
          if (!knownTo(meta, assigned)) meta = await projectMeta(client, connection.id, project.id, true);
          const mine = assigned.filter((candidate) => isUserItem(candidate, meta.states, me.id, now()));
          // Handed to someone else, though Plane 0.24 still lists the user: those todos leave the list.
          const handedOver = new Set<string>();
          for (const issue of mine) {
            const state = meta.states.find((candidate) => candidate.id === issueStateId(issue));
            // A done one is checked only when it was handed over before, so it does not come back as done.
            if (isDoneGroup(state?.group ?? 'unstarted') && wasUnassigned[issue.id] === undefined) continue;
            if (!(await stillAssigned(project.id, issue))) handedOver.add(issue.id);
          }
          for (const issue of mine.filter((candidate) => !handedOver.has(candidate.id))) {
            // The deployment sent descriptions anyway.
            if (issue.description_html !== undefined || issue.description_stripped !== undefined) continue;
            const todo = stored.get(issue.id);
            const kept = todo?.notes ?? '';
            if (todo?.plane_ref?.updated_at && todo.plane_ref.updated_at === issue.updated_at) {
              issue.description_stripped = kept;
              continue;
            }
            const full = await client.issue(project.id, issue.id).catch((error: unknown): undefined => {
              if (error instanceof PlaneApiError && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN')) {
                return undefined;
              }
              throw error;
            });
            issue.description_html = full?.description_html;
            issue.description_stripped = full ? full.description_stripped : kept;
          }
          data.push({
            project,
            states: meta.states,
            labels: meta.labels,
            issues: issues.filter((issue) => !handedOver.has(issue.id)),
          });
        } catch (error) {
          // Refused although the token works (a Plane that does not say who is a member): skip
          // the project and keep its todos as they are.
          if (!(error instanceof PlaneApiError) || error.code !== 'FORBIDDEN') throw error;
          unread.add(project.id);
          refusedUntil.set(key, now() + PROJECT_META_TTL_MS);
        }
      }
      const at = now();
      const incoming = snapshotTodos(
        {
          connection_id: connection.id,
          me,
          base_url: connection.base_url,
          workspace_slug: connection.workspace_slug,
          members,
          projects: data,
        },
        at
      );
      for (const fields of incoming) {
        const version = checked.get(fields.plane_ref.issue_id);
        if (version !== undefined) fields.plane_ref.assignee_checked_at = version;
      }
      const merged = await deps.store.withLock((store) => {
        const result = mergePlaneTodos(store.todos, incoming, {
          connectionId: connection.id,
          now: at,
          newId: deps.newId,
          complete: true,
          keepProjects: unread,
        });
        store.todos = result.todos;
        return result;
      });
      const open = incoming.filter((fields) => fields.status !== 'done').length;
      // What a workbench can be bound to; refused projects stay listed, the user is a member.
      const listed: PlaneProjectSummary[] = projects.map((project) => ({
        id: project.id,
        name: project.name.trim() || project.identifier || project.id,
        identifier: project.identifier ?? '',
      }));
      config.patch(connection.id, {
        user: me,
        last_sync_at: at,
        last_sync_error: null,
        last_sync_count: open,
        projects: listed,
        unassigned,
      });
      try {
        deps.onProjects?.(connection.id, listed);
      } catch (error) {
        // The todos are synced; a workbench file that cannot be written must not fail the sync.
        console.warn('[Plane] updating the bound project names failed:', error);
      }
      return { ...base, ok: true, count: incoming.length, added: merged.added, removed: merged.removed };
    } catch (error) {
      config.patch(connection.id, { last_sync_at: now(), last_sync_error: codeOf(error) });
      return { ...base, ok: false, count: 0, added: 0, removed: 0, error: codeOf(error) };
    }
  };

  const syncable = (connection: StoredConnection): boolean => connection.active && config.token(connection) !== null;

  /** The switched-on connections that may hold the work item: its own, or those matching a link's address. */
  const connectionsFor = (target: PlaneItemTarget): StoredConnection[] => {
    if (target.kind === 'ref') {
      const own = config.connection(target.ref.connection_id);
      return own && syncable(own) ? [own] : [];
    }
    const slug = target.workspace_slug?.toLowerCase();
    return config
      .connections()
      .filter(
        (connection) =>
          syncable(connection) &&
          (!target.origin || connection.base_url === target.origin) &&
          (!slug || connection.workspace_slug.toLowerCase() === slug)
      );
  };

  /** One work item with its comments, links and attachments; a part Plane does not serve is left out. */
  const readItem = async (
    connection: StoredConnection,
    target: PlaneItemTarget,
    downloadImages: boolean
  ): Promise<PlaneItemDetails> => {
    const client = clientOf(connection);
    const issue =
      target.kind === 'identifier'
        ? await client.issueByIdentifier(target.identifier)
        : target.kind === 'ref'
          ? await client.issue(target.ref.project_id, target.ref.issue_id)
          : await client.issue(target.project_id, target.issue_id);
    const projectId =
      target.kind === 'ref'
        ? target.ref.project_id
        : target.kind === 'ids'
          ? target.project_id
          : issue.project_id || idOf(issue.project);
    if (!projectId) throw new PlaneApiError('NOT_FOUND');
    // One request after another: Plane allows an API key about one a second.
    const projects = await optional(() =>
      remembered<PlaneProject[]>(`${connection.id}\nprojects`, () => client.projects())
    );
    const members = await optional(() =>
      remembered<PlaneMember[]>(`${connection.id}\nmembers`, () => client.members())
    );
    const labels = await optional(() =>
      remembered<PlaneLabel[]>(`${connection.id}\n${projectId}\nlabels`, () => client.labels(projectId))
    );
    const states =
      statesCache.get(`${connection.id}\n${projectId}`) ?? (await optional(() => client.states(projectId)));
    const comments = await optional(() => client.comments(projectId, issue.id));
    const links = await optional(() => client.links(projectId, issue.id));
    const attachments = await optional(() => client.attachments(projectId, issue.id));
    // Plane 0.24 keeps people taken off the work item in its assignee list; the history tells them apart.
    const listedAssignees = issueAssignees(issue);
    const history = listedAssignees.length ? await optional(() => client.activities(projectId, issue.id)) : undefined;
    const assignees = history ? listedAssignees.filter((id) => !unassignedInHistory(history, id)) : listedAssignees;

    const names = new Map<string, string>();
    for (const member of members ?? []) {
      const user = member.member ?? member;
      const name = memberName(member);
      if (user.id && name) names.set(user.id, name);
    }
    const nameOf = (id: string | null | undefined): string | null => (id ? (names.get(id) ?? id) : null);
    const labelNames = new Map((labels ?? []).map((label) => [label.id, label.name]));
    const project = projects?.find((entry) => entry.id === projectId);
    const state = states?.find((entry) => entry.id === issueStateId(issue));
    const ref = target.kind === 'ref' ? target.ref : undefined;
    const identifier =
      ref?.identifier ??
      (project?.identifier && issue.sequence_id ? `${project.identifier}-${issue.sequence_id}` : undefined) ??
      (target.kind === 'identifier' ? target.identifier : issue.id);
    const parentId = idOf(issue.parent);
    const ordered = (comments ?? []).toSorted((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''));
    const todoId =
      target.kind === 'ref'
        ? target.todo_id
        : deps.store.list().find((todo) => todo.plane_ref?.issue_id === issue.id)?.id;
    const collector = createImageCollector();
    const description = collector.text(
      issue.description_html,
      issue.description_stripped,
      DESCRIPTION_MAX,
      'description'
    );
    const shownComments = ordered.slice(-COMMENTS_SHOWN).map((comment) => {
      const author =
        memberName(comment.actor_detail ?? undefined) ?? nameOf(comment.actor ?? comment.created_by) ?? 'someone';
      return {
        author,
        at: localTime(comment.created_at),
        text:
          collector.text(comment.comment_html, comment.comment_stripped, COMMENT_MAX, 'comment', author) || '(empty)',
      };
    });
    for (const file of attachments ?? []) collector.addAttachment(file);
    const downloaded = Boolean(downloadImages);
    const images =
      downloaded && collector.images.length > 0
        ? imageStore
          ? await imageStore.fetchImages(client, connection, issue.id, collector.images)
          : collector.images.map((image) => ({ ...image, error: 'image download is not set up' }))
        : collector.images;
    return {
      connection: connection.name,
      identifier,
      url: issueUrl(connection.base_url, connection.workspace_slug, projectId, issue.id),
      title: issue.name,
      kind: labels || !ref ? issueKind(issue, labelNames) : ref.kind,
      state: state?.name ?? ref?.state_name ?? null,
      state_group: state?.group ?? ref?.state_group ?? null,
      priority: issue.priority || ref?.priority || 'none',
      project: project?.name ?? null,
      assignees: assignees.map((id) => nameOf(id) ?? id),
      labels: (issue.labels ?? issue.label_ids ?? [])
        .map((value) =>
          typeof value === 'object' && value?.name ? value.name : (labelNames.get(idOf(value) ?? '') ?? '')
        )
        .filter(Boolean),
      start_date: issue.start_date ?? null,
      target_date: issue.target_date ?? null,
      created_by: nameOf(issue.created_by),
      created_at: localTime(issue.created_at),
      updated_at: localTime(issue.updated_at),
      completed_at: localTime(issue.completed_at),
      parent: parentId ? issueUrl(connection.base_url, connection.workspace_slug, projectId, parentId) : null,
      description,
      comments: shownComments,
      older_comments: Math.max(0, ordered.length - COMMENTS_SHOWN),
      links: (links ?? [])
        .filter((link) => link.url)
        .map((link) => ({ title: link.title?.trim() || String(link.url), url: String(link.url) })),
      attachments: (attachments ?? []).map((file) =>
        Object.assign(
          { name: file.attributes?.name || `file` },
          file.attributes?.size ? { size: file.attributes.size } : {}
        )
      ),
      images,
      downloaded,
      unread: [
        ...(comments ? [] : (['comments'] as const)),
        ...(links ? [] : (['links'] as const)),
        ...(attachments ? [] : (['attachments'] as const)),
      ],
      ...(todoId ? { todo_id: todoId } : {}),
    };
  };

  /** Every active connection, or the one named (when it is active). */
  const syncNow = async (id?: string): Promise<PlaneSyncResult> => {
    const results: PlaneConnectionSyncResult[] = [];
    try {
      for (const connection of config.connections()) {
        if (id !== undefined && connection.id !== id) continue;
        if (!syncable(connection)) continue;
        results.push(await syncConnection(connection));
      }
      return { results };
    } finally {
      try {
        deps.onSynced?.();
      } catch (error) {
        console.warn('[Plane] onSynced callback failed:', error);
      }
    }
  };

  const stop = (): void => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  /** Sync after `delay`, then every interval, while some connection is active and has a token. */
  const schedule = (delay: number): void => {
    stop();
    if (!config.connections().some(syncable)) return;
    const tick = (): void => {
      void serial(() => syncNow()).finally(() => {
        timer = setTimeout(tick, PLANE_SYNC_INTERVAL_MS);
        timer.unref?.();
      });
    };
    timer = setTimeout(tick, delay);
    timer.unref?.();
  };

  /** Move a work item to a state in its Plane, then mirror it on the todo. */
  const applyState = async (id: string, pick: (states: PlaneState[]) => PlaneState | undefined) => {
    const ref = planeTodo(id).plane_ref;
    // The project's states may have changed since the last sync.
    const state = pick(await statesFor(ref)) ?? pick(await statesFor(ref, true));
    if (!state) throw new PlaneApiError('NOT_FOUND');
    await clientOf(config.connection(ref.connection_id)).updateIssue(ref.project_id, ref.issue_id, {
      state: state.id,
    });
    return deps.store.withLock((store) => {
      const current = store.todos.find((todo) => todo.id === id);
      if (!current?.plane_ref) return null;
      const done = isDoneGroup(state.group);
      // A done todo moved to another done state keeps its completion time.
      current.completed_at = done ? (current.status === 'done' && current.completed_at) || now() : null;
      current.status = done ? 'done' : 'pending';
      current.blocked_reason = undefined;
      current.plane_ref = {
        ...current.plane_ref,
        state_id: state.id,
        state_name: state.name,
        state_group: state.group,
      };
      current.updated_at = now();
      return { ...current };
    });
  };

  return {
    view: (): PlaneConfigView => config.view(),

    /**
     * Create or change a connection. It returns before syncing: the settings page syncs the saved
     * connection itself so it can show the progress; the timer keeps its interval.
     */
    save: (input: PlaneSaveInput): Promise<PlaneSaveResult> =>
      serial(async () => {
        const parsed = parsePlaneUrl(input.url);
        if (!parsed) throw new PlaneApiError('INVALID_URL');
        const current = input.id ? config.connection(input.id) : undefined;
        if (input.id && !current) throw new PlaneApiError('NOT_FOUND');
        const token = input.token?.trim();
        if (!current && !token) throw new PlaneApiError('NO_TOKEN');
        const base = current ?? newConnection(newConnectionId());
        const sameAccount =
          parsed.base_url === base.base_url && parsed.workspace_slug === base.workspace_slug && !token;
        const next: StoredConnection = {
          ...base,
          ...parsed,
          name: input.name.trim().slice(0, NAME_MAX) || parsed.workspace_slug,
          url: input.url.trim(),
          active: input.active,
          ...(token ? { token: config.encryptToken(token) } : {}),
          ...(sameAccount
            ? {}
            : { user: null, last_sync_at: null, last_sync_error: null, last_sync_count: null, unassigned: {} }),
        };
        config.put(next);
        forget(next.id);
        schedule(PLANE_SYNC_INTERVAL_MS);
        return { config: config.view(), id: next.id };
      }),

    async test(input: { id?: string; url: string; token?: string }): Promise<PlaneTestResult> {
      const parsed = parsePlaneUrl(input.url);
      if (!parsed) return { ok: false, error: 'INVALID_URL' };
      const token = input.token?.trim() || (input.id ? config.token(config.connection(input.id)) : null);
      if (!token) return { ok: false, error: 'NO_TOKEN' };
      const probe = new PlaneClient({ ...parsed, token, fetch: deps.fetch, sleep: deps.sleep });
      try {
        const user = await probe.me();
        const projects = await probe.projects();
        return { ok: true, user, workspace_slug: parsed.workspace_slug, projects: projects.length };
      } catch (error) {
        return { ok: false, error: codeOf(error) };
      }
    },

    /** Delete a connection, its token and the todos synced from it. */
    remove: (id: string): Promise<PlaneConfigView> =>
      serial(async () => {
        config.remove(id);
        forget(id);
        await deps.store.withLock((store) => {
          store.todos = store.todos.filter((todo) => todo.plane_ref?.connection_id !== id);
        });
        schedule(PLANE_SYNC_INTERVAL_MS);
        return config.view();
      }),

    sync: (id?: string): Promise<PlaneSyncResult> => serial(() => syncNow(id)),

    async states(id: string): Promise<PlaneStateOption[]> {
      const states = await statesFor(planeTodo(id).plane_ref);
      return states
        .toSorted(
          (a, b) => STATE_ORDER.indexOf(a.group) - STATE_ORDER.indexOf(b.group) || (a.sequence ?? 0) - (b.sequence ?? 0)
        )
        .map((state) => {
          const option: PlaneStateOption = { id: state.id, name: state.name, group: state.group };
          if (state.color) option.color = state.color;
          return option;
        });
    },

    setDone: (id: string, done: boolean) => serial(() => applyState(id, done ? pickDoneState : pickReopenState)),

    setState: (id: string, stateId: string) =>
      serial(() => applyState(id, (states) => states.find((state) => state.id === stateId))),

    /** Title and deadline go to Plane; steps stay local. Other fields belong to Plane and are ignored. */
    update: (
      id: string,
      input: { title?: string; due_at?: number | null; subtasks?: { id: string; text: string; done: boolean }[] }
    ) =>
      serial(async () => {
        const item = planeTodo(id);
        const ref = item.plane_ref;
        const patch: { name?: string; target_date?: string | null } = {};
        const title = input.title?.trim();
        if (title && title !== item.title) patch.name = title;
        const target = input.due_at === undefined ? undefined : targetDateFromDue(input.due_at);
        if (target !== undefined && target !== targetDateFromDue(item.due_at)) patch.target_date = target;
        if (Object.keys(patch).length > 0) {
          await clientOf(config.connection(ref.connection_id)).updateIssue(ref.project_id, ref.issue_id, patch);
        }
        return deps.store.update({
          id,
          ...(patch.name ? { title: patch.name } : {}),
          ...('target_date' in patch ? { due_at: input.due_at ?? null } : {}),
          ...(input.subtasks !== undefined ? { subtasks: input.subtasks } : {}),
        });
      }),

    comment: (id: string, text: string) =>
      serial(async () => {
        const ref = planeTodo(id).plane_ref;
        const body = text.trim();
        if (!body) return false;
        const html = `<p>${escapeHtml(body).replace(/\n/g, '<br>')}</p>`;
        await clientOf(config.connection(ref.connection_id)).addComment(ref.project_id, ref.issue_id, html);
        return true;
      }),

    /**
     * Read one work item for an agent, live from Plane: a todo synced from it, its readable id
     * (METER-12) or its page link. Only switched-on connections are asked. When every connection
     * fails, the first error that is not "not found" is the one reported (an unreachable intranet
     * Plane says more than a "not found" from the other one).
     */
    async itemDetails(query: PlaneItemQuery): Promise<PlaneItemDetails> {
      const target = resolvePlaneTarget(query, deps.store.list());
      if (!target) throw new PlaneApiError('NOT_FOUND');
      const connections = connectionsFor(target);
      if (connections.length === 0) throw new PlaneApiError('NOT_CONFIGURED');
      const errors: unknown[] = [];
      for (const connection of connections) {
        try {
          return await readItem(connection, target, Boolean(query.images));
        } catch (error) {
          errors.push(error);
        }
      }
      throw errors.find((error) => codeOf(error) !== 'NOT_FOUND') ?? errors[0];
    },

    /** Delete downloaded images of done todos and stale detached work items. */
    async pruneImages(): Promise<void> {
      if (!imageStore) return;
      await imageStore.prune(deps.store.list());
    },

    /**
     * Read how one connection's Plane is set up, for building its close templates: states, types,
     * labels, field names and the structure of descriptions. Reading only; it works on switched-off
     * connections too, and does not wait for a running sync.
     */
    survey(id: string, samples: string[]): Promise<PlaneSurvey> {
      const connection = config.connection(id);
      if (!connection) return Promise.reject(new PlaneApiError('NOT_FOUND'));
      return collectPlaneSurvey({
        client: clientOf(connection),
        connection: connection.name,
        samples,
        now: now(),
        appVersion: deps.appVersion ?? '',
      });
    },

    /** Begin the periodic sync, a little after startup. */
    start: (): void => schedule(FIRST_SYNC_DELAY_MS),
    stop,
  };
}

export type PlaneService = ReturnType<typeof createPlaneService>;
