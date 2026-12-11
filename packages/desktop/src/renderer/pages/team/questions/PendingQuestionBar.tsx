/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button } from '@arco-design/web-react';
import { Help } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { useTeamQuestionContext } from './TeamQuestionContext';

/**
 * Above a member's send box while that member waits for the user's answer;
 * reopens the question dialog after "answer later".
 */
const PendingQuestionBar: React.FC<{ slot_id: string }> = ({ slot_id }) => {
  const { t } = useTranslation();
  const context = useTeamQuestionContext();
  const question = context?.questions.find((candidate) => candidate.slot_id === slot_id);
  if (!context || !question) return null;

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
