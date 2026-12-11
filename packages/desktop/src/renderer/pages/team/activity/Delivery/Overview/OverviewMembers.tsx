/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { ITeamSlotWork, ITeamTaskItem, ITeamUserQuestion, TeamAssistant } from '@/common/types/team/teamTypes';
import MemberAvatar from '@renderer/pages/team/identity/MemberAvatar';
import { resolveAssistantAvatar } from '@renderer/utils/model/assistantAvatar';
import { extractTaskRequirementKeys, stripRequirementPrefix } from '../deliveryGrouping';
import {
  ACTIVITY_WINDOW_MS,
  currentTask,
  memberActivity,
  taskActivityKind,
  type ActivityKind,
  type TurnSpan,
} from './overviewModel';
import styles from './TeamOverview.module.css';

/** Bar colors per activity kind: theme tokens, so they follow light and dark mode. */
export const ACTIVITY_CLASS: Record<ActivityKind, string> = {
  plan: 'bg-aou-5',
  evaluate: 'bg-aou-3',
  implement: 'bg-primary',
  check: 'bg-success',
  user: 'bg-warning',
};

const ACTIVITY_KINDS: readonly ActivityKind[] = ['plan', 'evaluate', 'implement', 'check', 'user'];

type MemberState = 'working' | 'idle' | 'waiting' | 'queued' | 'paused' | 'error';

const STATE_TEXT_CLASS: Record<MemberState, string> = {
  working: 'text-primary font-500',
  idle: 'text-t-tertiary',
  waiting: 'text-warning font-500',
  queued: 'text-t-secondary',
  paused: 'text-t-tertiary',
  error: 'text-danger font-500',
};

function memberState(work: ITeamSlotWork | undefined, asksUser: boolean): MemberState {
  if (asksUser) return 'waiting';
  if (!work) return 'idle';
  if (work.blocked_reason === 'runtime_failed') return 'error';
  if (work.state === 'running' || work.state === 'starting') return 'working';
  if (work.state === 'queued') return 'queued';
  if (work.state === 'paused') return 'paused';
  return 'idle';
}

type Props = {
  assistants: ReadonlyArray<TeamAssistant>;
  colorOf: (slotId: string) => string;
  isVerifier: (slotId: string) => boolean;
  slotWorkBySlot: Readonly<Record<string, ITeamSlotWork>>;
  tasks: ReadonlyArray<ITeamTaskItem>;
  questions: ReadonlyArray<ITeamUserQuestion>;
  turnsBySlot: ReadonlyMap<string, ReadonlyArray<TurnSpan>>;
  now: number;
  onOpenMember: (slotId: string) => void;
};

