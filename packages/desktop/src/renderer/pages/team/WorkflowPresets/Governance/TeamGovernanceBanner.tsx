/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Message, Tag } from '@arco-design/web-react';
import { Edit, Lock, Pause, Shield } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import {
  canGrantViolation,
  type ITeamGuardrailEvent,
  type ITeamPolicyViolationEvent,
} from '@/common/types/team/governance';
import type { ITeamWatchdogAlertEvent } from '@/common/types/team/orchestration';
import type { TeamGovernanceState } from './useTeamGovernance';

type Props = {
  governance: TeamGovernanceState;
  nameOf: (slotId: string) => string;
  onOpenSettings?: () => void;
};

/**
 * Calm, zero-noise top banner shown only when a write-scope violation or FinOps
 * guardrail warning/trip requires user attention.
 */
const TeamGovernanceBanner: React.FC<Props> = ({ governance, nameOf, onOpenSettings }) => {
  const { t } = useTranslation();
  const [busyId, setBusyId] = useState<string | null>(null);

  const latestViolation: ITeamPolicyViolationEvent | undefined = governance.violations[0];
  const latestWatchdog: ITeamWatchdogAlertEvent | undefined = governance.watchdogAlerts[0];
  const latestAlert: ITeamGuardrailEvent | undefined = governance.guardrailAlerts[0];
  const totalCount =
    governance.violations.length + governance.watchdogAlerts.length + governance.guardrailAlerts.length;

  if (!latestViolation && !latestWatchdog && !latestAlert) return null;

  const handleGrant = async (violation: ITeamPolicyViolationEvent) => {
    setBusyId(violation.id);
    try {
      const ok = await governance.grantWriteAccess(violation);
      if (ok) Message.success(t('team.governance.grantSuccess', { path: violation.path }));
      else Message.error(t('team.governance.grantFailed'));
    } finally {
      setBusyId(null);
    }
  };

  const handlePause = async (alert: ITeamGuardrailEvent) => {
    if (!alert.slot_id) return;
    setBusyId(alert.id);
    try {
      const ok = await governance.pauseSlot(alert.slot_id);
      if (ok) {
        Message.success(t('team.governance.pausedSuccess', { name: nameOf(alert.slot_id) }));
        governance.dismissGuardrailAlert(alert.id);
      } else {
        Message.error(t('team.governance.pausedFailed'));
      }
    } finally {
      setBusyId(null);
    }
  };

  if (latestViolation?.allowed) {
    const text = t('team.governance.crossOwnerEdit', {
      name: nameOf(latestViolation.slot_id),
      path: latestViolation.path,
      owner: latestViolation.actual_owner?.name ?? '',
    });
    return (
      <div
        data-testid='team-governance-banner'
        data-kind='cross-owner-edit'
        className='flex flex-wrap items-center gap-8px px-12px py-6px border-b border-solid border-[color:var(--border-base)] bg-2 text-12px'
      >
        <Edit theme='outline' size='13' fill='currentColor' className='shrink-0 text-t-secondary' />
        <span className='flex-1 min-w-0 truncate text-t-primary' title={text}>
          {text}
        </span>
        {totalCount > 1 && onOpenSettings && (
          <Button type='text' size='mini' onClick={onOpenSettings}>
            <Tag size='small' color='gray'>
              +{totalCount - 1}
            </Tag>
          </Button>
        )}
        <Button
          size='mini'
          type='text'
          className='shrink-0'
          data-testid='governance-dismiss-violation'
          onClick={() => governance.dismissViolation(latestViolation.id)}
        >
          {t('team.governance.dismiss')}
        </Button>
      </div>
    );
  }

  if (latestViolation) {
    const memberName = nameOf(latestViolation.slot_id);
    const ownerHint =
      latestViolation.reason === 'evaluation_only'
        ? t('team.governance.violationEvaluationOnly', { name: memberName, path: latestViolation.path })
        : latestViolation.reason === 'task_required'
          ? t('team.governance.violationTaskRequired', { name: memberName, path: latestViolation.path })
          : latestViolation.actual_owner?.name
            ? t('team.governance.violationWithOwner', {
                name: memberName,
                path: latestViolation.path,
                owner: latestViolation.actual_owner.name,
              })
            : t('team.governance.violationGeneric', {
                name: memberName,
                path: latestViolation.path,
              });

    return (
      <div
        data-testid='team-governance-banner'
        data-kind='violation'
        className='flex flex-wrap items-center gap-8px px-12px py-6px border-b border-solid border-[color:var(--border-base)] bg-2 text-12px'
      >
        <Lock theme='outline' size='13' fill='currentColor' className='shrink-0 text-danger-6' />
        <span className='flex-1 min-w-0 truncate text-t-primary' title={ownerHint}>
          {ownerHint}
        </span>
        {totalCount > 1 && onOpenSettings && (
          <Button type='text' size='mini' onClick={onOpenSettings}>
            <Tag size='small' color='orangered'>
              +{totalCount - 1}
            </Tag>
          </Button>
        )}
        <div className='flex items-center gap-6px shrink-0'>
          {canGrantViolation(latestViolation.reason) && (
            <Button
              size='mini'
              type='outline'
              loading={busyId === latestViolation.id}
              data-testid='governance-grant-write'
              onClick={() => void handleGrant(latestViolation)}
            >
              {t('team.governance.grantOnce')}
            </Button>
          )}
          <Button
            size='mini'
            type='text'
            data-testid='governance-dismiss-violation'
            onClick={() => governance.dismissViolation(latestViolation.id)}
          >
            {t('team.governance.dismiss')}
          </Button>
        </div>
      </div>
    );
  }

  if (latestWatchdog) {
    const primaryName = nameOf(latestWatchdog.slot_id);
    const peerName = latestWatchdog.peer_slot_id ? nameOf(latestWatchdog.peer_slot_id) : undefined;
    const watchdogText =
      latestWatchdog.kind === 'ping_pong'
        ? t('team.governance.watchdogPingPong', {
            name: primaryName,
            peer: peerName ?? t('team.governance.teamScope'),
            count: latestWatchdog.count,
          })
        : t('team.governance.watchdogIdlePolling', {
            name: primaryName,
            count: latestWatchdog.count,
          });

    const handlePauseWatchdog = async () => {
      setBusyId(latestWatchdog.id);
      try {
        const ok = await governance.pauseSlot(latestWatchdog.slot_id);
        if (ok) {
          Message.success(t('team.governance.pausedSuccess', { name: primaryName }));
          governance.dismissWatchdogAlert(latestWatchdog.id);
        } else {
          Message.error(t('team.governance.pausedFailed'));
        }
      } finally {
        setBusyId(null);
      }
    };

    return (
      <div
        data-testid='team-governance-banner'
        data-kind='watchdog'
        data-watchdog-kind={latestWatchdog.kind}
        className='flex flex-wrap items-center gap-8px px-12px py-6px border-b border-solid border-[color:var(--border-base)] bg-2 text-12px'
      >
        <Shield theme='outline' size='13' fill='currentColor' className='shrink-0 text-warning' />
        <span className='flex-1 min-w-0 truncate text-t-primary' title={watchdogText}>
          {watchdogText}
        </span>
        {latestWatchdog.paused && (
          <Tag size='small' color='orangered'>
            {t('team.governance.autoPaused')}
          </Tag>
        )}
        {totalCount > 1 && onOpenSettings && (
          <Button type='text' size='mini' onClick={onOpenSettings}>
            <Tag size='small' color='gray'>
              +{totalCount - 1}
            </Tag>
          </Button>
        )}
        <div className='flex items-center gap-6px shrink-0'>
          {!latestWatchdog.paused && (
            <Button
              size='mini'
              status='warning'
              loading={busyId === latestWatchdog.id}
              icon={<Pause theme='outline' size='11' fill='currentColor' />}
              data-testid='governance-pause-watchdog'
              onClick={() => void handlePauseWatchdog()}
            >
              {t('team.governance.pauseMember')}
            </Button>
          )}
          <Button
            size='mini'
            type='text'
            data-testid='governance-dismiss-watchdog'
            onClick={() => governance.dismissWatchdogAlert(latestWatchdog.id)}
          >
            {t('team.governance.dismiss')}
          </Button>
        </div>
      </div>
    );
  }

  if (!latestAlert) return null;

  const subjectName = latestAlert.slot_id ? nameOf(latestAlert.slot_id) : t('team.governance.teamScope');
  const isTripped = latestAlert.level === 'tripped';
  const summary =
    latestAlert.metric === 'turn_steps'
      ? t(isTripped ? 'team.governance.alertStepsTripped' : 'team.governance.alertStepsWarning', {
          name: subjectName,
          current: latestAlert.current,
          limit: latestAlert.limit,
        })
      : latestAlert.metric === 'token_budget'
        ? t(isTripped ? 'team.governance.alertTokensTripped' : 'team.governance.alertTokensWarning', {
            current: latestAlert.current.toLocaleString(),
            limit: latestAlert.limit.toLocaleString(),
          })
        : t('team.governance.alertReworkTripped', {
            current: latestAlert.current,
            limit: latestAlert.limit,
          });

  return (
    <div
      data-testid='team-governance-banner'
      data-kind='guardrail'
      data-level={latestAlert.level}
      className='flex flex-wrap items-center gap-8px px-12px py-6px border-b border-solid border-[color:var(--border-base)] bg-2 text-12px'
    >
      <Shield
        theme='outline'
        size='13'
        fill='currentColor'
        className={`shrink-0 ${isTripped ? 'text-danger-6' : 'text-warning'}`}
      />
      <span className='flex-1 min-w-0 truncate text-t-primary' title={summary}>
        {summary}
      </span>
      {latestAlert.paused && (
        <Tag size='small' color='orangered'>
          {t('team.governance.autoPaused')}
        </Tag>
      )}
      {totalCount > 1 && onOpenSettings && (
        <Button type='text' size='mini' onClick={onOpenSettings}>
          <Tag size='small' color='gray'>
            +{totalCount - 1}
          </Tag>
        </Button>
      )}
      <div className='flex items-center gap-6px shrink-0'>
        {latestAlert.slot_id && !latestAlert.paused && (
          <Button
            size='mini'
            status='warning'
            loading={busyId === latestAlert.id}
            icon={<Pause theme='outline' size='11' fill='currentColor' />}
            data-testid='governance-pause-slot'
            onClick={() => void handlePause(latestAlert)}
          >
            {t('team.governance.pauseMember')}
          </Button>
        )}
        <Button
          size='mini'
          type='text'
          data-testid='governance-dismiss-alert'
          onClick={() => governance.dismissGuardrailAlert(latestAlert.id)}
        >
          {t('team.governance.dismiss')}
        </Button>
      </div>
    </div>
  );
};

export default TeamGovernanceBanner;
