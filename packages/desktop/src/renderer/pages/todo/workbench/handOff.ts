/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TFunction } from 'i18next';
import { ipcBridge } from '@/common';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { formatFullDate, requesterOf } from '../todoModel';
import type { WorkbenchEntry } from './useWorkbenches';

/** The part of a todo's notes the lead gets inline; the rest is in the todo and in Plane. */
const NOTES_IN_MESSAGE = 800;

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

/**
 * What the lead reads when the user hands a todo to the code team: the todo, where its details
 * are (Plane, the requirement documents) and what to do with it.
 */
export function handOffMessage(t: TFunction, todo: ITodoItem, workbench: WorkbenchEntry, locale: string): string {
  const lines = [
    t('todo.workbench.handoff.intro', { name: workbench.team.name }),
    t('todo.workbench.handoff.title', { title: todo.title }),
    t('todo.workbench.handoff.todoId', { id: todo.id }),
  ];
  if (todo.plane_ref) {
    lines.push(
      t('todo.workbench.handoff.plane', {
        identifier: todo.plane_ref.identifier,
        kind: t(`todo.workbench.handoff.kind.${todo.plane_ref.kind === 'defect' ? 'defect' : 'task'}`),
        url: todo.plane_ref.url,
      })
    );
  }
  if (todo.due_at) {
    const hasTime = new Date(todo.due_at).getHours() !== 0 || new Date(todo.due_at).getMinutes() !== 0;
    lines.push(t('todo.workbench.handoff.due', { date: formatFullDate(todo.due_at, locale, hasTime) }));
  }
  const requester = requesterOf(todo);
  if (requester) lines.push(t('todo.workbench.handoff.requester', { name: requester }));
  const notes = todo.notes?.trim();
  if (notes) lines.push(t('todo.workbench.handoff.notes', { notes: clip(notes, NOTES_IN_MESSAGE) }));
  if (workbench.settings.requirements_dir) {
    lines.push(t('todo.workbench.handoff.requirements', { dir: workbench.settings.requirements_dir }));
  }
  lines.push(t(todo.plane_ref ? 'todo.workbench.handoff.stepsPlane' : 'todo.workbench.handoff.steps'));
  return lines.join('\n');
}

/** Send the todo to the workbench's lead and mark it handed off; returns the updated todo. */
export async function handOffTodo(
  t: TFunction,
  todo: ITodoItem,
  workbench: WorkbenchEntry,
  locale: string
): Promise<ITodoItem | null> {
  await ipcBridge.team.sendMessage.invoke({
    team_id: workbench.team.id,
    input: handOffMessage(t, todo, workbench, locale),
  });
  return ipcBridge.todo.handOff.invoke({ id: todo.id, team_id: workbench.team.id, team_name: workbench.team.name });
}
