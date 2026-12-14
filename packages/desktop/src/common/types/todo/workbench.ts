/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * A workbench is one project's desk: its code team (a team, one per workbench), the todos whose
 * project names match it or that come from the Plane projects bound to it, and the folder holding
 * its requirement documents. The team is the workbench's record; these settings add what a team
 * does not have.
 */

import type { TodoPlaneRef } from './planeTypes';

/**
 * A Plane project bound to a workbench: the work items synced from it are the workbench's todos,
 * whatever the project is called. Bound by id, so a renamed project stays bound.
 */
export type WorkbenchPlaneProject = {
  /** The Plane connection (deployment) the project lives in. */
  connection_id: string;
  project_id: string;
  /** Name and identifier when it was bound; shown when the last sync no longer lists the project. */
  name: string;
  identifier: string;
};

export type WorkbenchSettings = {
  team_id: string;
  /** Other names the project goes by in todos (Plane, email); the workbench name always counts. */
  aliases: string[];
  /** Plane projects whose work items belong here; one project belongs to one workbench. */
  plane_projects: WorkbenchPlaneProject[];
  /** The folder holding the project's requirement documents; null until the user picks one. */
  requirements_dir: string | null;
  updated_at: number;
};

export type WorkbenchSaveParams = {
  team_id: string;
  aliases?: string[];
  plane_projects?: WorkbenchPlaneProject[];
  /** null clears the folder. */
  requirements_dir?: string | null;
};

/** Which of a workbench's folders to list. */
export type WorkbenchFolder = 'requirements' | 'output';

export type WorkbenchDocument = {
  name: string;
  /** Absolute path, for opening the file. */
  path: string;
  /** Path below the listed folder, with `/` separators. */
  relative: string;
  /** Lower-case extension without the dot. */
  ext: string;
  size: number;
  modified_at: number;
};

export type WorkbenchDocumentList = {
  dir: string | null;
  files: WorkbenchDocument[];
  /** More documents exist than were listed. */
  truncated: boolean;
  /** 'unset': no folder chosen (or the team has none); 'missing' / 'unreadable': the folder cannot be read. */
  problem?: 'unset' | 'missing' | 'unreadable';
};

/** A todo the user handed to a workbench's code team. */
export type TodoHandoff = {
  team_id: string;
  team_name: string;
  at: number;
  /** Requirement key (e.g. `R3`) handling this todo; set by the lead with `todo_link_requirement`. */
  requirement_key?: string;
  /** When the lead linked the requirement to this todo (epoch ms). */
  linked_at?: number;
};

/** Longest alias kept, and how many. */
export const WORKBENCH_ALIAS_MAX = 80;
export const WORKBENCH_ALIASES_LIMIT = 20;
/** How many Plane projects one workbench may be bound to. */
export const WORKBENCH_PLANE_PROJECTS_LIMIT = 20;

/**
 * The form two spellings of one project name share: "北辰 A1", "北辰A1" and "北辰-a1" are the same
 * project. Width, case, spaces and joining punctuation are ignored.
 */
export function normalizeProjectName(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-_·.,，、/\\]+/g, '');
}

/** The names a workbench's todos may carry: its own name first, then the aliases, without repeats. */
export function workbenchProjectNames(name: string, aliases: readonly string[] = []): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const candidate of [name, ...aliases]) {
    const text = candidate.trim();
    const key = normalizeProjectName(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    names.push(text);
  }
  return names;
}

/** Whether a project name is one of these names. */
export function matchesProjectName(project: string | undefined, names: readonly string[]): boolean {
  const key = project ? normalizeProjectName(project) : '';
  return key !== '' && names.some((name) => normalizeProjectName(name) === key);
}

type PlaneProjectKey = Pick<WorkbenchPlaneProject, 'connection_id' | 'project_id'>;

/** What decides a workbench's todos: its project names and the Plane projects bound to it. */
export type WorkbenchScope = {
  names: readonly string[];
  plane_projects?: readonly PlaneProjectKey[];
  /** Plane projects bound to other workbenches: their work items stay there whatever their project name. */
  taken?: readonly PlaneProjectKey[];
};

/** The parts of a todo that place it on a workbench. */
export type WorkbenchTodoKey = {
  project?: string;
  plane_ref?: Pick<TodoPlaneRef, 'connection_id' | 'project_id'> | null;
};

/** Whether two bound projects are the same Plane project. */
export function samePlaneProject(a: PlaneProjectKey, b: PlaneProjectKey): boolean {
  return a.connection_id === b.connection_id && a.project_id === b.project_id;
}

const fromProject = (todo: WorkbenchTodoKey, projects: readonly PlaneProjectKey[] | undefined): boolean => {
  const ref = todo.plane_ref;
  return Boolean(ref && projects?.some((bound) => samePlaneProject(bound, ref)));
};

/** Whether a todo is a work item of one of the scope's bound Plane projects. */
export function boundByPlane(todo: WorkbenchTodoKey, scope: WorkbenchScope): boolean {
  return fromProject(todo, scope.plane_projects);
}

/**
 * Whether a todo is the workbench's: a bound Plane project's work item, or one carrying its project
 * names unless its Plane project is bound to another workbench.
 */
export function belongsToWorkbench(todo: WorkbenchTodoKey, scope: WorkbenchScope): boolean {
  if (boundByPlane(todo, scope)) return true;
  return !fromProject(todo, scope.taken) && matchesProjectName(todo.project, scope.names);
}

/** The workbench a todo belongs to. A Plane binding wins over a project name another workbench carries. */
export function workbenchFor<T extends WorkbenchScope>(todo: WorkbenchTodoKey, workbenches: readonly T[]): T | null {
  return (
    workbenches.find((entry) => boundByPlane(todo, entry)) ??
    workbenches.find((entry) => belongsToWorkbench(todo, entry)) ??
    null
  );
}

const planeKey = (project: PlaneProjectKey): string => `${project.connection_id}\n${project.project_id}`;

const text = (field: unknown, max: number): string => (typeof field === 'string' ? field.trim().slice(0, max) : '');

/** Bound Plane projects as stored: complete entries, each project once, at most the limit. */
export function cleanPlaneProjects(list: readonly unknown[] | undefined): WorkbenchPlaneProject[] {
  const seen = new Set<string>();
  const cleaned: WorkbenchPlaneProject[] = [];
  for (const value of list ?? []) {
    const entry = value as Partial<Record<keyof WorkbenchPlaneProject, unknown>> | null;
    const project: WorkbenchPlaneProject = {
      connection_id: text(entry?.connection_id, 100),
      project_id: text(entry?.project_id, 100),
      name: text(entry?.name, WORKBENCH_ALIAS_MAX),
      identifier: text(entry?.identifier, 20),
    };
    if (!project.connection_id || !project.project_id || seen.has(planeKey(project))) continue;
    seen.add(planeKey(project));
    cleaned.push(project);
    if (cleaned.length >= WORKBENCH_PLANE_PROJECTS_LIMIT) break;
  }
  return cleaned;
}

/** Aliases as stored: trimmed, short, without repeats or the workbench name itself. */
export function cleanAliases(aliases: readonly unknown[], name = ''): string[] {
  const own = normalizeProjectName(name);
  const seen = new Set<string>(own ? [own] : []);
  const cleaned: string[] = [];
  for (const value of aliases) {
    if (typeof value !== 'string') continue;
    const text = value.trim().slice(0, WORKBENCH_ALIAS_MAX);
    const key = normalizeProjectName(text);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    cleaned.push(text);
    if (cleaned.length >= WORKBENCH_ALIASES_LIMIT) break;
  }
  return cleaned;
}
