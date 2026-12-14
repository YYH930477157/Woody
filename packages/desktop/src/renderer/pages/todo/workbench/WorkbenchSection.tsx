/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Popconfirm, Tag } from '@arco-design/web-react';
import { Right, Workbench } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { formatFullDate } from '../todoModel';
import type { HandoffProgress } from './handoffProgress';
import HandoffProgressTag from './HandoffProgressTag';
import type { WorkbenchEntry } from './useWorkbenches';

/**
 * The workbench a todo belongs to, in the todo's details: whether it went to the code team, and
 * the button that hands it over. Nothing shows for a todo of no workbench.
 */
export default function WorkbenchSection({
  item,
  workbench,
  pending,
  progress,
  onHandOff,
  onOpen,
  onOpenProgress,
}: {
  item: ITodoItem;
  workbench: WorkbenchEntry | null;
  pending: boolean;
  progress?: HandoffProgress | null;
  onHandOff: () => void;
  /** Opens the workbench; left out inside the workbench itself. */
  onOpen?: () => void;
  /** Opens the team or requirement card for this handed-off todo. */
  onOpenProgress?: () => void;
}) {
  const { t, i18n } = useTranslation();
  if (!workbench) return null;
  const locale = i18n?.language || 'en-US';
  const handoff = item.handoff;
  const button = (
    <Button
      size='small'
      type={handoff ? 'secondary' : 'primary'}
      loading={pending}
      data-testid='todo-handoff-btn'
      onClick={handoff ? undefined : onHandOff}
    >
      {handoff ? t('todo.workbench.handOffAgain') : t('todo.workbench.handOff')}
    </Button>
  );

  return (
    <section
      className='flex flex-col gap-8px p-12px rd-10px bg-fill-1 text-13px leading-20px'
      data-testid='todo-workbench-section'
    >
      <div className='flex items-center gap-8px min-w-0'>
        <Workbench theme='outline' size='15' fill='currentColor' className='shrink-0 text-t-tertiary' />
        <span className='shrink-0 text-t-tertiary'>{t('todo.workbench.label')}</span>
        <span className='min-w-0 truncate font-500 text-t-primary'>{workbench.team.name}</span>
        {onOpen && (
          <Button
            size='mini'
            type='text'
            className='!ms-auto shrink-0'
            data-testid='todo-open-workbench'
            onClick={onOpen}
          >
            <span className='inline-flex items-center gap-2px'>
              {t('todo.workbench.open')}
              <Right theme='outline' size='12' fill='currentColor' />
            </span>
          </Button>
        )}
      </div>
      {handoff && (
        <div
          className='flex flex-wrap items-center gap-6px text-12px text-t-secondary'
          data-testid='todo-handoff-status'
        >
          <span>
            {t('todo.workbench.handedOff', {
              name: handoff.team_name,
              time: formatFullDate(handoff.at, locale, true),
            })}
          </span>
          {item.status !== 'done' &&
            (progress ? (
              <HandoffProgressTag progress={progress} onOpen={onOpenProgress} />
            ) : (
              <Tag size='small' color='green' className='shrink-0'>
                {t('todo.workbench.handedOffShort')}
              </Tag>
            ))}
        </div>
      )}
      {item.status !== 'done' && (
        <div>
          {handoff ? (
            <Popconfirm title={t('todo.workbench.handOffAgainConfirm')} onOk={onHandOff} position='bl'>
              {button}
            </Popconfirm>
          ) : (
            button
          )}
        </div>
      )}
    </section>
  );
}
