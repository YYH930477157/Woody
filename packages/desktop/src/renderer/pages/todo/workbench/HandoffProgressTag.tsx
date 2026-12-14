/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Tag, Tooltip } from '@arco-design/web-react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { HandoffProgress } from './handoffProgress';

type TagTone = 'warning' | 'active' | 'done' | 'muted';

const TONE_COLOR: Record<TagTone, string> = {
  warning: 'orange',
  active: 'arcoblue',
  done: 'green',
  muted: 'gray',
};

function toneOf(progress: HandoffProgress): TagTone {
  switch (progress.kind) {
    case 'question':
      return 'warning';
    case 'waitingLead':
    case 'missing':
      return 'muted';
    case 'requirement':
      if (progress.stage === 'confirm' || progress.stage === 'accept') return 'warning';
      if (progress.stage === 'done') return 'done';
      return 'active';
  }
}

export type HandoffProgressTagProps = {
  progress: HandoffProgress;
  onOpen?: () => void;
  className?: string;
  testId?: string;
};

/**
 * Compact status tag showing where a handed-off todo stands in its team, with a tooltip and click
 * action to jump to the team or requirement card.
 */
export default function HandoffProgressTag({ progress, onOpen, className, testId }: HandoffProgressTagProps) {
  const { t } = useTranslation();
  const tone = toneOf(progress);
  const color = TONE_COLOR[tone];

  let label: string;
  let tooltip: string;

  switch (progress.kind) {
    case 'requirement': {
      const stageLabel =
        progress.stage === 'confirm'
          ? t('todo.workbench.progress.confirm')
          : progress.stage === 'accept'
            ? t('todo.workbench.progress.accept')
            : t(`team.overview.stage.${progress.stage}`);
      label =
        progress.total > 0
          ? t('todo.workbench.progress.requirementWithTasks', {
              key: progress.key,
              stage: stageLabel,
              done: progress.done,
              total: progress.total,
            })
          : t('todo.workbench.progress.requirement', { key: progress.key, stage: stageLabel });
      tooltip = progress.title
        ? t('todo.workbench.progress.tooltipRequirement', { key: progress.key, title: progress.title })
        : t('todo.workbench.progress.tooltipOpen', { label });
      break;
    }
    case 'question':
      label = t('todo.workbench.progress.question', { count: progress.count });
      tooltip = t('todo.workbench.progress.tooltipOpen', { label });
      break;
    case 'waitingLead':
      label = t('todo.workbench.progress.waitingLead');
      tooltip = t('todo.workbench.progress.tooltipOpen', { label });
      break;
    case 'missing':
      label = t('todo.workbench.progress.missing', { key: progress.key });
      tooltip = t('todo.workbench.progress.tooltipOpen', { label });
      break;
  }

  return (
    <Tooltip content={tooltip} mini>
      <span
        role={onOpen ? 'button' : undefined}
        tabIndex={onOpen ? 0 : undefined}
        data-testid={testId ?? 'handoff-progress-tag'}
        data-kind={progress.kind}
        data-stage={progress.kind === 'requirement' ? progress.stage : undefined}
        data-tone={tone}
        className={classNames('inline-flex shrink-0 max-w-full', onOpen && 'cursor-pointer', className)}
        onClick={
          onOpen
            ? (event) => {
                event.stopPropagation();
                onOpen();
              }
            : undefined
        }
        onKeyDown={
          onOpen
            ? (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  event.stopPropagation();
                  onOpen();
                }
              }
            : undefined
        }
      >
        <Tag size='small' color={color} className='max-w-full truncate'>
          {label}
        </Tag>
      </span>
    </Tooltip>
  );
}
