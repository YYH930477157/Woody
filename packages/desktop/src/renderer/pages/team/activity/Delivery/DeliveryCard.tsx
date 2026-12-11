/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Tag, Tooltip } from '@arco-design/web-react';
import { CheckOne, Down, Help, ListView, Lock, Refresh, Shield, Up } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import type { ModuleCardState } from '@/common/types/codebaseMemory/types';
import { canGrantViolation } from '@/common/types/team/governance';
import type { ITeamPolicyViolationEvent, ITeamUserQuestion } from '@/common/types/team/teamTypes';
import { formatActivityTime } from '../activityTime';
import type { DeliveryItem } from './deliveryGrouping';

type Props = {
  item: DeliveryItem;
  onFocusMember?: (slotId: string) => void;
  onOpenQuestion?: (question: ITeamUserQuestion) => void;
  onGrantViolation?: (violation: ITeamPolicyViolationEvent) => void;
};

const TASK_STATUS_COLOR: Record<string, string> = {
  pending: 'gray',
  in_progress: 'arcoblue',
  completed: 'green',
  deleted: 'red',
};

const CARD_STATE_COLOR: Record<ModuleCardState, string> = {
  ready: 'green',
  stale: 'orangered',
  missing: 'gray',
  nobrief: 'gray',
  error: 'red',
};

