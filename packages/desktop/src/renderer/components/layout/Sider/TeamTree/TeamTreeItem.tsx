/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Dropdown, Menu, Spin } from '@arco-design/web-react';
import { EditOne, FolderClose, MoreOne, Pushpin, Right } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { ITeamSlotWork, TTeam } from '@/common/types/team/teamTypes';
import { useTeamMemberColors } from '@renderer/pages/team/identity/useTeamMemberColors';
import { sortMembersLeaderFirst } from './memberState';
import TeamMemberRow from './TeamMemberRow';
import styles from './TeamTree.module.css';

export type TeamMenuAction = 'pin' | 'rename' | 'archive';

type TeamTreeItemProps = {
  team: TTeam;
  isActive: boolean;
  isExpanded: boolean;
  isPinned: boolean;
  isRunning: boolean;
  isMobile: boolean;
  needsYouCount: number;
  questionSlotIds: ReadonlySet<string>;
  slotWorkMap: ReadonlyMap<string, ITeamSlotWork>;
  activeMemberSlotId: string | null;
  nowMs: number;
  onToggleExpand: (teamId: string) => void;
  onSelectTeam: (teamId: string) => void;
  onSelectMember: (teamId: string, slotId: string) => void;
  onMenuAction: (teamId: string, action: TeamMenuAction) => void;
};

/**
 * One workbench team node in the sidebar tree, wrapping its header row and expanded member rows.
 * Renders as a bordered quiet card when matching the active `/team/:id` route.
 */
const TeamTreeItem: React.FC<TeamTreeItemProps> = ({
  team,
  isActive,
  isExpanded,
  isPinned,
  isRunning,
  isMobile,
  needsYouCount,
  questionSlotIds,
  slotWorkMap,
  activeMemberSlotId,
  nowMs,
  onToggleExpand,
  onSelectTeam,
  onSelectMember,
  onMenuAction,
}) => {
  const { t } = useTranslation();
  const [menuVisible, setMenuVisible] = useState(false);

  const sortedMembers = useMemo(() => sortMembersLeaderFirst(team.assistants), [team.assistants]);
  const { colorOf } = useTeamMemberColors(team.id, team.assistants);

  return (
    <div
      data-testid={`team-card-${team.id}`}
      data-active={String(isActive)}
      data-pinned={String(isPinned)}
      className={classNames(
        'flex flex-col rd-8px p-4px border border-solid transition-colors',
        isActive ? 'bg-1 border-[var(--border-base)] shadow-none' : 'border-transparent'
      )}
    >
      <div
        role='button'
        tabIndex={0}
        data-testid={`team-row-${team.id}`}
        className='group/team-row h-32px px-4px rd-6px flex items-center gap-4px cursor-pointer min-w-0 transition-colors select-none hover:bg-fill-2'
        onClick={() => onSelectTeam(team.id)}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelectTeam(team.id);
          }
        }}
      >
        <Button
          type='text'
          size='mini'
          data-testid={`team-expand-toggle-${team.id}`}
          aria-label={isExpanded ? t('team.sider.collapseMembers') : t('team.sider.expandMembers')}
          aria-expanded={isExpanded}
          className='!size-20px !min-w-0 !p-0 !rd-4px shrink-0 !flex items-center justify-center !text-t-tertiary hover:!text-t-primary hover:!bg-fill-2'
          icon={
            <Right
              theme='outline'
              size='12'
              fill='currentColor'
              className={classNames('block leading-none transition-transform duration-150', {
                'rotate-90': isExpanded,
              })}
              style={{ lineHeight: 0 }}
            />
          }
          onClick={(event) => {
            event.stopPropagation();
            onToggleExpand(team.id);
          }}
        />

        <span title={team.name} className='flex-1 min-w-0 truncate text-13px font-500 text-t-primary leading-none'>
          {team.name}
        </span>

        {needsYouCount > 0 ? (
          <span
            data-testid={`team-needs-you-${team.id}`}
            className={classNames(
              'shrink-0 inline-flex items-center h-20px px-8px rd-full text-11px font-500 leading-none text-warning tabular-nums whitespace-nowrap',
              styles.needsYouPill
            )}
          >
            {t('team.sider.needsYouCount', { count: needsYouCount })}
          </span>
        ) : isRunning ? (
          <span
            data-testid={`team-spinner-${team.id}`}
            className={classNames('shrink-0 flex items-center justify-center text-primary', styles.runningSpinner)}
          >
            <Spin size={12} />
          </span>
        ) : null}

        <div
          className={classNames('shrink-0 items-center justify-end', {
            flex: isMobile || menuVisible,
            'hidden group-hover/team-row:flex': !isMobile && !menuVisible,
          })}
          onClick={(event) => event.stopPropagation()}
        >
          <Dropdown
            droplist={
              <Menu
                onClickMenuItem={(key) => {
                  setMenuVisible(false);
                  if (key === 'pin' || key === 'rename' || key === 'archive') {
                    onMenuAction(team.id, key);
                  }
                }}
              >
                <Menu.Item key='pin'>
                  <div className='flex items-center gap-8px'>
                    <Pushpin theme='outline' size='14' />
                    <span>{isPinned ? t('team.sider.unpin') : t('team.sider.pin')}</span>
                  </div>
                </Menu.Item>
                <Menu.Item key='rename'>
                  <div className='flex items-center gap-8px'>
                    <EditOne theme='outline' size='14' />
                    <span>{t('team.sider.rename')}</span>
                  </div>
                </Menu.Item>
                <Menu.Item key='archive'>
                  <div className='flex items-center gap-8px'>
                    <FolderClose theme='outline' size='14' />
                    <span>{t('team.sider.archive')}</span>
                  </div>
                </Menu.Item>
              </Menu>
            }
            trigger='click'
            position='br'
            popupVisible={menuVisible}
            onVisibleChange={setMenuVisible}
            getPopupContainer={() => document.body}
            unmountOnExit={false}
          >
            <Button
              type='text'
              size='mini'
              data-testid={`team-menu-trigger-${team.id}`}
              aria-label={t('team.sider.moreActions')}
              className='!size-20px !min-w-0 !p-0 !rd-4px !flex items-center justify-center !text-t-secondary hover:!text-t-primary hover:!bg-fill-2'
              icon={<MoreOne theme='outline' size='14' fill='currentColor' className='block leading-none' />}
              onClick={(event) => {
                event.stopPropagation();
                setMenuVisible((visible) => !visible);
              }}
            />
          </Dropdown>
        </div>
      </div>

      {isExpanded && sortedMembers.length > 0 && (
        <div className='flex flex-col mt-4px' data-testid={`team-members-${team.id}`}>
          {sortedMembers.map((member) => (
            <TeamMemberRow
              key={member.slot_id}
              teamId={team.id}
              assistant={member}
              color={colorOf(member.slot_id)}
              slotWork={slotWorkMap.get(member.slot_id)}
              hasOpenQuestion={questionSlotIds.has(member.slot_id)}
              nowMs={nowMs}
              isSelected={isActive && activeMemberSlotId === member.slot_id}
              onSelect={onSelectMember}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export default TeamTreeItem;
