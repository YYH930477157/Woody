/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useMemo } from 'react';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { TTeam } from '@/common/types/team/teamTypes';
import {
  normalizeProjectName,
  workbenchFor,
  workbenchProjectNames,
  type WorkbenchPlaneProject,
  type WorkbenchSettings,
  type WorkbenchTodoKey,
} from '@/common/types/todo/workbench';
import { useTeamList } from '@renderer/pages/team/hooks/useTeamList';

/** SWR key of the saved workbench settings; mutate it after saving. */
export const WORKBENCH_SETTINGS_KEY = 'workbench/settings';

/** A workbench; it is also the WorkbenchScope that decides its todos. */
export type WorkbenchEntry = {
  team: TTeam;
  settings: WorkbenchSettings;
  /** The project names its todos carry: the workbench name first. */
  names: string[];
  /** Plane projects whose work items are its todos. */
  plane_projects: WorkbenchPlaneProject[];
  /** Plane projects bound to other workbenches. */
  taken: WorkbenchPlaneProject[];
};

const defaults = (team_id: string): WorkbenchSettings => ({
  team_id,
  aliases: [],
  plane_projects: [],
  requirements_dir: null,
  updated_at: 0,
});

/**
 * One workbench from a team and the saved settings. `liveTeams` are the teams that exist: a
 * deleted team's saved Plane projects bind nothing.
 */
export function toWorkbench(
  team: TTeam,
  saved: readonly WorkbenchSettings[] | undefined,
  liveTeams?: readonly TTeam[]
): WorkbenchEntry {
  const settings = saved?.find((entry) => entry.team_id === team.id) ?? defaults(team.id);
  const live = liveTeams ? new Set(liveTeams.map((entry) => entry.id)) : null;
  const taken = (saved ?? [])
    .filter((entry) => entry.team_id !== team.id && (!live || live.has(entry.team_id)))
    .flatMap((entry) => entry.plane_projects ?? []);
  return {
    team,
    settings,
    names: workbenchProjectNames(team.name, settings.aliases),
    plane_projects: settings.plane_projects ?? [],
    taken,
  };
}

/** The saved settings of every workbench, shared by the todo page and the workbench page. */
export function useWorkbenchSettings(enabled = true) {
  const { data, mutate } = useSWR<WorkbenchSettings[]>(enabled ? WORKBENCH_SETTINGS_KEY : null, () =>
    ipcBridge.workbench.list.invoke()
  );
  return { settings: data, refresh: mutate };
}

/** Every workbench (one per team), and the workbench a todo belongs to by its Plane project or project name. */
export function useWorkbenches(enabled = true) {
  const { teams } = useTeamList();
  const { settings, refresh } = useWorkbenchSettings(enabled);
  const workbenches = useMemo(() => teams.map((team) => toWorkbench(team, settings, teams)), [teams, settings]);
  const workbenchOf = useCallback(
    (todo: WorkbenchTodoKey): WorkbenchEntry | null => workbenchFor(todo, workbenches),
    [workbenches]
  );
  return { workbenches, workbenchOf, refresh };
}

/**
 * After a workbench is renamed, its old name becomes an alias, so the todos that carry the old
 * project name stay on the workbench. Returns whether the aliases changed.
 */
export async function keepOldNameAsAlias(team_id: string, oldName: string, newName: string): Promise<boolean> {
  if (!oldName.trim() || normalizeProjectName(oldName) === normalizeProjectName(newName)) return false;
  const settings = await ipcBridge.workbench.get.invoke({ team_id });
  if (settings.aliases.some((alias) => normalizeProjectName(alias) === normalizeProjectName(oldName))) return false;
  // The old name goes first: it survives when the alias list is full.
  await ipcBridge.workbench.save.invoke({ team_id, aliases: [oldName, ...settings.aliases], name: newName });
  return true;
}