const DeliveryCard: React.FC<Props> = ({ item, onFocusMember, onOpenQuestion, onGrantViolation }) => {
  const { t } = useTranslation();
  const [tasksExpanded, setTasksExpanded] = useState(false);

  const completedTasks = item.tasks.filter((tk) => tk.status === 'completed').length;
  const totalTasks = item.tasks.length;
  const time = formatActivityTime(item.updatedAt);
  const firstQuestion = item.questions[0];
  const firstViolation = item.violations[0];
  const hasVerification =
    item.verification.checkedCount > 0 ||
    item.verification.uncheckedCount > 0 ||
    Boolean(item.verification.latestPreview);

  return (
    <div
      className='rounded-8px border border-solid border-[color:var(--border-base)] bg-1 p-10px flex flex-col gap-8px'
      data-testid='delivery-card'
      data-delivery-key={item.key}
    >
      <div className='flex items-start gap-6px min-w-0'>
        {item.badge && (
          <Tag size='small' color='arcoblue' className='shrink-0 font-medium'>
            {item.badge}
          </Tag>
        )}
        <span className='text-13px font-medium text-[color:var(--color-text-1)] leading-snug break-words flex-1 min-w-0'>
          {item.title}
        </span>
        {item.confirmedAt ? (
          <Tooltip content={t('team.delivery.confirmedTooltip', { time: new Date(item.confirmedAt).toLocaleString() })}>
            <Tag size='small' color='green' className='shrink-0' data-testid='delivery-confirmed'>
              {t('team.delivery.confirmed')}
            </Tag>
          </Tooltip>
        ) : null}
        {item.reworkCycles > 0 && (
          <Tag
            size='small'
            color='orangered'
            className='shrink-0'
            icon={<Refresh theme='outline' size='11' fill='currentColor' />}
          >
            {t('team.delivery.reworkCount', { count: item.reworkCycles })}
          </Tag>
        )}
      </div>

      {item.owners.length > 0 && (
        <div className='flex flex-wrap items-center gap-4px'>
          {item.owners.map((owner) => {
            const cardLabel = owner.cardState
              ? t(`conversation.codebaseMemory.modules.states.${owner.cardState}`)
              : undefined;
            const tooltip = onFocusMember ? t('team.delivery.focusMemberTooltip', { name: owner.name }) : owner.name;
            return (
              <Tooltip key={owner.slotId} content={tooltip}>
                <Button
                  type='secondary'
                  size='mini'
                  className='!h-auto !py-2px !px-6px !rounded-6px max-w-full'
                  data-testid='delivery-owner-chip'
                  disabled={!onFocusMember}
                  onClick={() => onFocusMember?.(owner.slotId)}
                >
                  <span className='inline-flex items-center gap-4px max-w-full'>
                    <span
                      className='inline-block w-7px h-7px rounded-full shrink-0'
                      style={{ backgroundColor: owner.color }}
                    />
                    <span className='truncate max-w-120px text-12px text-[color:var(--color-text-1)]'>
                      {owner.name}
                    </span>
                    {owner.taskCount > 0 && (
                      <span className='text-11px text-[color:var(--color-text-3)] shrink-0'>
                        {owner.completedCount}/{owner.taskCount}
                      </span>
                    )}
                    {owner.cardState && cardLabel && (
                      <Tag size='small' color={CARD_STATE_COLOR[owner.cardState]} className='!m-0 !px-4px !text-10px'>
                        {cardLabel}
                      </Tag>
                    )}
                  </span>
                </Button>
              </Tooltip>
            );
          })}
        </div>
      )}

      {firstQuestion && (
        <div
          className='flex items-center gap-6px rounded-6px px-8px py-6px bg-2 border border-solid border-[color:var(--border-base)]'
          data-testid='delivery-question-callout'
        >
          <Help theme='outline' size='13' fill='currentColor' className='shrink-0 text-[color:var(--brand)]' />
          <span className='text-12px text-[color:var(--color-text-1)] truncate flex-1 min-w-0'>
            {firstQuestion.questions[0]?.question ?? firstQuestion.questions[0]?.header}
          </span>
          {onOpenQuestion && (
            <Button
              type='primary'
              size='mini'
              data-testid='delivery-answer-question'
              onClick={() => onOpenQuestion(firstQuestion)}
            >
              {t('team.question.barAction')}
            </Button>
          )}
        </div>
      )}

      {firstViolation && (
        <div
          className='flex items-center gap-6px rounded-6px px-8px py-6px bg-2 border border-solid border-[color:var(--border-base)]'
          data-testid='delivery-violation-callout'
        >
          <Shield theme='outline' size='13' fill='currentColor' className='shrink-0 text-danger-6' />
          <span
            className='text-11px text-[color:var(--color-text-1)] truncate flex-1 min-w-0'
            title={firstViolation.path}
          >
            {t('team.delivery.violationBlocked', { path: firstViolation.path })}
          </span>
          {onGrantViolation && canGrantViolation(firstViolation.reason) && (
            <Button
              type='outline'
              size='mini'
              data-testid='delivery-grant-violation'
              onClick={() => onGrantViolation(firstViolation)}
            >
              {t('team.governance.grantOnce')}
            </Button>
          )}
        </div>
      )}

      {(item.resourceLocks.length > 0 || item.filesChanged.length > 0) && (
        <div className='flex flex-wrap items-center gap-4px' data-testid='delivery-metadata-tags'>
          {item.resourceLocks.map((lock) => (
            <Tag
              key={lock}
              size='small'
              color='orange'
              icon={<Lock theme='outline' size='10' fill='currentColor' />}
              data-testid='delivery-resource-lock'
            >
              {lock}
            </Tag>
          ))}
          {item.filesChanged.length > 0 && (
            <Tag size='small' color='gray' data-testid='delivery-files-changed'>
              {t('team.delivery.filesChanged', { count: item.filesChanged.length })}
            </Tag>
          )}
        </div>
      )}

      {hasVerification && (
        <div
          className='flex flex-col gap-4px rounded-6px px-8px py-6px bg-2 text-12px text-[color:var(--color-text-2)]'
          data-testid='delivery-verification-summary'
        >
          <div className='flex flex-wrap items-center gap-6px'>
            <CheckOne theme='outline' size='12' fill='currentColor' className='shrink-0 text-[color:var(--brand)]' />
            <span className='font-medium text-[color:var(--color-text-1)]'>{t('team.delivery.verificationLabel')}</span>
            {item.verification.checkedCount > 0 && (
              <Tag size='small' color='green'>
                {t('team.delivery.checkedCount', { count: item.verification.checkedCount })}
              </Tag>
            )}
            {item.verification.uncheckedCount > 0 && (
              <Tag size='small' color='orangered'>
                {t('team.delivery.uncheckedCount', { count: item.verification.uncheckedCount })}
              </Tag>
            )}
            {item.verification.verifierSlotId && onFocusMember && (
              <Button
                type='text'
                size='mini'
                className='!ms-auto !px-4px !h-18px !text-11px'
                data-testid='delivery-focus-verifier'
                onClick={() => onFocusMember(item.verification.verifierSlotId!)}
              >
                {t('team.delivery.viewVerifier')}
              </Button>
            )}
          </div>
          {item.verification.latestPreview && (
            <div className='text-11px text-[color:var(--color-text-2)] break-words line-clamp-2'>
              {item.verification.latestPreview}
            </div>
          )}
        </div>
      )}

      {tasksExpanded && totalTasks > 0 && (
        <div className='flex flex-col gap-4px border-t border-solid border-[color:var(--border-base)] pt-6px'>
          {item.tasks.map((task) => (
            <div key={task.id} className='flex items-center gap-6px text-12px min-w-0' data-testid='delivery-subtask'>
              <ListView
                theme='outline'
                size='11'
                fill='currentColor'
                className='shrink-0 text-[color:var(--color-text-3)]'
              />
              <span className='truncate flex-1 min-w-0 text-[color:var(--color-text-2)]' title={task.subject}>
                {task.subject}
              </span>
              <Tag size='small' color={TASK_STATUS_COLOR[task.status] ?? 'gray'} className='shrink-0'>
                {t(`team.activity.status.${task.status}`, { defaultValue: task.status })}
              </Tag>
            </div>
          ))}
        </div>
      )}

      <div className='flex items-center gap-8px text-11px text-[color:var(--color-text-3)]'>
        {totalTasks > 0 && (
          <Button
            type='text'
            size='mini'
            className='!px-2px !h-20px !text-11px'
            data-testid='delivery-toggle-tasks'
            onClick={() => setTasksExpanded((prev) => !prev)}
          >
            <span className='inline-flex items-center gap-3px'>
              {tasksExpanded ? (
                <Up theme='outline' size='11' fill='currentColor' />
              ) : (
                <Down theme='outline' size='11' fill='currentColor' />
              )}
              {t('team.delivery.taskProgress', { done: completedTasks, total: totalTasks })}
            </span>
          </Button>
        )}
        {time.label && (
          <span className='ms-auto shrink-0' title={time.full}>
            {time.label}
          </span>
        )}
      </div>
    </div>
  );
};

export default DeliveryCard;