/** One flat hairline-divided table of members, their current work, and a 30-minute activity timeline. */
const OverviewMembers: React.FC<Props> = ({
  assistants,
  colorOf,
  isVerifier,
  slotWorkBySlot,
  tasks,
  questions,
  turnsBySlot,
  now,
  onOpenMember,
}) => {
  const { t } = useTranslation();
  const from = now - ACTIVITY_WINDOW_MS;
  const percent = (ms: number) => ((ms - from) / ACTIVITY_WINDOW_MS) * 100;

  return (
    <section className={classNames('flex flex-col gap-8px', styles.membersContainer)} data-testid='overview-members'>
      <div className='flex flex-wrap items-center gap-x-12px gap-y-4px'>
        <span className='text-14px font-600 text-t-primary'>{t('team.overview.members.title')}</span>
        <span className='text-12px text-t-tertiary'>{t('team.overview.members.window')}</span>
        <div className='ms-auto flex flex-wrap items-center gap-x-10px gap-y-4px'>
          {ACTIVITY_KINDS.map((kind) => (
            <span key={kind} className='inline-flex items-center gap-5px text-12px text-t-tertiary'>
              <span className={classNames('inline-block size-8px rd-2px', ACTIVITY_CLASS[kind])} />
              {t(`team.overview.kind.${kind}`)}
            </span>
          ))}
        </div>
      </div>

      <div className='rd-6px border border-solid border-[var(--border-base)] bg-base overflow-hidden'>
        {/* Shared time ruler when container is wide */}
        <div
          className={classNames(
            styles.membersRuler,
            'px-12px py-6px bg-1 border-b border-solid border-[var(--border-base)] text-11px text-t-tertiary'
          )}
        >
          <span>{t('team.overview.members.title')}</span>
          <span />
          <div className='flex items-center justify-between tabular-nums'>
            <span>-30m</span>
            <span>-20m</span>
            <span>-10m</span>
            <span className='text-t-secondary font-500'>{t('team.overview.members.now')}</span>
          </div>
          <span />
        </div>

        {assistants.map((assistant, rowIndex) => {
          const slotId = assistant.slot_id;
          const isLead = assistant.role === 'leader';
          const verifier = isVerifier(slotId);
          const work = slotWorkBySlot[slotId];
          const asksUser = questions.some((question) => question.slot_id === slotId);
          const state = memberState(work, asksUser);
          const segments = memberActivity({
            slotId,
            isLead,
            isVerifier: verifier,
            tasks,
            questions,
            turns: turnsBySlot.get(slotId) ?? [],
            now,
          });
          const task = isLead ? undefined : currentTask(slotId, tasks);
          const doing = task
            ? t('team.overview.doing.task', {
                kind: t(`team.overview.kind.${taskActivityKind(task, verifier)}`),
                key: extractTaskRequirementKeys(task).join(' '),
                title: stripRequirementPrefix(task.subject),
              })
            : state === 'working'
              ? t(isLead ? 'team.overview.doing.plan' : 'team.overview.doing.reply')
              : '';
          const lastEnd = segments.at(-1)?.end;
          const sub =
            state === 'working' && work?.active_turn_elapsed_ms
              ? t('team.overview.doing.runningFor', {
                  minutes: Math.max(1, Math.round(work.active_turn_elapsed_ms / 60_000)),
                })
              : state === 'idle' && lastEnd
                ? t('team.overview.doing.idleFor', { minutes: Math.max(1, Math.round((now - lastEnd) / 60_000)) })
                : '';
          return (
            <div
              key={slotId}
              className={classNames(
                styles.memberRow,
                'px-12px py-9px hover:bg-fill-1 transition-colors',
                rowIndex > 0 && 'border-t border-solid border-[var(--border-light)]'
              )}
              data-testid='overview-member'
              data-slot-id={slotId}
            >
              <div className='flex items-center gap-8px min-w-0'>
                {(() => {
                  const iconAvatar = assistant.icon ? resolveAssistantAvatar(assistant.icon) : undefined;
                  return (
                    <MemberAvatar
                      name={assistant.assistant_name}
                      assistantId={assistant.assistant_id}
                      color={colorOf(slotId)}
                      size={24}
                      imageSrc={iconAvatar?.kind === 'image' ? iconAvatar.value : undefined}
                      emoji={iconAvatar?.kind === 'emoji' ? iconAvatar.value : undefined}
                      overlay={
                        state === 'working' ? (
                          <i className='absolute -bottom-1px -right-1px block size-8px rd-full bg-success border border-solid border-[var(--bg-base)]' />
                        ) : undefined
                      }
                    />
                  );
                })()}
                <span className='truncate text-13px font-500 text-t-primary'>{assistant.assistant_name}</span>
                <span className={classNames('shrink-0 text-12px', STATE_TEXT_CLASS[state])}>
                  {t(`team.overview.memberState.${state}`)}
                </span>
              </div>

              <div className='flex items-baseline gap-8px min-w-0'>
                {doing ? (
                  <>
                    <span className='truncate text-12px text-t-primary' title={doing}>
                      {doing}
                    </span>
                    {sub && <span className='shrink-0 text-11px text-t-tertiary tabular-nums'>{sub}</span>}
                  </>
                ) : (
                  <span className='truncate text-12px text-t-tertiary'>{sub || '—'}</span>
                )}
              </div>

              <div className={classNames('flex flex-col gap-4px min-w-0', styles.memberTimeline)}>
                <div
                  className={classNames('relative h-8px rd-3px bg-fill-2 overflow-hidden', styles.timelineGrid)}
                  data-testid='overview-member-bar'
                >
                  {segments.map((segment, index) => (
                    <Tooltip key={index} content={t(`team.overview.kind.${segment.kind}`)} mini>
                      <span
                        className={classNames('absolute top-0 bottom-0 rd-2px', ACTIVITY_CLASS[segment.kind])}
                        data-kind={segment.kind}
                        style={{
                          // Short stretches stay visible: at least 4px, kept inside the bar.
                          left: `min(${percent(segment.start)}%, calc(100% - 4px))`,
                          width: `max(4px, ${percent(segment.end) - percent(segment.start)}%)`,
                        }}
                      />
                    </Tooltip>
                  ))}
                </div>
                <div className={classNames(styles.mobileScale, 'text-11px text-t-tertiary tabular-nums')}>
                  <span>-30m</span>
                  <span>-15m</span>
                  <span>{t('team.overview.members.now')}</span>
                </div>
              </div>

              <div className={classNames('flex justify-end', styles.memberAction)}>
                <Button size='mini' type='outline' onClick={() => onOpenMember(slotId)}>
                  {t('team.overview.members.open')}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};

export default OverviewMembers;
