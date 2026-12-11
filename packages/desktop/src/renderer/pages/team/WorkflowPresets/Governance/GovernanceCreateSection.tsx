/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Link, Tag } from '@arco-design/web-react';
import { SettingTwo, Shield } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import type { TeamGuardrails } from '@/common/types/team/governance';

type Props = {
  guardrails: TeamGuardrails;
  disabled: boolean;
  /** Leaves the dialog for Settings → Team, where the defaults are edited. */
  onOpenSettings?: () => void;
};

/**
 * One read-only line in Module Experts team creation: the defaults from Settings → Team that
 * the new team will start with, and a link to change them there.
 */
const GovernanceCreateSection: React.FC<Props> = ({ guardrails, disabled, onOpenSettings }) => {
  const { t } = useTranslation();
  const enforceWriteScope = guardrails.enforce_write_scope !== false;

  return (
    <div
      data-testid='team-experts-governance'
      className='flex flex-wrap items-center gap-6px rounded-8px border border-border-2 bg-fill-1 px-12px py-8px'
    >
      <span className='inline-flex items-center gap-4px text-12px text-t-secondary'>
        <Shield theme='outline' size='13' fill='currentColor' className='text-[color:var(--brand)]' />
        {t('team.defaultsPanel.createSummary')}
      </span>
      <Tag size='small' color={enforceWriteScope ? 'green' : 'gray'} data-testid='team-experts-write-scope-tag'>
        {t(enforceWriteScope ? 'team.defaultsPanel.writeScopeOn' : 'team.defaultsPanel.writeScopeOff')}
      </Tag>
      {typeof guardrails.max_concurrent_workers === 'number' && (
        <Tag size='small' color='gray'>
          {t('team.governance.summaryConcurrency', { workers: guardrails.max_concurrent_workers })}
        </Tag>
      )}
      {typeof guardrails.max_rework_cycles === 'number' && (
        <Tag size='small' color='gray'>
          {t('team.governance.summaryRework', { cycles: guardrails.max_rework_cycles })}
        </Tag>
      )}
      {typeof guardrails.max_steps_per_turn === 'number' && (
        <Tag size='small' color='gray'>
          {t('team.governance.summarySteps', { steps: guardrails.max_steps_per_turn })}
        </Tag>
      )}
      {typeof guardrails.token_budget === 'number' && (
        <Tag size='small' color='arcoblue'>
          {t('team.governance.summaryTokens', { tokens: guardrails.token_budget.toLocaleString() })}
        </Tag>
      )}
      {guardrails.ping_pong_watchdog === true && (
        <Tag size='small' color='gray' data-testid='team-experts-ping-pong-tag'>
          {t('team.defaultsPanel.pingPongOn')}
        </Tag>
      )}
      {onOpenSettings && (
        <Link
          className='ms-4px text-12px'
          icon={<SettingTwo theme='outline' size='12' fill='currentColor' />}
          disabled={disabled}
          data-testid='team-experts-open-team-settings'
          onClick={onOpenSettings}
        >
          {t('team.defaultsPanel.openSettings')}
        </Link>
      )}
    </div>
  );
};

export default GovernanceCreateSection;
