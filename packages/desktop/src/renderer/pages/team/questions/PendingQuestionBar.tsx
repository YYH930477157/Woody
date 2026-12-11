/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { Button } from '@arco-design/web-react';
import { Help } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { TeamQuestionCard } from './TeamQuestionCard';
import { useTeamQuestionContext } from './TeamQuestionContext';

/**
 * Anchored directly above a member's SendBox while that member waits for the user's answer.
 * Renders the compact paged TeamQuestionCard inline (zero overlap with messages above),
 * or collapses into a single slim reopen bar when postponed ("answer later").
 */
const PendingQuestionBar: React.FC<{ slot_id: string; active?: boolean }> = ({ slot_id, active = true }) => {
  const { t } = useTranslation();
  const context = useTeamQuestionContext();
  const registerInlineHost = context?.registerInlineHost;

  useEffect(() => {
    if (!registerInlineHost || !active) return undefined;
    return registerInlineHost(slot_id);
  }, [registerInlineHost, slot_id, active]);

  const question = context?.questions.find((candidate) => candidate.slot_id === slot_id);
  if (!context || !question) return null;

  const isExpanded = active && !context.isPostponed(question.id);
  if (isExpanded) {
    return (
      <div className='w-full px-8px' data-testid='team-pending-question-bar'>
        <TeamQuestionCard key={question.id} context={context} question={question} />
      </div>
    );
  }

  const first = question.questions[0]?.question ?? '';
  return (
    <div className='relative z-1 mb--12px px-8px pt-8px pb-12px' data-testid='team-pending-question-bar'>
      <div
        className='flex items-center gap-8px rd-t-18px border b-solid px-12px py-8px'
        style={{
          borderColor: 'rgb(var(--primary-3))',
          background: 'color-mix(in srgb, rgb(var(--primary-1)) 70%, var(--color-bg-1))',
        }}
      >
        <Help theme='outline' size='14' fill='rgb(var(--primary-6))' className='shrink-0' />
        <span className='flex-1 min-w-0 truncate text-12px text-t-primary' title={first}>
          {t('team.question.barText', { name: context.nameOf(slot_id), question: first })}
        </span>
        <Button
          size='mini'
          type='primary'
          onClick={() => context.reopen(question)}
          data-testid='team-pending-question-open'
        >
          {t('team.question.barAction')}
        </Button>
      </div>
    </div>
  );
};

export default PendingQuestionBar;
