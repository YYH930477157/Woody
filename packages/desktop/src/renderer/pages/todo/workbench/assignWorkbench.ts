/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import {
  matchesProjectName,
  WORKBENCH_ALIASES_LIMIT,
  WORKBENCH_PLANE_PROJECTS_LIMIT,
  type WorkbenchPlaneProject,
} from '@/common/types/todo/workbench';
import type { WorkbenchEntry } from './useWorkbenches';

/**
 * How a todo that no workbench claims is put on one, so that its kind follows it there:
 * - `plane`: its Plane project is bound to the workbench, with every other work item of that project;
 * - `alias`: its project name becomes one of the workbench's names, with every todo of that name;
 * - `project`: a todo without a project gets the workbench name as its project.
 */
export type WorkbenchAssignKind = 'plane' | 'alias' | 'project';

export function assignKindOf(todo: Pick<ITodoItem, 'project' | 'plane_ref'>): WorkbenchAssignKind {
  if (todo.plane_ref) return 'plane';
  return todo.project?.trim() ? 'alias' : 'project';
}

/** The Plane project part of a work item's readable id: METER-12 → METER. */
export function planeProjectIdentifier(identifier: string): string {
  return identifier.trim().replace(/-\d*$/, '');
}

/** The Plane project a work item's todo comes from, as a workbench binds it. */
export function planeProjectOf(todo: Pick<ITodoItem, 'project' | 'plane_ref'>): WorkbenchPlaneProject | null {
  const ref = todo.plane_ref;
  if (!ref) return null;
  const identifier = planeProjectIdentifier(ref.identifier);
  return {
    connection_id: ref.connection_id,
    project_id: ref.project_id,
    name: todo.project?.trim() || identifier || ref.project_id,
    identifier,
  };
}

/** Thrown when the workbench already has as many names or Plane projects as it may keep. */
export class WorkbenchFullError extends Error {
  constructor(readonly kind: 'aliases' | 'plane') {
    super(`workbench.${kind}Full`);
  }
}

/** Put a todo on a workbench (see WorkbenchAssignKind); returns how. */
export async function assignToWorkbench(todo: ITodoItem, workbench: WorkbenchEntry): Promise<WorkbenchAssignKind> {
  const kind = assignKindOf(todo);
  const { team } = workbench;
  if (kind === 'project') {
    const updated = await ipcBridge.todo.update.invoke({ id: todo.id, project: team.name });
    if (!updated) throw new Error('todo.notFound');
    return kind;
  }
  // The saved settings, not the page's copy: another window may have changed them.
  const settings = await ipcBridge.workbench.get.invoke({ team_id: team.id });
  if (kind === 'plane') {
    const project = planeProjectOf(todo);
    if (!project) throw new Error('todo.notPlane');
    if (settings.plane_projects.length >= WORKBENCH_PLANE_PROJECTS_LIMIT) throw new WorkbenchFullError('plane');
    await ipcBridge.workbench.save.invoke({
      team_id: team.id,
      plane_projects: [...settings.plane_projects, project],
      name: team.name,
    });
    return kind;
  }
  const name = (todo.project ?? '').trim();
  if (matchesProjectName(name, [team.name, ...settings.aliases])) return kind;
  if (settings.aliases.length >= WORKBENCH_ALIASES_LIMIT) throw new WorkbenchFullError('aliases');
  await ipcBridge.workbench.save.invoke({ team_id: team.id, aliases: [...settings.aliases, name], name: team.name });
  return kind;
}
