/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Badge, Button, InputNumber, Message, Modal, Switch, Tag, Tooltip } from '@arco-design/web-react';
import { Shield } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import type { TeamGuardrails, TeamMemberWritePolicy } from '@/common/types/team/governance';
import type { ITeamSlotWork, TeamAssistant } from '@/common/types/team/teamTypes';
import type { TeamGovernanceState } from './useTeamGovernance';

type Props = {
  assistants: TeamAssistant[];
  colorOf: (slotId: string | undefined) => string;
  slotWorkBySlot: Record<string, ITeamSlotWork | undefined>;
  governance: TeamGovernanceState;
  visible: boolean;
  onVisibleChange: (visible: boolean) => void;
  disabled?: boolean;
};

function policyBadgeColor(policy: TeamMemberWritePolicy | undefined): 'red' | 'arcoblue' | 'gray' {
  if (!policy || policy.mode === 'unrestricted') return 'gray';
  return policy.mode === 'readonly' ? 'red' : 'arcoblue';
}

/**
 * Header trigger and settings modal for inspecting per-member write-scope policies
 * and adjusting team FinOps / circuit-breaker guardrails live.
 */
const TeamGovernanceControl: React.FC<Props> = ({
  assistants,
  colorOf,
  slotWorkBySlot,
  governance,
  visible,
  onVisibleChange,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<TeamGuardrails>(governance.guardrails);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) setDraft(governance.guardrails);
  }, [governance.guardrails, visible]);

  const alertCount =
    governance.violations.length + governance.guardrailAlerts.length + governance.watchdogAlerts.length;

  const handleSave = async () => {
    setSaving(true);
    try {
      await governance.updateGuardrails(draft);
      Message.success(t('team.governance.saved'));
      onVisibleChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Tooltip content={t('team.governance.headerAction')} mini>
        <Badge count={alertCount} dot={alertCount > 0} offset={[-2, 4]}>
          <Button
            type='text'
            size='small'
            disabled={disabled}
            icon={<Shield theme='outline' size='16' fill='currentColor' />}
            aria-label={t('team.governance.headerAction')}
            data-testid='team-governance-entry'
            onClick={() => onVisibleChange(true)}
          />
        </Badge>
      </Tooltip>

      <Modal
        visible={visible}
        title={t('team.governance.modalTitle')}
        okText={t('common.save')}
        cancelText={t('common.cancel')}
        confirmLoading={saving}
        onOk={() => void handleSave()}
        onCancel={() => onVisibleChange(false)}
        unmountOnExit
        style={{ width: 560, maxWidth: 'calc(100vw - 32px)' }}
      >
        <div className='flex flex-col gap-16px' data-testid='team-governance-modal'>
          <section className='flex flex-col gap-10px'>
            <div className='text-13px font-600 text-t-primary'>{t('team.governance.guardrailsTitle')}</div>

            <div className='flex items-center justify-between gap-12px rounded-8px border border-border-2 bg-fill-1 px-12px py-8px'>
              <div className='flex flex-col gap-2px min-w-0'>
                <span className='text-13px text-t-primary'>{t('team.governance.writeScopeLabel')}</span>
                <span className='text-11px text-t-tertiary'>{t('team.governance.writeScopeHint')}</span>
              </div>
              <Switch
                size='small'
                checked={draft.enforce_write_scope === true}
                data-testid='governance-modal-write-scope'
                onChange={(checked) => setDraft((prev) => ({ ...prev, enforce_write_scope: checked }))}
              />
            </div>

            <div className='flex items-center justify-between gap-12px rounded-8px border border-border-2 bg-fill-1 px-12px py-8px'>
              <div className='flex flex-col gap-2px min-w-0'>
                <span className='text-13px text-t-primary'>{t('team.governance.confirmationLabel')}</span>
                <span className='text-11px text-t-tertiary'>{t('team.governance.confirmationHint')}</span>
              </div>
              <Switch
                size='small'
                checked={draft.require_requirement_confirmation === true}
                data-testid='governance-modal-confirmation'
                onChange={(checked) => setDraft((prev) => ({ ...prev, require_requirement_confirmation: checked }))}
              />
            </div>

            <div className='flex items-center justify-between gap-12px rounded-8px border border-border-2 bg-fill-1 px-12px py-8px'>
              <div className='flex flex-col gap-2px min-w-0'>
                <span className='text-13px text-t-primary'>{t('team.defaultsPanel.pingPongLabel')}</span>
                <span className='text-11px text-t-tertiary'>{t('team.defaultsPanel.pingPongHint')}</span>
              </div>
              <Switch
                size='small'
                checked={draft.ping_pong_watchdog === true}
                data-testid='governance-modal-ping-pong'
                onChange={(checked) => setDraft((prev) => ({ ...prev, ping_pong_watchdog: checked }))}
              />
            </div>

            <div className='grid grid-cols-2 gap-12px'>
              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>{t('team.governance.fields.maxStepsPerTurn')}</span>
                <InputNumber
                  size='small'
                  min={1}
                  max={500}
                  placeholder={t('team.governance.unlimited')}
                  value={draft.max_steps_per_turn ?? undefined}
                  data-testid='governance-modal-steps'
                  onChange={(val) =>
                    setDraft((prev) => ({
                      ...prev,
                      max_steps_per_turn: typeof val === 'number' && val > 0 ? Math.round(val) : null,
                    }))
                  }
                />
              </div>

              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>{t('team.governance.fields.maxReworkCycles')}</span>
                <InputNumber
                  size='small'
                  min={1}
                  max={10}
                  placeholder={t('team.governance.unlimited')}
                  value={draft.max_rework_cycles ?? undefined}
                  data-testid='governance-modal-rework'
                  onChange={(val) =>
                    setDraft((prev) => ({
                      ...prev,
                      max_rework_cycles: typeof val === 'number' && val > 0 ? Math.round(val) : null,
                    }))
                  }
                />
              </div>

              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>{t('team.governance.fields.maxConcurrentWorkers')}</span>
                <InputNumber
                  size='small'
                  min={1}
                  max={12}
                  placeholder={t('team.governance.unlimited')}
                  value={draft.max_concurrent_workers ?? undefined}
                  data-testid='governance-modal-concurrency'
                  onChange={(val) =>
                    setDraft((prev) => ({
                      ...prev,
                      max_concurrent_workers: typeof val === 'number' && val > 0 ? Math.round(val) : null,
                    }))
                  }
                />
              </div>

              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>{t('team.governance.fields.tokenBudget')}</span>
                <InputNumber
                  size='small'
                  min={1}
                  step={50000}
                  placeholder={t('team.governance.unlimited')}
                  value={draft.token_budget ?? undefined}
                  data-testid='governance-modal-tokens'
                  onChange={(val) =>
                    setDraft((prev) => ({
                      ...prev,
                      token_budget: typeof val === 'number' && val > 0 ? Math.round(val) : null,
                    }))
                  }
                />
              </div>
            </div>
          </section>

          <section className='flex flex-col gap-8px'>
            <div className='flex items-center justify-between'>
              <span className='text-13px font-600 text-t-primary'>{t('team.governance.memberPoliciesTitle')}</span>
              {governance.totalSessionTokens > 0 && (
                <span className='text-11px text-t-tertiary'>
                  {t('team.governance.sessionTokens', { tokens: governance.totalSessionTokens.toLocaleString() })}
                </span>
              )}
            </div>
            <div className='flex max-h-220px flex-col gap-6px overflow-y-auto'>
              {assistants.map((assistant) => {
                const policy = governance.policyBySlot.get(assistant.slot_id);
                const mode = policy?.mode ?? 'unrestricted';
                const work = slotWorkBySlot[assistant.slot_id];
                const tokens = (work?.session_input_tokens ?? 0) + (work?.session_output_tokens ?? 0);
                const pathsPreview =
                  policy?.mode === 'scoped'
                    ? policy.writable_paths.join(', ') || t('team.governance.unownedOnly')
                    : policy?.mode === 'readonly' && policy.auxiliary_writable_paths?.length
                      ? policy.auxiliary_writable_paths.join(', ')
                      : undefined;

                return (
                  <div
                    key={assistant.slot_id}
                    data-testid={`governance-member-policy-${assistant.slot_id}`}
                    className='flex flex-col gap-4px rounded-6px border border-border-2 bg-fill-1 px-10px py-6px'
                  >
                    <div className='flex items-center gap-6px'>
                      <span
                        className='inline-block w-8px h-8px rounded-full shrink-0'
                        style={{ backgroundColor: colorOf(assistant.slot_id) }}
                      />
                      <span className='text-12px font-500 text-t-primary truncate flex-1'>
                        {assistant.assistant_name}
                      </span>
                      {tokens > 0 && (
                        <span className='text-11px text-t-tertiary'>
                          {t('team.governance.memberTokens', { tokens: tokens.toLocaleString() })}
                        </span>
                      )}
                      <Tag size='small' color={policyBadgeColor(policy)}>
                        {t(`team.governance.policyMode.${mode}`)}
                      </Tag>
                    </div>
                    {pathsPreview && (
                      <div className='text-11px text-t-tertiary truncate' title={pathsPreview}>
                        {pathsPreview}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </Modal>
    </>
  );
};

export default TeamGovernanceControl;
