/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useState } from 'react';
import { Message } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { handOffTodo } from './handOff';
import type { WorkbenchEntry } from './useWorkbenches';

/** Hand a todo to a workbench's code team, with feedback; `pendingId` is the todo being sent. */
export function useHandOff(onDone?: (item: ITodoItem) => void) {
  const { t, i18n } = useTranslation();
  const [pendingId, setPendingId] = useState<string | null>(null);

  const handOff = useCallback(
    async (todo: ITodoItem, workbench: WorkbenchEntry): Promise<boolean> => {
      setPendingId(todo.id);
      try {
        const updated = await handOffTodo(t, todo, workbench, i18n?.language || 'en-US');
        Message.success(t('todo.workbench.handedOffToast', { name: workbench.team.name }));
        if (updated) onDone?.(updated);
        return true;
      } catch (error) {
        console.error('[Workbench] hand-off failed:', error);
        Message.error(t('todo.workbench.handOffFailed'));
        return false;
      } finally {
        setPendingId(null);
      }
    },
    [i18n?.language, onDone, t]
  );

  return { handOff, pendingId };
}
