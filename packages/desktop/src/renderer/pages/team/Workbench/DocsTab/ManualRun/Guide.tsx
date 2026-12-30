/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What tells the user where the manual is, what comes next, and what the numbers mean. */

import React from 'react';
import { Button, Tag, Tooltip } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Check } from '@renderer/components/icons';
import type { ManualDrive, ManualState, ManualView } from '@/common/types/todo/manualRun';
import { MANUAL_K, manualError } from './useManualRun';

export type Shown = NonNullable<ManualState['drive']>['state'] | 'draft' | 'idle';

export const isChecked = ({ placed, checked }: ManualView): boolean => placed && checked.done === checked.total;

/** The code is read through, or the manual planned: whatever is known of a manual is about the one before. */
const isEarly = (drive: ManualDrive | null): drive is ManualDrive =>
  drive?.step?.kind === 'plan' || (drive?.step?.kind === 'read' && drive.state !== 'done');

/** What the state means to the user: a manual can also be in work without Woody handing it out. */
export function shownState({ run, drive }: ManualState): Shown {
  if (drive?.state === 'running') return 'running';
  // A new manual that could not be planned: the one before it is still there, but not what the user asked for.
  if (isEarly(drive) && ['stopped', 'stuck', 'failed'].includes(drive.state)) return drive.state;
  if (run?.built) return run.built.draft ? 'draft' : 'done';
  return drive && drive.state !== 'done' ? drive.state : 'idle';
}

const STEPS = ['read', 'check', 'write', 'finish'] as const;

/** Read, check, write, done: the one in work is marked, with how far it is. */
export function ManualSteps({ state: { run, drive, overview }, shown }: { state: ManualState; shown: Shown }) {
  const { t } = useTranslation();
  const text = (key: string, values?: Record<string, number>) => t(`${MANUAL_K}.steps.${key}`, values);
  const reading = drive?.step?.kind === 'read';
  const planning = !run || reading || drive?.step?.kind === 'plan';
  const checked = !planning && isChecked(run);
  // A manual from before the code was read through has nothing to show for that.
  const steps = STEPS.filter((step) => step !== 'read' || reading || overview);
  const now: (typeof STEPS)[number] = reading ? 'read' : !checked ? 'check' : run.built ? 'finish' : 'write';
  const at = steps.indexOf(now);
  const notes: Record<(typeof STEPS)[number], string> = {
    read: reading && overview?.reading ? text('count', overview.reading) : '',
    check: reading ? '' : planning ? text('planning') : text('count', run.checked),
    write: checked ? text('count', run.written) : '',
    finish: !planning && run.built?.draft ? t(`${MANUAL_K}.state.draft`) : '',
  };
  return (
    <ol className='m-0 p-0 list-none flex' data-testid='manual-run-steps'>
      {steps.map((step, index) => {
        const done = index < at || shown === 'done';
        const isNow = index === at && !done;
        const mark = isNow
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
            aria-current={isNow ? 'step' : undefined}
          >
            <span className='self-stretch flex items-center gap-6px'>
              {line(index <= at, index === 0)}
              <span className={`shrink-0 size-20px rd-full flex items-center justify-center text-12px ${mark}`}>
                {done ? <Check theme='outline' size='12' fill='currentColor' /> : index + 1}
              </span>
              {line(index < at, index === steps.length - 1)}
            </span>
            <span className={`mt-4px text-12px leading-18px ${isNow ? 'font-600 text-t-primary' : 'text-t-secondary'}`}>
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

/** What one chat is at. Files of the code have no title, and what they are together has none of these. */
function stepText(t: TFunction, { kind, title, points, position, total }: NonNullable<ManualDrive['step']>): string {
  const name = title || (kind === 'read' ? (points[0] ?? '') : '');
  return t(`${MANUAL_K}.step.${kind === 'read' && !name ? 'reading' : kind}`, { title: name, position, total });
}

/** What each chat does. Several check the code at the same time, and every one can wait for the user. */
export function ManualLanes({ drive, onOpen }: { drive: ManualDrive; onOpen: (conversation_id: string) => void }) {
  const { t } = useTranslation();
  const isOne = drive.others.length === 0;
  return [drive, ...drive.others].map(({ id, step, conversation_id, approval, message }) => (
    <div key={id} className='flex flex-col gap-2px text-12px' data-testid='manual-run-lane'>
      <div className='flex items-center gap-6px min-w-0'>
        {step && (
          <span className='min-w-0 text-t-secondary break-words' data-testid='manual-run-step'>
            {stepText(t, step)}
          </span>
        )}
        {!isOne && conversation_id && (
          <Button size='mini' type='text' data-testid='manual-run-lane-chat' onClick={() => onOpen(conversation_id)}>
            {t(`${MANUAL_K}.openChat`)}
          </Button>
        )}
      </div>
      {approval && (
        <div className='text-warning' data-testid='manual-run-approval'>
          {t(`${MANUAL_K}.approval`)}
        </div>
      )}
      {message && (
        <div className='text-warning break-words' data-testid='manual-run-message'>
          {message.startsWith('manualRun.')
            ? manualError(t, new Error(message))
            : t(`${MANUAL_K}.retrying`, { message })}
        </div>
      )}
    </div>
  ));
}

/** One sentence: what is going on, or what the user does next. */
export function guidance(t: TFunction, { run, drive }: ManualState, shown: Shown): string {
  const next = (key: string, values?: Record<string, number>) => t(`${MANUAL_K}.next.${key}`, values);
  // While a manual is planned, `run` is the one before it: whether the new one has a list is not known here.
  const checking = !run || drive?.step?.kind === 'plan' ? 'planning' : run.list ? 'checking' : 'checkingCode';
  switch (shown) {
    case 'running':
      // Between two pieces there is no step for a moment.
      if (!drive?.step) return next(run && isChecked(run) ? 'writing' : checking);
      if (drive.step.kind === 'read') return next('reading');
      return next(['plan', 'place', 'check'].includes(drive.step.kind) ? checking : 'writing');
    case 'done':
      if (run!.fresh === 0) return next(run!.update ? (run!.list ? 'updated' : 'updatedCode') : 'done');
      return next(run!.update ? 'updatedLook' : 'doneLook', { count: run!.fresh });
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
  if (total === 0 && run.questions === 0) return null;
  const same = verdicts.reduce((sum, [verdict, count]) => sum + (AGREE.includes(verdict) ? count : 0), 0);
  const parts = [
    ...(total > 0 ? [text('checked', total, { same, differ: total - same })] : []),
    ...(run.verdicts.extra && run.list ? [text('extra', run.verdicts.extra)] : []),
    ...(run.questions > 0 ? [text('questions', run.questions)] : []),
  ];
  return (
    <div className='flex flex-col gap-6px'>
      <div className='text-12px leading-18px text-t-secondary' data-testid='manual-run-numbers'>
        {parts.join(t(`${MANUAL_K}.numbers.separator`))}
      </div>
      <div className='flex gap-6px flex-wrap' data-testid='manual-run-verdicts'>
        {verdicts
          .filter(([verdict]) => !AGREE.includes(verdict) && run.list)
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
