/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Empty, Tabs, Tag, Tooltip } from '@arco-design/web-react';
import { SettingTwo, Workbench } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { useLocation, useSearchParams } from 'react-router-dom';
import useSWR from 'swr';
import type { TTeam } from '@/common/types/team/teamTypes';
import { getConversationOrNull } from '@/renderer/pages/conversation/utils/conversationCache';
import { getSnapshotConversationProjectId } from '@/renderer/pages/conversation/GroupedHistory/hooks/useConversationListSync';
import { setCurrentProject } from '@/renderer/pages/conversation/explorer/currentProjectStore';
import { useCurrentConversation } from '@/renderer/pages/conversation/explorer/currentConversationStore';
import { openScmProject, useScm } from '@renderer/pages/conversation/SourceControl/scmStore';
import { initScmRuntime } from '@renderer/pages/conversation/SourceControl/scmTransport';
import { SourceGitWorkbench, setWorkbenchExplorerHost, useSourceGitNav } from '@renderer/pages/sourceGit';
import { ArchitectureWorkbench, setArchitectureWorkbenchHost, useArchitectureNav } from '@renderer/pages/architecture';
import { isElectronDesktop } from '@/renderer/utils/platform';
import TodoPage from '@renderer/pages/todo';
import { toWorkbench, useWorkbenchSettings } from '@renderer/pages/todo/workbench/useWorkbenches';
import { useTeamList } from '../hooks/useTeamList';
import TeamPage, { type TeamFocusRequest } from '../TeamPage';
import DocsTab from './DocsTab';
import NightDutyEntry from './NightDuty';
import OverviewTab from './OverviewTab';
import { useWorkbenchTodos } from './useWorkbenchData';
import styles from './WorkbenchPage.module.css';
import WorkbenchSettingsModal from './WorkbenchSettingsModal';

export type WorkbenchTab = 'overview' | 'team' | 'changes' | 'architecture' | 'todos' | 'docs';
const TABS: WorkbenchTab[] = ['overview', 'team', 'changes', 'architecture', 'todos', 'docs'];
/** Where a workbench opens the first time: the team chat, as before workbenches existed. */
const DEFAULT_TAB: WorkbenchTab = 'team';

const isTab = (value: string | null): value is WorkbenchTab => TABS.includes(value as WorkbenchTab);
const tabStorageKey = (team_id: string) => `workbench.tab.${team_id}`;

function readTab(team_id: string): WorkbenchTab {
  try {
    const saved = localStorage.getItem(tabStorageKey(team_id));
    return isTab(saved) ? saved : DEFAULT_TAB;
  } catch {
    return DEFAULT_TAB;
  }
}

/**
 * One project's workbench: its code team (the team page), the todos of its project names, its
 * requirement documents and the documentation expert. `?tab=`, `?todo=`, `?member=` and
 * `?requirement=` open a tab, a todo, a team member's chat or a requirement card.
 */
