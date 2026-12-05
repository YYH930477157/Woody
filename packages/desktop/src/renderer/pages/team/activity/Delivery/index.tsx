/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type {
  ITeamMailboxMessage,
  ITeamPolicyViolationEvent,
  ITeamTaskItem,
  ITeamUserQuestion,
  TeamAssistant,
  TTeam,
} from '@/common/types/team/teamTypes';
import type { ActivitySortDirection } from '../activityTypes';
import { DELIVERY_STAGES, type DeliveryStage } from './deliveryGrouping';
import DeliveryCard from './DeliveryCard';
import DeliveryWorktreeStrip from './DeliveryWorktreeStrip';
import { useDeliveryBoard } from './useDeliveryBoard';

type Props = {
  team: TTeam;
  projectId?: string | null;
  tasks: ReadonlyArray<ITeamTaskItem>;
  messages: ReadonlyArray<ITeamMailboxMessage>;
  questions: ReadonlyArray<ITeamUserQuestion>;
  violations?: ReadonlyArray<ITeamPolicyViolationEvent>;
  assistants: ReadonlyArray<TeamAssistant>;
  colorOf: (slotId: string | undefined) => string;
  selectedMembers: ReadonlyArray<string>;
  sortDirection: ActivitySortDirection;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  onFocusMember?: (slotId: string) => void;
  onOpenQuestion?: (question: ITeamUserQuestion) => void;
  onGrantViolation?: (violation: ITeamPolicyViolationEvent) => void;
};

const STAGE_DOT_CLASS: Record<DeliveryStage, string> = {
  planning: 'bg-[color:var(--color-text-3)]',
  implementing: 'bg-[color:var(--brand)]',
  verifying: 'bg-[rgb(var(--arcoblue-6))]',
  blocked: 'bg-[rgb(var(--orangered-6))]',
  done: 'bg-[rgb(var(--green-6))]',
};

/**
 * Requirement-centric delivery board (Vibe Kanban style): organizes team work
 * across 5 lifecycle columns (planning → implementing → verifying → blocked → done)
 * and mounts the isolated Git worktree merge strip when applicable.
 */
const DeliveryBoardView: React.FC<Props> = ({
  team,
  projectId,
  tasks,
  messages,
  questions,
  violations,
  assistants,
  colorOf,
  selectedMembers,
  sortDirection,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onFocusMember,
  onOpenQuestion,
  onGrantViolation,
}) => {
  const { t } = useTranslation();
  const { itemsByStage } = useDeliveryBoard({
    teamId: team.id,
    workspace: team.workspace,
    tasks,
    messages,
    questions,
    violations,
    assistants,
    colorOf,
    selectedMembers,
    sortDirection,
  });

  return (
    <div className='flex flex-col h-full w-full min-w-0' data-testid='delivery-board'>
      <DeliveryWorktreeStrip workspaceMode={team.workspace_mode} projectId={projectId} />

      <div className='flex flex-1 min-h-0 gap-8px overflow-auto p-8px'>
        {DELIVERY_STAGES.map((stage) => {
          const stageItems = itemsByStage.get(stage) ?? [];
          return (
            <div
              key={stage}
              className='flex flex-col shrink-0 w-296px h-full rounded-8px bg-2 border border-solid border-[color:var(--border-base)]'
              data-testid='delivery-stage-column'
              data-stage={stage}
            >
              <div className='flex items-center gap-6px px-10px py-8px border-b border-solid border-[color:var(--border-base)]'>
                <span className={`inline-block w-8px h-8px rounded-full shrink-0 ${STAGE_DOT_CLASS[stage]}`} />
                <span className='truncate text-12px font-medium text-[color:var(--color-text-1)]'>
                  {t(`team.delivery.stage.${stage}`)}
                </span>
                <span className='ms-auto text-11px text-[color:var(--color-text-3)]'>{stageItems.length}</span>
              </div>

              <div className='flex-1 overflow-auto flex flex-col gap-8px p-8px'>
                {stageItems.length === 0 ? (
                  <div className='text-12px text-[color:var(--color-text-3)] text-center py-12px'>
                    {t('team.delivery.emptyStage')}
                  </div>
                ) : (
                  stageItems.map((item) => (
                    <DeliveryCard
                      key={item.key}
                      item={item}
                      onFocusMember={onFocusMember}
                      onOpenQuestion={onOpenQuestion}
                      onGrantViolation={onGrantViolation}
                    />
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>

      {hasMore && onLoadMore && (
        <div className='flex items-center justify-center py-6px border-t border-solid border-[color:var(--border-base)] bg-2'>
          {isLoadingMore ? (
            <Spin size={16} />
          ) : (
            <Button type='text' size='mini' data-testid='delivery-load-more' onClick={onLoadMore}>
              {t('team.delivery.loadMore')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
};

export default DeliveryBoardView;
