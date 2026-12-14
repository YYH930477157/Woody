/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Plane (open-source project management) sync contract. The user may connect several Plane
 * deployments (an intranet one and an internet one, say), each with its own address, API token and
 * activation switch; the periodic sync only reads the active ones. The main process pulls the work
 * items assigned to the user into todo.json and writes state, title, deadline and comments back.
 * Tokens stay in the main process: the renderer only learns whether one is saved.
 */

export type PlaneStateGroup = 'backlog' | 'unstarted' | 'started' | 'completed' | 'cancelled';
/** Work items are task tickets or defect tickets; a defect is told apart by its type or labels. */
export type PlaneIssueKind = 'task' | 'defect';
export type PlanePriority = 'urgent' | 'high' | 'medium' | 'low' | 'none';

/** What a todo synced from Plane remembers about its work item. */
export interface TodoPlaneRef {
  /** The Plane connection the work item came from. */
  connection_id: string;
  issue_id: string;
  project_id: string;
  /** Project identifier plus sequence number, e.g. "METER-12". */
  identifier: string;
  /** The work item's page in Plane. */
  url: string;
  state_id: string;
  state_name: string;
  state_group: PlaneStateGroup;
  kind: PlaneIssueKind;
  priority: PlanePriority;
  /** When the work item last changed in Plane; an unchanged one keeps its notes without reading the description again. */
  updated_at?: string;
  /** The updated_at at which the work item's history last showed the user still assigned; checked again once it changes. */
  assignee_checked_at?: string;
}

export type PlaneUser = { id: string; display_name: string; email?: string };

/** A project the user is a member of, as the last sync listed it; a workbench can be bound to it. */
export type PlaneProjectSummary = { id: string; name: string; identifier: string };

export type PlaneErrorCode =
  | 'INVALID_URL'
  | 'NO_TOKEN'
  | 'AUTH'
  /** Plane accepts the token but not this request: a project the user is not a member of. */
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMIT'
  | 'NETWORK'
  | 'HTTP'
  | 'UNAVAILABLE'
  | 'NOT_CONFIGURED';

/** One Plane deployment as the settings page and the todo page see it. */
export type PlaneConnectionView = {
  id: string;
  /** The user's name for it, e.g. 内网 Plane. */
  name: string;
  /** Workspace address as entered, e.g. https://plane.example.com/my-team/ */
  url: string;
  base_url: string;
  workspace_slug: string;
  has_token: boolean;
  /** Only active connections are synced. */
  active: boolean;
  /** Who the token belongs to, read at the last successful test or sync. */
  user: PlaneUser | null;
  last_sync_at: number | null;
  last_sync_error: PlaneErrorCode | null;
  /** Open work items on the todo list after the last sync. */
  last_sync_count: number | null;
  /** The user's projects at the last successful sync; absent before the first one. */
  projects?: PlaneProjectSummary[];
};

export type PlaneConfigView = {
  connections: PlaneConnectionView[];
  /** False when the system keychain cannot encrypt tokens, so none can be saved. */
  encryption_available: boolean;
};

/** Create (no id) or change a connection; an omitted token keeps the saved one. */
export type PlaneSaveInput = { id?: string; name: string; url: string; token?: string; active: boolean };

/** The saved connection's id, so the page can sync it right away. */
export type PlaneSaveResult = { config: PlaneConfigView; id: string };

export type PlaneTestResult =
  | { ok: true; user: PlaneUser; workspace_slug: string; projects: number }
  | { ok: false; error: PlaneErrorCode };

export type PlaneConnectionSyncResult = {
  id: string;
  name: string;
  ok: boolean;
  count: number;
  added: number;
  removed: number;
  error?: PlaneErrorCode;
};

/** One entry per connection that was synced. */
export type PlaneSyncResult = { results: PlaneConnectionSyncResult[] };

/** A state of the work item's project, for the state picker. */
export type PlaneStateOption = { id: string; name: string; group: PlaneStateGroup; color?: string };
