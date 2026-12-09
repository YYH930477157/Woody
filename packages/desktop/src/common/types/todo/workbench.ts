/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * A workbench is one project's desk: its code team (a team, one per workbench), the todos whose
 * project names match it, and the folder holding its requirement documents. The team is the
 * workbench's record; these settings add what a team does not have.
 */

export type WorkbenchSettings = {
  team_id: string;
  /** Other names the project goes by in todos (Plane, email); the workbench name always counts. */
  aliases: string[];
  /** The folder holding the project's requirement documents; null until the user picks one. */
  requirements_dir: string | null;
  updated_at: number;
};

export type WorkbenchSaveParams = {
  team_id: string;
  aliases?: string[];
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
export type TodoHandoff = { team_id: string; team_name: string; at: number };

/** Longest alias kept, and how many. */
export const WORKBENCH_ALIAS_MAX = 80;
export const WORKBENCH_ALIASES_LIMIT = 20;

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

/** Whether a todo's project is one of these names. */
export function belongsToWorkbench(project: string | undefined, names: readonly string[]): boolean {
  const key = project ? normalizeProjectName(project) : '';
  return key !== '' && names.some((name) => normalizeProjectName(name) === key);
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
