/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * What an agent learns from `workbench_info`: the workbench (project) it works for, its folders,
 * its code team and its open todos. Teams come from the backend; the workbench of a request is the
 * one whose code folder is the agent's workspace, or the one named.
 */

import path from 'path';
import { httpRequest } from '@/common/adapter/httpBridge';
import { fromBackendTeamList } from '@/common/adapter/teamMapper';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import {
  belongsToWorkbench,
  matchesProjectName,
  workbenchProjectNames,
  type WorkbenchPlaneProject,
  type WorkbenchSettings,
} from '@/common/types/todo/workbench';

export type WorkbenchQuery = { workspace?: string; name?: string };

/** The backend calls the workbench needs; replaced in tests. */
export type WorkbenchBackend = {
  teams(): Promise<TTeam[]>;
  /** The team folder's output part, from a member conversation; null when the team has none. */
  outputDir(conversationId: string): Promise<string | null>;
};

export const backendWorkbenchApi: WorkbenchBackend = {
  teams: async () => fromBackendTeamList(await httpRequest<unknown>('GET', '/api/teams')),
  outputDir: async (conversationId) => {
    const conversation = await httpRequest<{ extra?: { session_files?: { output_dir?: unknown } } } | null>(
      'GET',
      `/api/conversations/${encodeURIComponent(conversationId)}`
    );
    const dir = conversation?.extra?.session_files?.output_dir;
    return typeof dir === 'string' && dir ? dir : null;
  },
};

/** The team's output folder: every member shares it, the lead is asked first. */
export async function teamOutputDir(api: WorkbenchBackend, team: TTeam): Promise<string | null> {
  const members = [...team.assistants].toSorted((a, b) => Number(b.role === 'leader') - Number(a.role === 'leader'));
  for (const member of members) {
    if (!member.conversation_id) continue;
    try {
      // oxlint-disable-next-line no-await-in-loop -- one member answers in the usual case
      const dir = await api.outputDir(member.conversation_id);
      if (dir) return dir;
    } catch {
      /* try the next member */
    }
  }
  return null;
}

/** Two spellings of one folder: separators, a trailing separator and, on Windows, case. */
export function sameFolder(left: string, right: string): boolean {
  const norm = (value: string) => {
    const resolved = path.win32.normalize(value.trim()).replace(/[\\/]+$/, '');
    return /^[a-z]:|^\\\\/i.test(resolved) ? resolved.toLowerCase() : resolved;
  };
  return Boolean(left.trim()) && norm(left) === norm(right);
}

export type WorkbenchMatch = { teams: TTeam[]; matched: boolean };

/** The workbenches a request means: by name, else by the agent's workspace; all of them when none matches. */
export function selectWorkbenches(
  teams: TTeam[],
  settings: (team_id: string) => WorkbenchSettings,
  query: WorkbenchQuery
): WorkbenchMatch {
  const name = query.name?.trim();
  const picked = name
    ? teams.filter((team) => {
        const saved = settings(team.id);
        // A bound Plane project's name or identifier names the workbench too.
        const planeNames = saved.plane_projects.flatMap((project) => [project.name, project.identifier]);
        return matchesProjectName(name, [...workbenchProjectNames(team.name, saved.aliases), ...planeNames]);
      })
    : query.workspace
      ? teams.filter((team) => sameFolder(team.workspace, query.workspace ?? ''))
      : [];
  return picked.length > 0 ? { teams: picked, matched: true } : { teams, matched: false };
}

const OPEN_TODOS_SHOWN = 30;

const pad = (value: number): string => String(value).padStart(2, '0');

