/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useMemo } from 'react';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import {
  belongsToWorkbench,
  type WorkbenchDocumentList,
  type WorkbenchFolder,
  type WorkbenchScope,
} from '@/common/types/todo/workbench';
import { groupOf } from '@renderer/pages/todo/todoModel';

/** The todo page writes todo.json too, and the email scan and Plane sync run in the background. */
const TODOS_REFRESH_MS = 15_000;
/** Agents write into the folders while the user watches. */
const DOCUMENTS_REFRESH_MS = 20_000;

export type WorkbenchTodoCounts = { open: number; defects: number; overdue: number; handedOff: number };

/** Open todos first by urgency: overdue, today, then by deadline; undated ones last. */
const byUrgency = (a: ITodoItem, b: ITodoItem): number =>
  (a.due_at ?? Number.MAX_SAFE_INTEGER) - (b.due_at ?? Number.MAX_SAFE_INTEGER) || b.created_at - a.created_at;

/** The workbench's todos (by its Plane projects and project names), its open ones by urgency, and their counts. */
export function useWorkbenchTodos(scope: WorkbenchScope) {
  const { data, mutate, isLoading } = useSWR<ITodoItem[]>('workbench/todos', () => ipcBridge.todo.list.invoke(), {
    refreshInterval: TODOS_REFRESH_MS,
  });
  return useMemo(() => {
    const todos = (data ?? []).filter((item) => belongsToWorkbench(item, scope));
    const open = todos.filter((item) => item.status !== 'done').toSorted(byUrgency);
    const counts: WorkbenchTodoCounts = {
      open: open.length,
      defects: open.filter((item) => item.plane_ref?.kind === 'defect').length,
      overdue: open.filter((item) => groupOf(item) === 'overdue').length,
      handedOff: open.filter((item) => item.handoff).length,
    };
    return { todos, open, counts, loading: isLoading, refresh: mutate };
  }, [data, scope, isLoading, mutate]);
}

/** The documents in one of the workbench's folders, refreshed while shown. */
export function useWorkbenchDocuments(team_id: string, folder: WorkbenchFolder, enabled: boolean) {
  const { data, mutate, isLoading } = useSWR<WorkbenchDocumentList>(
    enabled ? `workbench/documents/${team_id}/${folder}` : null,
    () => ipcBridge.workbench.documents.invoke({ team_id, folder }),
    { refreshInterval: DOCUMENTS_REFRESH_MS }
  );
  return { list: data, loading: isLoading, refresh: mutate };
}
