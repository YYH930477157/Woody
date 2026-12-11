/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Message } from '@arco-design/web-react';
import { Time } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { advanceLeadOnboarding } from './leadOnboarding';
import { useLeadOnboardingSnapshot } from './useLeadOnboarding';

/**
 * Above the dispatcher's send box while its business onboarding waits for the experts: shows
 * how many have finished learning and lets the user start the dispatcher without waiting.
 */
const LeadOnboardingBar: React.FC<{ team_id: string; slot_id: string }> = ({ team_id, slot_id }) => {
  const { t } = useTranslation();
  const { records, learning } = useLeadOnboardingSnapshot();
  const [starting, setStarting] = useState(false);
  const record = records[team_id];
  if (!record || record.lead_slot_id !== slot_id) return null;

  const total = record.experts.length;
  const done = total - (learning[team_id]?.length ?? total);
  const startNow = async () => {
    setStarting(true);
    const outcome = await advanceLeadOnboarding(team_id, true);
    if (outcome === 'failed') Message.error(t('team.experts.leadOnboardStartFailed'));
    setStarting(false);
  };

  return (
    <div className='relative z-1 mb--12px px-8px pt-8px pb-12px' data-testid='team-lead-onboarding-bar'>
      <div
        className='flex items-center gap-8px rd-t-18px border b-solid px-12px py-8px'
        style={{
          borderColor: 'color-mix(in srgb, var(--color-border-2) 56%, transparent)',
          background: 'color-mix(in srgb, var(--color-fill-1) 84%, var(--color-bg-1))',
        }}
      >
        <Time theme='outline' size='14' fill='currentColor' className='shrink-0 text-t-secondary' />
        <span className='flex-1 min-w-0 truncate text-12px text-t-secondary'>
          {t('team.experts.leadOnboardWaiting', { done, total })}
        </span>
        <Button
          size='mini'
          type='secondary'
          loading={starting}
          onClick={() => void startNow()}
          data-testid='team-lead-onboarding-start'
        >
          {t('team.experts.leadOnboardStartNow')}
        </Button>
      </div>
    </div>
  );
};

export default LeadOnboardingBar;
