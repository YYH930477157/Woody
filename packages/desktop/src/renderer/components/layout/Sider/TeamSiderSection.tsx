/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Peoples, Plus, Right } from '@renderer/components/icons';
import { Button, Input, Message, Modal, Spin, Tooltip } from '@arco-design/web-react';
import classNames from 'classnames';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useSWRConfig } from 'swr';
import { useLayoutContext } from '@renderer/hooks/context/LayoutContext';
import { cleanupSiderTooltips } from '@renderer/utils/ui/siderTooltip';
import { blurActiveElement } from '@renderer/utils/ui/focus';
import { useTeamList } from '@renderer/pages/team/hooks/useTeamList';
import { useSiderTeamBadges } from '@renderer/pages/team/hooks/useSiderTeamBadges';
import TeamCreateModal from '@renderer/pages/team/components/TeamCreateModal';
import { keepOldNameAsAlias, WORKBENCH_SETTINGS_KEY } from '@renderer/pages/todo/workbench/useWorkbenches';
import { ipcBridge } from '@/common';
import {
  buildMemberHref,
  extractActiveMemberSlotId,
  extractActiveTeamId,
  TeamTreeItem,
  useSiderTeamQuestions,
  useTeamExpandedIds,
} from './TeamTree';
import type { TeamMenuAction } from './TeamTree';
import teamTreeStyles from './TeamTree/TeamTree.module.css';
import { useSiderTeamRunState } from './useSiderTeamRunning';

const TEAM_PINNED_KEY = 'team-pinned-ids';
const ELAPSED_TICK_MS = 30_000;

type SiderTooltipProps = React.ComponentProps<typeof Tooltip>;

type TeamSiderSectionProps = {
  collapsed: boolean;
  pathname: string;
  search?: string;
  siderTooltipProps: Partial<SiderTooltipProps>;
  onSessionClick?: () => void;
};