const day = (ms: number): string => {
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

function todoLine(todo: ITodoItem): string {
  const parts = [todo.id];
  if (todo.plane_ref)
    parts.push(`${todo.plane_ref.identifier} (${todo.plane_ref.kind === 'defect' ? 'defect' : 'task'})`);
  parts.push(todo.title);
  if (todo.status === 'waiting') parts.push('waiting');
  if (todo.due_at) parts.push(`due ${day(todo.due_at)}`);
  if (todo.handoff) parts.push(`handed to ${todo.handoff.team_name} on ${day(todo.handoff.at)}`);
  return `- ${parts.join(' · ')}`;
}

const planeLabel = (project: WorkbenchPlaneProject): string =>
  project.identifier && project.identifier !== project.name ? `${project.name} (${project.identifier})` : project.name;

/**
 * Every workbench in a few lines, for an email scan: the name a todo of that project carries, and
 * what else the project is called (aliases, bound Plane projects). Empty when there is none.
 */
export function describeWorkbenchDirectory(teams: TTeam[], settings: (team_id: string) => WorkbenchSettings): string {
  if (!teams.length) return '';
  const lines = teams.map((team) => {
    const saved = settings(team.id);
    const also = [
      ...workbenchProjectNames(team.name, saved.aliases).slice(1),
      ...saved.plane_projects.map((project) => `Plane project ${planeLabel(project)}`),
    ];
    return `- ${team.name}${also.length ? ` — also called: ${also.join('; ')}` : ''}`;
  });
  return [
    "The user's workbenches, one per project. When an email is about one of them, set project to the workbench name exactly as written here:",
    ...lines,
  ].join('\n');
}

/** One workbench as the agent reads it. */
export function describeWorkbench(
  team: TTeam,
  settings: WorkbenchSettings,
  outputDir: string | null,
  todos: ITodoItem[],
  /** Plane projects bound to other workbenches. */
  taken: readonly WorkbenchPlaneProject[] = []
): string {
  const names = workbenchProjectNames(team.name, settings.aliases);
  const scope = { names, plane_projects: settings.plane_projects, taken };
  const open = todos
    .filter((todo) => todo.status !== 'done' && belongsToWorkbench(todo, scope))
    .toSorted((a, b) => (a.due_at ?? Number.MAX_SAFE_INTEGER) - (b.due_at ?? Number.MAX_SAFE_INTEGER));
  const members = team.assistants.map(
    (member) => `${member.assistant_name}${member.role === 'leader' ? ' (lead)' : ''}`
  );
  const lines = [
    `Workbench: ${team.name}`,
    `Project names its todos carry: ${names.join(', ')}`,
    ...(settings.plane_projects.length
      ? [`Plane projects whose work items are its todos: ${settings.plane_projects.map(planeLabel).join(', ')}`]
      : []),
    `Code folder: ${team.workspace || '(none)'}`,
    `Requirement documents folder: ${
      settings.requirements_dir ?? '(not chosen; the user picks it on the workbench, tab 需求文档 / Requirements)'
    }`,
    `Team output folder: ${outputDir ?? '(none)'}`,
    `Code team: ${members.join(', ') || '(no members)'}`,
    `Open todos (${open.length}):`,
    ...open.slice(0, OPEN_TODOS_SHOWN).map(todoLine),
  ];
  if (open.length > OPEN_TODOS_SHOWN) lines.push(`(${open.length - OPEN_TODOS_SHOWN} more; use todo_list)`);
  return lines.join('\n');
}

/** The reply to `workbench_info`. */
export async function workbenchInfo(
  api: WorkbenchBackend,
  settings: (team_id: string) => WorkbenchSettings,
  todos: ITodoItem[],
  query: WorkbenchQuery
): Promise<{ text: string; error?: boolean }> {
  const teams = await api.teams();
  if (teams.length === 0) return { text: 'There are no workbenches yet. The user creates one from the sidebar.' };
  const { teams: picked, matched } = selectWorkbenches(teams, settings, query);
  if (!matched) {
    const asked = query.name
      ? `No workbench is named "${query.name}".`
      : 'No workbench uses your workspace as its code folder.';
    const list = picked.map((team) => `- ${team.name} · code folder ${team.workspace || '(none)'}`);
    return { text: `${asked} Workbenches (call again with name):\n${list.join('\n')}` };
  }
  const takenBy = (team: TTeam) =>
    teams.filter((other) => other.id !== team.id).flatMap((other) => settings(other.id).plane_projects);
  const blocks = await Promise.all(
    picked.map(async (team) =>
      describeWorkbench(
        team,
        settings(team.id),
        await teamOutputDir(api, team).catch((): null => null),
        todos,
        takenBy(team)
      )
    )
  );
  return { text: blocks.join('\n\n') };
}