const WorkbenchPage: React.FC<{ team: TTeam }> = ({ team }) => {
  const { t } = useTranslation();
  const { key: locationKey } = useLocation();
  const [params] = useSearchParams();
  const urlTab = params.get('tab');
  const urlTodo = params.get('todo');
  const urlMember = params.get('member');
  const urlRequirement = params.get('requirement');
  const [tab, setTabState] = useState<WorkbenchTab>(() =>
    urlMember || urlRequirement ? 'team' : isTab(urlTab) ? urlTab : readTab(team.id)
  );
  // The team page, SourceGit changes view, and Architecture workbench mount on first view and stay alive.
  const [teamMounted, setTeamMounted] = useState(tab === 'team');
  const [changesMounted, setChangesMounted] = useState(tab === 'changes');
  const [architectureMounted, setArchitectureMounted] = useState(tab === 'architecture');
  const [teamFocus, setTeamFocus] = useState<TeamFocusRequest | null>(() =>
    urlMember ? { slot_id: urlMember, nonce: 1 } : urlRequirement ? { requirement: urlRequirement, nonce: 1 } : null
  );
  const [todoFocus, setTodoFocus] = useState<{ id: string | null; nonce: number }>({ id: urlTodo, nonce: 0 });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [teamHeaderActions, setTeamHeaderActions] = useState<HTMLDivElement | null>(null);

  const leadAssistant = useMemo(
    () => team.assistants.find((assistant) => assistant.slot_id === team.leader_assistant_id) ?? team.assistants[0],
    [team.assistants, team.leader_assistant_id]
  );
  const leaderConversationId = leadAssistant?.conversation_id;
  const { data: leaderConversation } = useSWR(
    leaderConversationId ? ['workbench-leader-conversation', leaderConversationId] : null,
    async () => {
      try {
        return await getConversationOrNull(leaderConversationId!);
      } catch {
        return null;
      }
    }
  );
  const snapshotProjectId = leaderConversationId ? getSnapshotConversationProjectId(leaderConversationId) : undefined;
  const teamProjectId = snapshotProjectId !== undefined ? snapshotProjectId : (leaderConversation?.project_id ?? null);
  const activeConversationId = useCurrentConversation() ?? leaderConversationId ?? null;
  const scm = useScm();
  const sourceGitNav = useSourceGitNav();
  const architectureNav = useArchitectureNav();
  const architectureRepoPath = team.workspace?.trim() || '';

  // Keep project context active even when landing directly on overview/changes before TeamPage mounts.
  useEffect(() => {
    if (teamProjectId) {
      setCurrentProject(teamProjectId);
      if (isElectronDesktop()) {
        initScmRuntime();
        void openScmProject(teamProjectId);
      }
    }
  }, [teamProjectId]);

  // Coordinate right Explorer host: inside a workbench, hide the narrow Explorer changes tab,
  // and collapse the right Explorer column while SourceGit or Architecture owns full width.
  useEffect(() => {
    setWorkbenchExplorerHost({
      inWorkbench: true,
      hideRightExplorer: tab === 'changes' || tab === 'architecture',
      workbenchProjectId: teamProjectId,
    });
    setArchitectureWorkbenchHost({
      inWorkbench: true,
      hideRightExplorer: tab === 'architecture',
      workbenchRepoPath: architectureRepoPath || null,
    });
    return () => {
      setWorkbenchExplorerHost({
        inWorkbench: false,
        hideRightExplorer: false,
        workbenchProjectId: null,
      });
      setArchitectureWorkbenchHost({
        inWorkbench: false,
        hideRightExplorer: false,
        workbenchRepoPath: null,
      });
    };
  }, [tab, teamProjectId, architectureRepoPath]);

  const { settings } = useWorkbenchSettings();
  const { teams } = useTeamList();
  const workbench = useMemo(() => toWorkbench(team, settings, teams), [team, settings, teams]);
  const todos = useWorkbenchTodos(workbench);

  const setTab = useCallback(
    (next: WorkbenchTab) => {
      setTabState(next);
      if (next === 'team') setTeamMounted(true);
      if (next === 'changes') setChangesMounted(true);
      if (next === 'architecture') setArchitectureMounted(true);
      // The overview reads the list again, so changes made on the todos tab show up there.
      if (next === 'overview') void todos.refresh();
      try {
        localStorage.setItem(tabStorageKey(team.id), next);
      } catch {
        // Storage unavailable: the tab is not remembered.
      }
    },
    [team.id, todos]
  );

  // Switch automatically to the embedded SourceGit `changes` tab when Explorer right-click
  // (File Log / Blame / Working Diff / Folder Log) dispatches a navigation request for this project.
  useEffect(() => {
    const req = sourceGitNav.pendingRequest;
    if (!req || !teamProjectId || req.projectId !== teamProjectId) return;
    setTab('changes');
  }, [sourceGitNav.pendingRequest, teamProjectId, setTab]);

  // Switch automatically to the full-width `architecture` tab when the right sidebar expands it.
  const handledArchNav = useRef(architectureNav.nonce);
  useEffect(() => {
    if (!architectureNav.nonce || handledArchNav.current === architectureNav.nonce) return;
    handledArchNav.current = architectureNav.nonce;
    if (architectureNav.repoPath && architectureRepoPath && architectureNav.repoPath !== architectureRepoPath) return;
    setTab('architecture');
  }, [architectureNav, architectureRepoPath, setTab]);

  const gitChangesBadgeCount = useMemo(() => {
    if (!teamProjectId || scm.projectId !== teamProjectId) return 0;
    return scm.repositories.reduce((sum, repo) => sum + (scm.statuses[repo.repo_id]?.resources.length ?? 0), 0);
  }, [teamProjectId, scm.projectId, scm.repositories, scm.statuses]);

  const openMember = useCallback(
    (slot_id: string) => {
      setTeamFocus((current) => ({ slot_id, nonce: (current?.nonce ?? 0) + 1 }));
      setTab('team');
    },
    [setTab]
  );
  const openRequirement = useCallback(
    (requirement: string) => {
      setTeamFocus((current) => ({ requirement, nonce: (current?.nonce ?? 0) + 1 }));
      setTab('team');
    },
    [setTab]
  );
  const openHandoff = useCallback(
    (_teamId: string, requirement?: string) => {
      if (requirement) openRequirement(requirement);
      else setTab('team');
    },
    [openRequirement, setTab]
  );
  const openTodo = useCallback(
    (id: string) => {
      setTodoFocus((current) => ({ id, nonce: current.nonce + 1 }));
      setTab('todos');
    },
    [setTab]
  );

  // A new link to this workbench (?tab=, ?todo=, ?member=, ?requirement=) moves the open page;
  // the link it opened with is already applied above. Keying on locationKey ensures
  // a repeated navigation to the same URL still counts as a new link.
  const handledLink = useRef(`${locationKey}|${urlTab}|${urlTodo}|${urlMember}|${urlRequirement}`);
  useEffect(() => {
    const link = `${locationKey}|${urlTab}|${urlTodo}|${urlMember}|${urlRequirement}`;
    if (handledLink.current === link) return;
    handledLink.current = link;
    if (isTab(urlTab)) setTab(urlTab);
    if (urlTodo) setTodoFocus((current) => ({ id: urlTodo, nonce: current.nonce + 1 }));
    if (urlMember) openMember(urlMember);
    else if (urlRequirement) openRequirement(urlRequirement);
  }, [locationKey, urlTab, urlTodo, urlMember, urlRequirement, setTab, openMember, openRequirement]);

  const tabTitle = (key: WorkbenchTab) => {
    const label = t(`team.workbench.tabs.${key}`);
    const count = key === 'todos' ? todos.counts.open : key === 'changes' ? gitChangesBadgeCount : 0;
    return (
      <span className={styles.tabTitle} data-testid={`workbench-tab-${key}`}>
        {label}
        {count > 0 && <Badge count={count} maxCount={99} dotStyle={{ boxShadow: 'none' }} />}
      </span>
    );
  };

  return (
    <div className='h-full min-h-0 flex flex-col' data-testid='workbench-page'>
      <div
        className={classNames(
          styles.header,
          'shrink-0 h-46px border-b border-solid border-[var(--border-base)] bg-base'
        )}
        data-testid='workbench-header'
      >
        <div className={styles.headerRow}>
          <Workbench
            theme='outline'
            size='16'
            fill='currentColor'
            className={classNames(styles.brandIcon, 'text-t-secondary')}
          />
          <span
            className={classNames(styles.teamName, 'text-15px font-600 text-t-primary')}
            title={team.name}
            data-testid='workbench-team-name'
          >
            {team.name}
          </span>
          <Tabs
            activeTab={tab}
            onChange={(key) => setTab(key as WorkbenchTab)}
            className={classNames('workbench-tabs [&_.arco-tabs-header-nav::before]:hidden', styles.tabs)}
            type='text'
            size='default'
          >
            {TABS.map((key) => (
              <Tabs.TabPane key={key} title={tabTitle(key)} />
            ))}
          </Tabs>
          {tab === 'team' && (
            <>
              <div
                ref={setTeamHeaderActions}
                data-testid='workbench-team-header-actions'
                className={styles.teamActions}
              />
              <span
                data-testid='workbench-team-header-divider'
                className={classNames(styles.divider, 'w-1px h-16px bg-b-base')}
                aria-hidden='true'
              />
            </>
          )}
          {(todos.counts.defects > 0 || todos.counts.overdue > 0) && (
            <span className={styles.chips} data-testid='workbench-chips'>
              {todos.counts.defects > 0 && (
                <Tag size='small' color='red' bordered={false}>
                  {t('team.workbench.chips.defects', { count: todos.counts.defects })}
                </Tag>
              )}
              {todos.counts.overdue > 0 && (
                <Tag size='small' color='orange' bordered={false}>
                  {t('team.workbench.chips.overdue', { count: todos.counts.overdue })}
                </Tag>
              )}
            </span>
          )}
          <div className={styles.utilities}>
            <NightDutyEntry
              team_id={team.id}
              onOpenTeam={() => setTab('team')}
              buttonClassName={styles.nightDutyBtn}
              labelClassName={styles.nightDutyLabel}
            />
            <Tooltip content={t('team.workbench.settings.open')} mini>
              <Button
                size='small'
                type='text'
                className='shrink-0'
                icon={<SettingTwo theme='outline' size='16' fill='currentColor' />}
                aria-label={t('team.workbench.settings.open')}
                data-testid='workbench-settings-btn'
                onClick={() => setSettingsOpen(true)}
              />
            </Tooltip>
          </div>
        </div>
      </div>

      <div className='flex-1 min-h-0 relative'>
        {teamMounted && (
          <div className={tab === 'team' ? 'h-full' : 'hidden'}>
            <TeamPage team={team} focus={teamFocus} headerActionsTarget={teamHeaderActions} />
          </div>
        )}
        {changesMounted && (
          <div className={tab === 'changes' ? 'h-full' : 'hidden'} data-testid='workbench-changes-container'>
            {teamProjectId ? (
              <SourceGitWorkbench projectId={teamProjectId} conversationId={activeConversationId} />
            ) : (
              <div className='h-full flex items-center justify-center'>
                <Empty description={t('conversation.explorer.scm.notARepository')} />
              </div>
            )}
          </div>
        )}
        {architectureMounted && (
          <div className={tab === 'architecture' ? 'h-full' : 'hidden'} data-testid='workbench-architecture-container'>
            <ArchitectureWorkbench repoPath={architectureRepoPath} active={tab === 'architecture'} />
          </div>
        )}
        {tab === 'overview' && (
          <OverviewTab
            workbench={workbench}
            projectId={teamProjectId}
            todos={todos}
            onOpenTodo={openTodo}
            onOpenTab={setTab}
            onOpenMember={openMember}
            onOpenHandoff={openHandoff}
          />
        )}
        {tab === 'todos' && <TodoPage key={todoFocus.nonce} scope={workbench} initialSelectedId={todoFocus.id} />}
        {tab === 'docs' && <DocsTab workbench={workbench} onOpenMember={openMember} />}
      </div>

      <WorkbenchSettingsModal workbench={workbench} visible={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
};

export default WorkbenchPage;
