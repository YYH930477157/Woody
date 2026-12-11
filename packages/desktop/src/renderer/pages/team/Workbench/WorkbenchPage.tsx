/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Tabs, Tag, Tooltip } from '@arco-design/web-react';
import { SettingTwo, Workbench } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { useLocation, useSearchParams } from 'react-router-dom';
import type { TTeam } from '@/common/types/team/teamTypes';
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

export type WorkbenchTab = 'overview' | 'team' | 'todos' | 'docs';
const TABS: WorkbenchTab[] = ['overview', 'team', 'todos', 'docs'];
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
 * requirement documents and the documentation expert. `?tab=`, `?todo=` and `?member=` open a tab,
 * a todo or a team member's chat.
 */
const WorkbenchPage: React.FC<{ team: TTeam }> = ({ team }) => {
  const { t } = useTranslation();
  const { key: locationKey } = useLocation();
  const [params] = useSearchParams();
  const urlTab = params.get('tab');
  const urlTodo = params.get('todo');
  const urlMember = params.get('member');
  const [tab, setTabState] = useState<WorkbenchTab>(() =>
    urlMember ? 'team' : isTab(urlTab) ? urlTab : readTab(team.id)
  );
  // The team page mounts on first view and then stays, so its chats keep their state across tabs.
  const [teamMounted, setTeamMounted] = useState(tab === 'team');
  const [teamFocus, setTeamFocus] = useState<TeamFocusRequest | null>(() =>
    urlMember ? { slot_id: urlMember, nonce: 1 } : null
  );
  const [todoFocus, setTodoFocus] = useState<{ id: string | null; nonce: number }>({ id: urlTodo, nonce: 0 });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [teamHeaderActions, setTeamHeaderActions] = useState<HTMLDivElement | null>(null);

  const { settings } = useWorkbenchSettings();
  const { teams } = useTeamList();
  const workbench = useMemo(() => toWorkbench(team, settings, teams), [team, settings, teams]);
  const todos = useWorkbenchTodos(workbench);

  const setTab = useCallback(
    (next: WorkbenchTab) => {
      setTabState(next);
      if (next === 'team') setTeamMounted(true);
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

  const openMember = useCallback(
    (slot_id: string) => {
      setTeamFocus((current) => ({ slot_id, nonce: (current?.nonce ?? 0) + 1 }));
      setTab('team');
    },
    [setTab]
  );
  const openTodo = useCallback(
    (id: string) => {
      setTodoFocus((current) => ({ id, nonce: current.nonce + 1 }));
      setTab('todos');
    },
    [setTab]
  );

  // A new link to this workbench (?tab=, ?todo=, ?member=) moves the open page;
  // the link it opened with is already applied above. Keying on locationKey ensures
  // a repeated navigation to the same URL still counts as a new link.
  const handledLink = useRef(`${locationKey}|${urlTab}|${urlTodo}|${urlMember}`);
  useEffect(() => {
    const link = `${locationKey}|${urlTab}|${urlTodo}|${urlMember}`;
    if (handledLink.current === link) return;
    handledLink.current = link;
    if (isTab(urlTab)) setTab(urlTab);
    if (urlTodo) setTodoFocus((current) => ({ id: urlTodo, nonce: current.nonce + 1 }));
    if (urlMember) openMember(urlMember);
  }, [locationKey, urlTab, urlTodo, urlMember, setTab, openMember]);

  const tabTitle = (key: WorkbenchTab) => {
    const label = t(`team.workbench.tabs.${key}`);
    const count = key === 'todos' ? todos.counts.open : 0;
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
        {tab === 'overview' && (
          <OverviewTab
            workbench={workbench}
            todos={todos}
            onOpenTodo={openTodo}
            onOpenTab={setTab}
            onOpenMember={openMember}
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
