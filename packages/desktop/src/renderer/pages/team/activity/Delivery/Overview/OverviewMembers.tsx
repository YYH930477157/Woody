/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Tag, Tooltip } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { ITeamSlotWork, ITeamTaskItem, ITeamUserQuestion, TeamAssistant } from '@/common/types/team/teamTypes';
import { extractTaskRequirementKeys, stripRequirementPrefix } from '../deliveryGrouping';
import {
  ACTIVITY_WINDOW_MS,
  currentTask,
  memberActivity,
  taskActivityKind,
  type ActivityKind,
  type TurnSpan,
} from './overviewModel';

/** Bar colors per activity kind: theme tokens, so they follow light and dark mode. */
export const ACTIVITY_CLASS: Record<ActivityKind, string> = {
  plan: 'bg-aou-5',
  evaluate: 'bg-aou-3',
  implement: 'bg-aou-8',
  check: 'bg-primary-6',
  user: 'bg-warning-6',
};

const ACTIVITY_KINDS: readonly ActivityKind[] = ['plan', 'evaluate', 'implement', 'check', 'user'];

type MemberState = 'working' | 'idle' | 'waiting' | 'queued' | 'paused' | 'error';

const STATE_COLOR: Record<MemberState, string> = {
  working: 'arcoblue',
  idle: 'gray',
  waiting: 'orange',
  queued: 'cyan',
  paused: 'gray',
  error: 'red',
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

/** One row per member: what it does now and, on a bar, what it did in the last half hour. */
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
    <section className='flex flex-col gap-8px' data-testid='overview-members'>
      <div className='flex items-center gap-12px'>
        <span className='text-14px font-500 text-t-primary'>{t('team.overview.members.title')}</span>
        <span className='text-12px text-t-secondary'>{t('team.overview.members.window')}</span>
        <div className='ml-auto flex items-center gap-10px'>
          {ACTIVITY_KINDS.map((kind) => (
            <span key={kind} className='flex items-center gap-4px text-12px text-t-secondary'>
              <span className={`inline-block w-10px h-10px rd-2px ${ACTIVITY_CLASS[kind]}`} />
              {t(`team.overview.kind.${kind}`)}
            </span>
          ))}
        </div>
      </div>
      {assistants.map((assistant) => {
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
            className='grid items-center gap-12px rd-8px b-1 b-solid b-b-base px-12px py-8px'
            style={{ gridTemplateColumns: 'minmax(160px, 220px) minmax(160px, 1fr) minmax(200px, 2fr) auto' }}
            data-testid='overview-member'
            data-slot-id={slotId}
          >
            <div className='flex items-center gap-8px min-w-0'>
              <span
                className='inline-flex w-24px h-24px shrink-0 items-center justify-center rd-full text-12px text-white'
                style={{ backgroundColor: colorOf(slotId) }}
              >
                {assistant.assistant_name.slice(0, 1)}
              </span>
              <span className='truncate text-13px text-t-primary'>{assistant.assistant_name}</span>
              <Tag size='small' color={STATE_COLOR[state]}>
                {t(`team.overview.memberState.${state}`)}
              </Tag>
            </div>
            <div className='flex flex-col min-w-0'>
              {doing ? (
                <>
                  <span className='truncate text-13px text-t-primary' title={doing}>
                    {doing}
                  </span>
                  {sub && <span className='text-12px text-t-secondary'>{sub}</span>}
                </>
              ) : (
                <span className='truncate text-13px text-t-secondary'>{sub || '—'}</span>
              )}
            </div>
            <div className='relative h-10px rd-2px bg-fill-2 overflow-hidden' data-testid='overview-member-bar'>
              {segments.map((segment, index) => (
                <Tooltip key={index} content={t(`team.overview.kind.${segment.kind}`)}>
                  <span
                    className={`absolute top-0 bottom-0 ${ACTIVITY_CLASS[segment.kind]}`}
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
            <Button size='mini' onClick={() => onOpenMember(slotId)}>
              {t('team.overview.members.open')}
            </Button>
          </div>
        );
      })}
    </section>
  );
};

export default OverviewMembers;
