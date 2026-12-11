/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { ITeamSlotWork, TeamAssistant } from '@/common/types/team/teamTypes';
import MemberAvatar from '@renderer/pages/team/identity/MemberAvatar';
import { resolveAssistantAvatar } from '@renderer/utils/model/assistantAvatar';
import { resolveMemberState } from './memberState';

type TeamMemberRowProps = {
  teamId: string;
  assistant: TeamAssistant;
  color?: string;
  slotWork: ITeamSlotWork | undefined;
  hasOpenQuestion?: boolean;
  nowMs: number;
  isSelected: boolean;
  onSelect: (teamId: string, slotId: string) => void;
};

/** One member leaf row inside an expanded sidebar workbench team. */
const TeamMemberRow: React.FC<TeamMemberRowProps> = ({
  teamId,
  assistant,
  color,
  slotWork,
  hasOpenQuestion = false,
  nowMs,
  isSelected,
  onSelect,
}) => {
  const { t } = useTranslation();
  const state = resolveMemberState(assistant, slotWork, nowMs, hasOpenQuestion);
  const iconAvatar = assistant.icon ? resolveAssistantAvatar(assistant.icon) : undefined;

  let stateLabel: string | null = null;
  let stateClassName = '';
  if (state.kind === 'working') {
    stateLabel =
      state.elapsedMinutes !== null
        ? t('team.sider.memberState.workingElapsed', { minutes: state.elapsedMinutes })
        : t('team.sider.memberState.working');
    stateClassName = 'text-primary';
  } else if (state.kind === 'needs_you') {
    stateLabel = t('team.sider.memberState.needsYou');
    stateClassName = 'text-warning';
  } else if (state.kind === 'paused') {
    stateLabel = t('team.sider.memberState.paused');
    stateClassName = 'text-t-tertiary';
  } else if (state.kind === 'blocked') {
    stateLabel = t('team.sider.memberState.blocked');
    stateClassName = 'text-danger';
  }

  return (
    <div
      role='button'
      tabIndex={0}
      data-testid={`team-member-row-${teamId}-${assistant.slot_id}`}
      data-slot-id={assistant.slot_id}
      data-member-state={state.kind}
      className={classNames(
        'h-28px ps-24px pe-8px rd-6px flex items-center gap-8px cursor-pointer min-w-0 transition-colors select-none',
        isSelected ? 'bg-active' : 'hover:bg-fill-2'
      )}
      onClick={() => onSelect(teamId, assistant.slot_id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(teamId, assistant.slot_id);
        }
      }}
    >
      <MemberAvatar
        name={assistant.assistant_name}
        assistantId={assistant.assistant_id}
        color={color}
        size={16}
        imageSrc={iconAvatar?.kind === 'image' ? iconAvatar.value : undefined}
        emoji={iconAvatar?.kind === 'emoji' ? iconAvatar.value : undefined}
        ariaHidden
        testId={`team-member-initial-${teamId}-${assistant.slot_id}`}
      />
      <span
        title={assistant.assistant_name}
        className='flex-1 min-w-0 truncate text-12px font-500 text-t-primary leading-none'
      >
        {assistant.assistant_name}
      </span>
      {stateLabel && (
        <span
          data-testid={`team-member-state-${teamId}-${assistant.slot_id}`}
          className={classNames('shrink-0 text-11px leading-none tabular-nums whitespace-nowrap', stateClassName)}
        >
          {stateLabel}
        </span>
      )}
    </div>
  );
};

export default TeamMemberRow;
