/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What tells the user where the manual is, what comes next, and what the numbers mean. */

import React from 'react';
import { Tag, Tooltip } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Check } from '@renderer/components/icons';
import type { ManualState, ManualView } from '@/common/types/todo/manualRun';
import { MANUAL_K, manualError } from './useManualRun';

export type Shown = NonNullable<ManualState['drive']>['state'] | 'draft' | 'idle';

export const isChecked = ({ placed, checked }: ManualView): boolean => placed && checked.done === checked.total;

/** What the state means to the user: a manual can also be in work without Woody handing it out. */
export function shownState({ run, drive }: ManualState): Shown {
  if (drive?.state === 'running') return 'running';
  // A new manual that could not be planned: the one before it is still there, but not what the user asked for.
  if (drive?.step?.kind === 'plan' && ['stopped', 'stuck', 'failed'].includes(drive.state)) return drive.state;
  if (run?.built) return run.built.draft ? 'draft' : 'done';
  if (run && !run.decided && isChecked(run)) return 'waiting';
  return drive && drive.state !== 'waiting' && drive.state !== 'done' ? drive.state : 'idle';
}

const STEPS = ['check', 'decide', 'write', 'finish'] as const;

/** Check, decide, write, done: the one in work is marked, with how far it is. */
export function ManualSteps({ state: { run, drive }, shown }: { state: ManualState; shown: Shown }) {
  const { t } = useTranslation();
  const text = (key: string, values?: Record<string, number>) => t(`${MANUAL_K}.steps.${key}`, values);
  const planning = !run || drive?.step?.kind === 'plan';
  const checked = !planning && isChecked(run);
  const at = !checked ? 0 : run.built ? 3 : run.decided ? 2 : 1;
  const notes: Record<(typeof STEPS)[number], string> = {
    check: planning ? text('planning') : text('count', run.checked),
    decide: !checked
      ? ''
      : run.undecided > 0
        ? text('undecided', { count: run.undecided })
        : run.decided
          ? text('decided')
          : '',
    write: !checked || !run.decided ? '' : text('count', run.written),
    finish: !planning && run.built?.draft ? t(`${MANUAL_K}.state.draft`) : '',
  };
  return (
    <ol className='m-0 p-0 list-none flex' data-testid='manual-run-steps'>
      {STEPS.map((step, index) => {
        const done = index < at || shown === 'done';
        const now = index === at && !done;
        const mark = now
          ? shown === 'failed'
            ? 'bg-danger text-white'
            : 'bg-primary text-white'
          : done
            ? 'bg-primary-1 text-primary'
            : 'bg-fill-3 text-t-tertiary';
        const line = (reached: boolean, hidden: boolean) => (
          <span className={`flex-1 h-1px ${hidden ? '' : reached ? 'bg-primary' : 'bg-fill-3'}`} />
        );
        return (
          <li
            key={step}
            className='flex-1 min-w-0 flex flex-col items-center text-center'
            aria-current={now ? 'step' : undefined}
          >
            <span className='self-stretch flex items-center gap-6px'>
              {line(index <= at, index === 0)}
              <span className={`shrink-0 size-20px rd-full flex items-center justify-center text-12px ${mark}`}>
                {done ? <Check theme='outline' size='12' fill='currentColor' /> : index + 1}
              </span>
              {line(index < at, index === STEPS.length - 1)}
            </span>
            <span className={`mt-4px text-12px leading-18px ${now ? 'font-600 text-t-primary' : 'text-t-secondary'}`}>
              {text(step)}
            </span>
            <span className='text-12px leading-16px text-t-tertiary' data-testid={`manual-run-step-${step}`}>
              {notes[step]}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** One sentence: what is going on, or what the user does next. */
export function guidance(t: TFunction, { run, drive }: ManualState, shown: Shown): string {
  const next = (key: string, values?: Record<string, number>) => t(`${MANUAL_K}.next.${key}`, values);
  switch (shown) {
    case 'running':
      return next(drive?.step && ['plan', 'place', 'check'].includes(drive.step.kind) ? 'checking' : 'writing');
    case 'waiting':
      return run!.undecided > 0 ? next('waiting', { count: run!.undecided }) : next('waitingNone');
    case 'draft':
      return run!.undecided > 0 ? next('draft', { count: run!.undecided }) : next('draftOpen');
    case 'failed':
      if (!drive?.message) return next('failed');
      return drive.message.startsWith('manualRun.') ? manualError(t, new Error(drive.message)) : drive.message;
    default:
      return next(shown);
  }
}

const AGREE = ['match', 'absent'];

/** How many entries agree, and for those that do not, how and what becomes of them. */
export function ManualNumbers({ run }: { run: ManualView }) {
  const { t } = useTranslation();
  const text = (key: string, count: number, more?: Record<string, number>) =>
    t(`${MANUAL_K}.numbers.${key}`, { count, ...more });
  const verdicts = Object.entries(run.verdicts);
  const total = verdicts.reduce((sum, [verdict, count]) => sum + (verdict === 'extra' ? 0 : count), 0);
  if (total === 0) return null;
  const same = verdicts.reduce((sum, [verdict, count]) => sum + (AGREE.includes(verdict) ? count : 0), 0);
  const left = run.differences - run.undecided;
  const parts = [
    text('checked', total, { same, differ: total - same }),
    ...(run.verdicts.extra ? [text('extra', run.verdicts.extra)] : []),
    ...(run.undecided > 0 ? [text('undecided', run.undecided)] : []),
    ...(!run.decided && left > 0 ? [text('left_out', left)] : []),
  ];
  return (
    <div className='flex flex-col gap-6px'>
      <div className='text-12px leading-18px text-t-secondary' data-testid='manual-run-numbers'>
        {parts.join(t(`${MANUAL_K}.numbers.separator`))}
      </div>
      <div className='flex gap-6px flex-wrap' data-testid='manual-run-verdicts'>
        {verdicts
          .filter(([verdict]) => !AGREE.includes(verdict))
          .map(([verdict, count]) => (
            <Tooltip key={verdict} content={t(`team.workbench.docs.manualRun.kindHint.${verdict}`)} mini>
              <Tag size='small'>
                {t(`team.workbench.docs.manualRun.kind.${verdict}`)} {count}
              </Tag>
            </Tooltip>
          ))}
      </div>
    </div>
  );
}
