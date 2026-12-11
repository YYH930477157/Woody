/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Message, Select } from '@arco-design/web-react';
import { Workbench } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { assignKindOf, assignToWorkbench, planeProjectOf, WorkbenchFullError } from './assignWorkbench';
import type { WorkbenchEntry } from './useWorkbenches';

/**
 * In the details of a todo no workbench claims: pick a workbench and put the todo there. The rule
 * it adds (a bound Plane project, an alias, or the todo's project) brings the todo's kind along.
 */
export default function WorkbenchAssign({
  item,
  workbenches,
  onAssigned,
}: {
  item: ITodoItem;
  workbenches: readonly WorkbenchEntry[];
  /** Reload the workbench settings and the todos. */
  onAssigned: () => void;
}) {
  const { t } = useTranslation();
  const [teamId, setTeamId] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  if (workbenches.length === 0) return null;

  const kind = assignKindOf(item);
  const project = kind === 'plane' ? (planeProjectOf(item)?.name ?? '') : (item.project ?? '').trim();
  const hint =
    kind === 'plane'
      ? t('todo.workbench.assignHint.plane', { project })
      : kind === 'alias'
        ? t('todo.workbench.assignHint.alias', { project })
        : t('todo.workbench.assignHint.project');

  const assign = async () => {
    const workbench = workbenches.find((entry) => entry.team.id === teamId);
    if (!workbench) return;
    setSaving(true);
    try {
      await assignToWorkbench(item, workbench);
      Message.success(t('todo.workbench.assigned', { name: workbench.team.name }));
      setTeamId(undefined);
      onAssigned();
    } catch (error) {
      console.error('[Workbench] assigning the todo failed:', error);
      if (error instanceof WorkbenchFullError) {
        Message.error(t(error.kind === 'plane' ? 'todo.workbench.planeFull' : 'todo.workbench.aliasesFull'));
      } else if (error instanceof Error && error.message === 'workbench.planeProjectTaken') {
        Message.error(t('todo.workbench.planeTaken'));
      } else {
        Message.error(t('todo.workbench.assignFailed'));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      className='flex flex-col gap-8px p-12px rd-10px bg-fill-1 text-13px leading-20px'
      data-testid='todo-workbench-assign'
    >
      <div className='flex items-center gap-8px min-w-0'>
        <Workbench theme='outline' size='15' fill='currentColor' className='shrink-0 text-t-tertiary' />
        <span className='shrink-0 text-t-tertiary'>{t('todo.workbench.label')}</span>
        <span className='min-w-0 truncate text-t-secondary'>{t('todo.workbench.none')}</span>
      </div>
      <div className='flex items-center gap-8px min-w-0'>
        <Select
          size='small'
          className='flex-1 min-w-0'
          placeholder={t('todo.workbench.assignPlaceholder')}
          value={teamId}
          onChange={(value: string) => setTeamId(value)}
          options={workbenches.map((entry) => ({ label: entry.team.name, value: entry.team.id }))}
          data-testid='todo-assign-select'
        />
        <Button
          size='small'
          type='primary'
          disabled={!teamId}
          loading={saving}
          data-testid='todo-assign-btn'
          onClick={() => void assign()}
        >
          {t('todo.workbench.assign')}
        </Button>
      </div>
      <div className='text-12px leading-18px text-t-tertiary' data-testid='todo-assign-hint'>
        {hint}
      </div>
    </section>
  );
}
