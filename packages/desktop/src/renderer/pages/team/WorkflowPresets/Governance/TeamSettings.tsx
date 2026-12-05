/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useRef, useState } from 'react';
import { InputNumber, Message, Switch } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { TeamGuardrails } from '@/common/types/team/governance';
import SettingsPageWrapper from '@renderer/pages/settings/components/SettingsPageWrapper';
import PreferenceRow from '@/renderer/components/settings/SettingsModal/contents/SystemModalContent/PreferenceRow';
import AionScrollArea from '@/renderer/components/base/AionScrollArea';
import { useSettingsViewMode } from '@/renderer/components/settings/SettingsModal/settingsViewContext';
import { useTeamDefaults } from './useTeamDefaults';

type LimitKey = 'max_concurrent_workers' | 'max_rework_cycles' | 'max_steps_per_turn' | 'token_budget';

/** An empty or non-positive box means "no limit". */
const toLimit = (value: number | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : null;

/**
 * Settings → AI Core → Team: the guardrails every new team starts with. A running team keeps
 * its own copy, changed from the team page. Nothing here limits how long a turn may run.
 */
const TeamSettings: React.FC = () => {
  const { t } = useTranslation();
  const isPageMode = useSettingsViewMode() === 'page';
  const { defaults, loading, save } = useTeamDefaults();
  // The values being saved, shown until the save settles so the boxes do not jump back.
  const [pending, setPending] = useState<TeamGuardrails | null>(null);
  const saveSeq = useRef(0);
  const shown = { ...defaults, ...pending };

  const update = useCallback(
    (patch: Partial<TeamGuardrails>) => {
      const next = { ...defaults, ...pending, ...patch };
      const seq = ++saveSeq.current;
      setPending(next);
      save(next)
        .catch((error: unknown) => {
          Message.error(
            t('team.defaultsPanel.saveFailed', { message: error instanceof Error ? error.message : String(error) })
          );
        })
        .finally(() => {
          if (saveSeq.current === seq) setPending(null);
        });
    },
    [defaults, pending, save, t]
  );

  const limitBox = (key: LimitKey, max: number) => (
    <InputNumber
      className='w-160px'
      min={1}
      max={max}
      precision={0}
      disabled={loading}
      value={typeof shown[key] === 'number' ? (shown[key] as number) : undefined}
      placeholder={t('team.governance.unlimited')}
      onChange={(value: number | undefined) => update({ [key]: toLimit(value) })}
      data-testid={`team-settings-${key}`}
    />
  );

  const rows = [
    {
      key: 'writeScope',
      label: t('team.governance.writeScopeLabel'),
      description: t('team.governance.writeScopeHint'),
      component: (
        <Switch
          checked={shown.enforce_write_scope !== false}
          disabled={loading}
          onChange={(checked: boolean) => update({ enforce_write_scope: checked })}
          data-testid='team-settings-write-scope'
        />
      ),
    },
    {
      key: 'confirmation',
      label: t('team.governance.confirmationLabel'),
      description: t('team.governance.confirmationHint'),
      component: (
        <Switch
          checked={shown.require_requirement_confirmation === true}
          disabled={loading}
          onChange={(checked: boolean) => update({ require_requirement_confirmation: checked })}
          data-testid='team-settings-confirmation'
        />
      ),
    },
    {
      key: 'concurrency',
      label: t('team.governance.fields.maxConcurrentWorkers'),
      description: t('team.defaultsPanel.concurrencyHint'),
      component: limitBox('max_concurrent_workers', 20),
    },
    {
      key: 'rework',
      label: t('team.governance.fields.maxReworkCycles'),
      description: t('team.defaultsPanel.reworkHint'),
      component: limitBox('max_rework_cycles', 20),
    },
    {
      key: 'steps',
      label: t('team.governance.fields.maxStepsPerTurn'),
      description: t('team.defaultsPanel.stepsHint'),
      component: limitBox('max_steps_per_turn', 10_000),
    },
    {
      key: 'tokens',
      label: t('team.governance.fields.tokenBudget'),
      description: t('team.defaultsPanel.tokensHint'),
      component: limitBox('token_budget', 1_000_000_000),
    },
    {
      key: 'pingPong',
      label: t('team.defaultsPanel.pingPongLabel'),
      description: t('team.defaultsPanel.pingPongHint'),
      component: (
        <Switch
          checked={shown.ping_pong_watchdog === true}
          disabled={loading}
          onChange={(checked: boolean) => update({ ping_pong_watchdog: checked })}
          data-testid='team-settings-ping-pong'
        />
      ),
    },
  ];

  return (
    <SettingsPageWrapper>
      <AionScrollArea className='flex-1 min-h-0 pb-16px' disableOverflow={isPageMode}>
        <div className='space-y-16px' data-testid='team-settings-panel'>
          <div className='px-[12px] md:px-[32px] py-16px bg-2 rd-16px space-y-12px'>
            <p className='m-0 text-13px leading-20px text-t-secondary'>{t('team.defaultsPanel.intro')}</p>
            <div className='w-full flex flex-col divide-y divide-border-2'>
              {rows.map((row) => (
                <PreferenceRow key={row.key} label={row.label} description={row.description}>
                  {row.component}
                </PreferenceRow>
              ))}
            </div>
          </div>
        </div>
      </AionScrollArea>
    </SettingsPageWrapper>
  );
};

export default TeamSettings;