const TeamSiderSection: React.FC<TeamSiderSectionProps> = ({
  collapsed,
  pathname,
  search = '',
  siderTooltipProps,
  onSessionClick,
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const layout = useLayoutContext();
  const isMobile = layout?.isMobile ?? false;
  const { teams, mutate: refreshTeams } = useTeamList();
  const teamBadgeCounts = useSiderTeamBadges(teams);
  const { getTeamQuestions } = useSiderTeamQuestions(teams);
  const { isTeamRunning, getTeamSlotWork } = useSiderTeamRunState(teams);
  const { mutate: globalMutate } = useSWRConfig();

  const activeTeamId = useMemo(() => extractActiveTeamId(pathname), [pathname]);
  const activeMemberSlotId = useMemo(() => extractActiveMemberSlotId(search), [search]);
  const { isTeamExpanded, toggleTeamExpanded } = useTeamExpandedIds(activeTeamId);

  const [createTeamVisible, setCreateTeamVisible] = useState(false);
  // Expanded unless the user collapsed it: a never-set key (new browser profile) must not hide existing teams.
  const [expanded, setExpanded] = useState<boolean>(() => localStorage.getItem('team-section-expanded') !== 'false');
  useEffect(() => {
    localStorage.setItem('team-section-expanded', String(expanded));
  }, [expanded]);

  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(TEAM_PINNED_KEY) ?? '[]') as string[];
    } catch {
      return [];
    }
  });

  const togglePin = useCallback((id: string) => {
    setPinnedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      localStorage.setItem(TEAM_PINNED_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const [renameVisible, setRenameVisible] = useState(false);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameName, setRenameName] = useState('');
  const [renameLoading, setRenameLoading] = useState(false);

  const handleRenameConfirm = useCallback(async () => {
    if (!renameId || !renameName.trim()) return;
    setRenameLoading(true);
    const oldName = teams.find((team) => team.id === renameId)?.name ?? '';
    try {
      await ipcBridge.team.renameTeam.invoke({ id: renameId, name: renameName.trim() });
      // The workbench keeps the todos filed under its old name.
      await keepOldNameAsAlias(renameId, oldName, renameName.trim())
        .then(() => globalMutate(WORKBENCH_SETTINGS_KEY))
        .catch((error: unknown) => console.error('[Workbench] keeping the old name failed:', error));
      await refreshTeams();
      await globalMutate(`team/${renameId}`);
      Message.success(t('team.sider.renameSuccess'));
      setRenameVisible(false);
      setRenameId(null);
      setRenameName('');
    } catch (err) {
      console.error('Failed to rename team:', err);
      Message.error(t('team.sider.rename'));
    } finally {
      setRenameLoading(false);
    }
  }, [globalMutate, refreshTeams, renameId, renameName, t, teams]);

  const sortedTeams = useMemo(() => {
    const pinned = teams.filter((team) => pinnedIds.includes(team.id));
    const unpinned = teams.filter((team) => !pinnedIds.includes(team.id));
    return [...pinned, ...unpinned];
  }, [teams, pinnedIds]);

  // Keep elapsed-minute labels fresh locally only while an expanded member has a live turn timer.
  const hasActiveTimedMember = useMemo(() => {
    if (collapsed || !expanded) return false;
    return sortedTeams.some((team) => {
      if (!isTeamExpanded(team.id)) return false;
      const slotWorkMap = getTeamSlotWork(team.id);
      const teamQuestions = getTeamQuestions(team.id);
      return team.assistants.some((assistant) => {
        if ((assistant.pending_confirmations ?? 0) > 0 || teamQuestions.slotIds.has(assistant.slot_id)) return false;
        const work = slotWorkMap.get(assistant.slot_id);
        return (
          work !== undefined &&
          (work.state === 'running' || work.state === 'starting' || work.state === 'queued') &&
          work.active_turn_started_at_ms !== null
        );
      });
    });
  }, [collapsed, expanded, getTeamQuestions, getTeamSlotWork, isTeamExpanded, sortedTeams]);

  const [, setClockTick] = useState(0);
  useEffect(() => {
    if (!hasActiveTimedMember) return;
    const timer = window.setInterval(() => {
      setClockTick((tick) => tick + 1);
    }, ELAPSED_TICK_MS);
    return () => window.clearInterval(timer);
  }, [hasActiveTimedMember]);
  const nowMs = Date.now();

  const handleTeamClick = useCallback(
    (team_id: string) => {
      cleanupSiderTooltips();
      blurActiveElement();
      Promise.resolve(navigate(`/team/${team_id}`)).catch(console.error);
      if (onSessionClick) onSessionClick();
    },
    [navigate, onSessionClick]
  );

  const handleMemberClick = useCallback(
    (team_id: string, slot_id: string) => {
      cleanupSiderTooltips();
      blurActiveElement();
      Promise.resolve(navigate(buildMemberHref(team_id, slot_id))).catch(console.error);
      if (onSessionClick) onSessionClick();
    },
    [navigate, onSessionClick]
  );

  // Archive-first: teams are archived (not hard-deleted) from the sider. The
  // backend team list excludes archived rows, so the refresh drops it here;
  // the archive page in Settings picks it up for restore or permanent delete.
  const handleArchiveTeam = useCallback(
    async (team_id: string) => {
      try {
        await ipcBridge.sidebar.archive.invoke({ item_type: 'team', item_id: team_id });
        await refreshTeams();
        Message.success(t('team.sider.archiveSuccess'));
        if (window.location.hash.includes(`/team/${team_id}`)) {
          window.location.hash = '#/';
        }
      } catch (err) {
        console.error('Failed to archive team:', err);
        Message.error(t('team.sider.archiveFailed'));
      }
    },
    [refreshTeams, t]
  );

  const handleTeamMenuAction = useCallback(
    (team_id: string, action: TeamMenuAction) => {
      if (action === 'pin') {
        togglePin(team_id);
      } else if (action === 'rename') {
        const target = teams.find((team) => team.id === team_id);
        if (!target) return;
        setRenameId(target.id);
        setRenameName(target.name);
        setRenameVisible(true);
      } else if (action === 'archive') {
        void handleArchiveTeam(team_id);
      }
    },
    [handleArchiveTeam, teams, togglePin]
  );

  return (
    <>
      {collapsed ? (
        sortedTeams.length > 0 && (
          <div className='shrink-0 flex flex-col gap-4px'>
            {sortedTeams.map((team) => {
              const isActive = activeTeamId === team.id;
              const isRunning = isTeamRunning(team.id);
              const badgeCount = (teamBadgeCounts.get(team.id) ?? 0) + getTeamQuestions(team.id).count;
              return (
                <Tooltip key={team.id} {...siderTooltipProps} content={team.name} position='right'>
                  <div
                    data-testid={`collapsed-team-item-${team.id}`}
                    className={classNames(
                      'relative w-full h-32px flex items-center justify-center cursor-pointer transition-colors rd-6px',
                      isActive ? 'bg-active text-t-primary' : 'text-t-secondary hover:bg-fill-2'
                    )}
                    onClick={() => handleTeamClick(team.id)}
                  >
                    {isRunning ? (
                      <span
                        data-testid={`collapsed-team-spinner-${team.id}`}
                        className={classNames(
                          'flex items-center justify-center text-primary',
                          teamTreeStyles.runningSpinner
                        )}
                      >
                        <Spin size={16} />
                      </span>
                    ) : (
                      <Peoples
                        data-testid={`collapsed-team-icon-${team.id}`}
                        theme='outline'
                        size='16'
                        fill='currentColor'
                        style={{ lineHeight: 0 }}
                      />
                    )}
                    {badgeCount > 0 && (
                      <span
                        data-testid={`collapsed-team-badge-${team.id}`}
                        className='absolute top-2px end-2px min-w-16px h-16px px-4px rounded-full text-10px font-600 flex items-center justify-center leading-none bg-warning text-white tabular-nums'
                        style={{ lineHeight: 1 }}
                      >
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </span>
                    )}
                  </div>
                </Tooltip>
              );
            })}
          </div>
        )
      ) : (
        <div className='shrink-0 flex flex-col gap-4px'>
          <div
            className='group/label sider-section-label flex items-center px-8px h-28px select-none sticky top-0 z-10 mt-8px cursor-pointer'
            data-testid='team-section-toggle'
            onClick={() => setExpanded((v) => !v)}
          >
            <span className='text-12px text-t-tertiary sider-section-title group-hover/label:text-t-primary transition-colors font-500 leading-none'>
              {t('team.sider.title')}
            </span>
            <span className='ms-4px flex items-center justify-center opacity-0 group-hover/label:opacity-100 transition-opacity text-t-tertiary shrink-0'>
              <Right
                theme='outline'
                size={12}
                className={classNames('transition-transform duration-150', { 'rotate-90': expanded })}
              />
            </span>
            {/* [E2E SYNC] data-testid="team-create-btn" 是 E2E 测试的入口 selector，不得删除或重命名。
                如需修改，必须同步更新 tests/e2e/cases/teams/team-create.e2e.ts。 */}
            <Tooltip content={t('team.sider.createTeam')} position='top'>
              <Button
                type='text'
                size='mini'
                data-testid='team-create-btn'
                aria-label={t('team.sider.createTeam')}
                className={classNames(
                  'ms-auto !size-20px !min-w-0 !p-0 !rd-4px !flex items-center justify-center shrink-0 !text-t-secondary hover:!text-t-primary hover:!bg-fill-2 transition-opacity',
                  isMobile ? 'opacity-100' : 'opacity-0 group-hover/label:opacity-100 focus-visible:opacity-100'
                )}
                icon={
                  <Plus
                    theme='outline'
                    size='14'
                    fill='currentColor'
                    className='block leading-none'
                    style={{ lineHeight: 0 }}
                  />
                }
                onClick={(event) => {
                  event.stopPropagation();
                  setCreateTeamVisible(true);
                }}
              />
            </Tooltip>
          </div>
          {expanded &&
            sortedTeams.length > 0 &&
            sortedTeams.map((team) => {
              const teamQuestions = getTeamQuestions(team.id);
              const needsYouCount = (teamBadgeCounts.get(team.id) ?? 0) + teamQuestions.count;
              return (
                <TeamTreeItem
                  key={team.id}
                  team={team}
                  isActive={activeTeamId === team.id}
                  isExpanded={isTeamExpanded(team.id)}
                  isPinned={pinnedIds.includes(team.id)}
                  isRunning={isTeamRunning(team.id)}
                  isMobile={isMobile}
                  needsYouCount={needsYouCount}
                  questionSlotIds={teamQuestions.slotIds}
                  slotWorkMap={getTeamSlotWork(team.id)}
                  activeMemberSlotId={activeMemberSlotId}
                  nowMs={nowMs}
                  onToggleExpand={toggleTeamExpanded}
                  onSelectTeam={handleTeamClick}
                  onSelectMember={handleMemberClick}
                  onMenuAction={handleTeamMenuAction}
                />
              );
            })}
        </div>
      )}
      <TeamCreateModal
        visible={createTeamVisible}
        onClose={() => setCreateTeamVisible(false)}
        onCreated={(team) => {
          void refreshTeams();
          Promise.resolve(navigate(`/team/${team.id}`)).catch(console.error);
        }}
      />
      <Modal
        title={t('team.sider.renameTitle')}
        visible={renameVisible}
        onOk={() => void handleRenameConfirm()}
        onCancel={() => {
          setRenameVisible(false);
          setRenameId(null);
          setRenameName('');
        }}
        okText={t('team.sider.renameOk')}
        cancelText={t('team.sider.renameCancel')}
        confirmLoading={renameLoading}
        okButtonProps={{ disabled: !renameName.trim() }}
        style={{ borderRadius: '12px' }}
        alignCenter
        getPopupContainer={() => document.body}
      >
        <Input
          autoFocus
          value={renameName}
          onChange={setRenameName}
          onPressEnter={() => void handleRenameConfirm()}
          placeholder={t('team.sider.renamePlaceholder')}
          allowClear
        />
      </Modal>
    </>
  );
};

export default TeamSiderSection;
