/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Empty, Spin, Tag } from '@arco-design/web-react';
import { BranchTwo, GitCommit } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type { GitHistoryCommit } from '@/common/types/sourceControl/workbenchTypes';
import type { GitWorkingTreeStatus } from '@/common/types/sourceControl/workingTreeTypes';
import type { TeammateStatus } from '@/common/types/team/teamTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { useScm } from '@renderer/pages/conversation/SourceControl/scmStore';
import { requestSourceGitNavigation } from '@renderer/pages/sourceGit';
import { dueInfo, formatDue } from '@renderer/pages/todo/todoModel';
import type { HandoffProgress } from '@renderer/pages/todo/workbench/handoffProgress';
import HandoffProgressTag from '@renderer/pages/todo/workbench/HandoffProgressTag';
import { useHandOff } from '@renderer/pages/todo/workbench/useHandOff';
import { useHandoffProgress } from '@renderer/pages/todo/workbench/useHandoffProgress';
import type { WorkbenchEntry } from '@renderer/pages/todo/workbench/useWorkbenches';
import { resolveAssistantAvatar } from '@renderer/utils/model/assistantAvatar';
import AgentStatusBadge from '../components/AgentStatusBadge';
import MemberAvatar from '../identity/MemberAvatar';
import { useTeamMemberColors } from '../identity/useTeamMemberColors';
import { DocExpertPanel, DocumentList, RequirementsFolder } from './DocsTab';
import { useWorkbenchDocuments, type useWorkbenchTodos } from './useWorkbenchData';

const TODOS_SHOWN = 8;
const DOCUMENTS_SHOWN = 5;
const OUTPUTS_SHOWN = 3;

type LiveStatus = { status: TeammateStatus; last_message?: string };

const KNOWN_STATUSES = new Set<TeammateStatus>(['pending', 'idle', 'active', 'completed', 'failed', 'dormant']);

/** Member states as the team reports them, newer than the team record. */
function useLiveMemberStatus(team_id: string) {
  const [live, setLive] = useState<Map<string, LiveStatus>>(() => new Map());
  useEffect(
    () =>
      ipcBridge.team.agentStatusChanged.on((event) => {
        if (event.team_id !== team_id || !KNOWN_STATUSES.has(event.status as TeammateStatus)) return;
        setLive((current) =>
          new Map(current).set(event.slot_id, {
            status: event.status as TeammateStatus,
            last_message: event.last_message || current.get(event.slot_id)?.last_message,
          })
        );
      }),
    [team_id]
  );
  return live;
}

function Card({
  title,
  extra,
  footer,
  children,
  testId,
}: {
  title: React.ReactNode;
  extra?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  testId: string;
}) {
  return (
    <section
      className='min-w-0 min-h-0 flex flex-col rd-10px border border-solid border-[var(--border-base)] bg-base'
      data-testid={testId}
    >
      <div className='shrink-0 flex items-center gap-8px px-14px h-46px border-b border-solid border-[var(--border-base)]'>
        {title}
        <span className='flex-1' />
        {extra}
      </div>
      <div className='flex-1 min-h-0 overflow-y-auto p-8px flex flex-col gap-8px'>{children}</div>
      {footer && (
        <div className='shrink-0 px-14px py-8px border-t border-solid border-[var(--border-base)] text-12px text-t-tertiary'>
          {footer}
        </div>
      )}
    </section>
  );
}

function TodoLine({
  item,
  pending,
  progress,
  onOpen,
  onHandOff,
  onOpenProgress,
}: {
  item: ITodoItem;
  pending: boolean;
  progress?: HandoffProgress | null;
  onOpen: () => void;
  onHandOff: () => void;
  onOpenProgress?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language || 'en-US';
  const due = dueInfo(item);
  const defect = item.plane_ref?.kind === 'defect';
  return (
    <div className='flex flex-col gap-2px px-8px py-8px rd-8px hover:bg-fill-1' data-testid='workbench-todo-line'>
      <div className='flex items-center gap-8px min-w-0'>
        {item.plane_ref && (
          <Tag size='small' color={defect ? 'red' : 'arcoblue'} className='shrink-0'>
            {defect ? t('team.workbench.todos.defect') : item.plane_ref.identifier}
          </Tag>
        )}
        <span
          role='button'
          tabIndex={0}
          className='flex-1 min-w-0 truncate text-13px font-500 text-t-primary cursor-pointer hover:underline'
          title={item.title}
          onClick={onOpen}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onOpen();
          }}
        >
          {item.plane_ref && defect ? `${item.plane_ref.identifier} ${item.title}` : item.title}
        </span>
        {item.handoff ? (
          progress ? (
            <HandoffProgressTag
              progress={progress}
              onOpen={onOpenProgress}
              testId='workbench-todo-handed'
              className='max-w-200px'
            />
          ) : (
            <Tag size='small' color='green' className='shrink-0' data-testid='workbench-todo-handed'>
              {t('todo.workbench.handedOffShort')}
            </Tag>
          )
        ) : (
          <Button size='mini' loading={pending} data-testid='workbench-todo-handoff' onClick={onHandOff}>
            {t('todo.workbench.handOff')}
          </Button>
        )}
      </div>
      <div className='flex items-center gap-10px ps-2px text-12px text-t-tertiary min-w-0'>
        {due.kind !== 'none' && (
          <span className={due.kind === 'overdue' ? 'text-danger' : due.kind === 'today' ? 'text-warning' : undefined}>
            {formatDue(due, t, locale)}
          </span>
        )}
        <span className='truncate'>{t(`todo.source.${item.source}`)}</span>
      </div>
    </div>
  );
}

/** Compact repository status & recent commits preview card inside Workbench Overview. */
function RepoActivityCard({
  projectId,
  onOpenChanges,
}: {
  projectId: string | null | undefined;
  onOpenChanges: () => void;
}) {
  const { t } = useTranslation();
  const scm = useScm();
  const desktop = isElectronDesktop();
  const repo =
    projectId && scm.projectId === projectId ? scm.repositories.find((r) => r.provider_id === 'git') : undefined;
  const [status, setStatus] = useState<GitWorkingTreeStatus | null>(null);
  const [recentCommits, setRecentCommits] = useState<GitHistoryCommit[]>([]);
  const [loading, setLoading] = useState(false);

  const peId = repo?.root.pe_id;
  const relPath = repo?.root.relative_path;

  useEffect(() => {
    if (!desktop || !projectId || peId === undefined || relPath === undefined) {
      setStatus(null);
      setRecentCommits([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const scope = { projectId, peId, relativePath: relPath };
    void Promise.all([
      gitWorkbench.workingTreeStatus.invoke({ scope }),
      gitWorkbench.history.invoke({ scope, query: { limit: 3 } }),
    ])
      .then(([wt, page]) => {
        if (cancelled) return;
        setStatus(wt);
        setRecentCommits(page.commits);
      })
      .catch(() => {
        // Silently degrade if repo status is temporarily unavailable.
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [desktop, projectId, peId, relPath]);

  const dirtyCount = (status?.unstaged.length ?? 0) + (status?.staged.length ?? 0) + (status?.conflicted.length ?? 0);

  return (
    <Card
      testId='workbench-card-repo'
      title={<span className='text-14px font-600 text-t-primary'>{t('sourceGit.overview.cardTitle')}</span>}
      extra={
        <Button size='mini' type='text' data-testid='workbench-open-sourcegit' onClick={onOpenChanges}>
          {t('sourceGit.overview.openSourceGit')}
        </Button>
      }
      footer={
        status
          ? t('sourceGit.overview.footerSummary', {
              dirty: dirtyCount,
              ahead: status.ahead,
              behind: status.behind,
            })
          : undefined
      }
    >
      {loading && !status ? (
        <Spin className='block mx-auto my-12px' size={16} />
      ) : !repo || !status ? (
        <Empty description={t('sourceGit.overview.noRepo')} />
      ) : (
        <div className='flex flex-col gap-8px px-4px'>
          <div className='flex items-center flex-wrap gap-6px'>
            <Tag size='small' color='arcoblue' className='inline-flex items-center gap-4px'>
              <BranchTwo size='12' />
              <span>{status.branch || status.head?.slice(0, 7) || 'HEAD'}</span>
            </Tag>
            {dirtyCount > 0 ? (
              <Tag size='small' color={status.conflicted.length > 0 ? 'red' : 'orange'}>
                {t('sourceGit.overview.dirtyCount', { count: dirtyCount })}
              </Tag>
            ) : (
              <Tag size='small' color='green'>
                {t('sourceGit.overview.clean')}
              </Tag>
            )}
            {(status.ahead > 0 || status.behind > 0) && (
              <span className='text-11px text-t-tertiary'>
                {status.ahead > 0 ? `↑${status.ahead}` : ''}
                {status.behind > 0 ? ` ↓${status.behind}` : ''}
              </span>
            )}
          </div>

          <div className='flex flex-col gap-4px'>
            {recentCommits.map((commit) => (
              <div
                key={commit.hash}
                role='button'
                tabIndex={0}
                className='flex items-center gap-8px px-6px py-5px rd-6px hover:bg-fill-1 cursor-pointer text-12px'
                onClick={() => {
                  if (projectId) {
                    requestSourceGitNavigation({
                      projectId,
                      repoId: repo.repo_id,
                      kind: 'openView',
                      view: 'commits',
                      commitHash: commit.hash,
                    });
                  }
                  onOpenChanges();
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') onOpenChanges();
                }}
              >
                <GitCommit size='12' className='shrink-0 text-t-tertiary' />
                <span className='flex-1 min-w-0 truncate text-t-primary' title={commit.subject}>
                  {commit.subject}
                </span>
                <code className='text-11px text-t-tertiary shrink-0'>{commit.hash.slice(0, 7)}</code>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

/** The workbench at a glance: open todos, the code team, git repository status, and requirement documents. */
export default function OverviewTab({
  workbench,
  projectId,
  todos,
  onOpenTodo,
  onOpenTab,
  onOpenMember,
  onOpenHandoff,
}: {
  workbench: WorkbenchEntry;
  projectId?: string | null;
  todos: ReturnType<typeof useWorkbenchTodos>;
  onOpenTodo: (id: string) => void;
  onOpenTab: (tab: 'team' | 'changes' | 'todos' | 'docs') => void;
  onOpenMember: (slot_id: string) => void;
  onOpenHandoff?: (teamId: string, requirement?: string) => void;
}) {
  const { t } = useTranslation();
  const { team } = workbench;
  const live = useLiveMemberStatus(team.id);
  const { handOff, pendingId } = useHandOff(() => void todos.refresh());
  const handoffProgress = useHandoffProgress(todos.open);
  const requirements = useWorkbenchDocuments(team.id, 'requirements', true);
  const outputs = useWorkbenchDocuments(team.id, 'output', true);
  const { colorOf } = useTeamMemberColors(team.id, team.assistants);
  const members = [...team.assistants].toSorted((a, b) => Number(b.role === 'leader') - Number(a.role === 'leader'));

  return (
    <div className='h-full min-h-0 box-border p-16px grid gap-14px grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)_minmax(0,1.15fr)] max-[1100px]:grid-cols-1 max-[1100px]:overflow-y-auto'>
      <Card
        testId='workbench-card-todos'
        title={<span className='text-14px font-600 text-t-primary'>{t('team.workbench.tabs.todos')}</span>}
        extra={
          <Button size='mini' type='text' onClick={() => onOpenTab('todos')}>
            {t('team.workbench.todos.all')}
          </Button>
        }
        footer={
          workbench.plane_projects.length
            ? t('team.workbench.todos.footerPlane', {
                names: workbench.names.join(t('team.workbench.listSeparator')),
                plane: workbench.plane_projects.map((project) => project.name).join(t('team.workbench.listSeparator')),
              })
            : t('team.workbench.todos.footer', { names: workbench.names.join(t('team.workbench.listSeparator')) })
        }
      >
        {todos.loading && todos.todos.length === 0 ? (
          <Spin className='block mx-auto my-16px' size={18} />
        ) : todos.open.length === 0 ? (
          <Empty description={t('team.workbench.todos.empty', { name: team.name })} />
        ) : (
          <>
            <div className='px-8px text-12px text-t-tertiary'>
              {t('team.workbench.todos.summary', {
                open: todos.counts.open,
                defects: todos.counts.defects,
                overdue: todos.counts.overdue,
              })}
            </div>
            {todos.open.slice(0, TODOS_SHOWN).map((item) => {
              const progress = handoffProgress.get(item.id);
              const requirementKey = progress?.kind === 'requirement' ? progress.key : undefined;
              const handoffTeamId = item.handoff?.team_id;
              return (
                <TodoLine
                  key={item.id}
                  item={item}
                  pending={pendingId === item.id}
                  progress={progress}
                  onOpen={() => onOpenTodo(item.id)}
                  onHandOff={() => void handOff(item, workbench)}
                  onOpenProgress={
                    handoffTeamId
                      ? () => {
                          if (onOpenHandoff) onOpenHandoff(handoffTeamId, requirementKey);
                          else onOpenTab('team');
                        }
                      : undefined
                  }
                />
              );
            })}
          </>
        )}
      </Card>

      <div className='min-w-0 min-h-0 flex flex-col gap-14px'>
        <RepoActivityCard projectId={projectId} onOpenChanges={() => onOpenTab('changes')} />
        <Card
          testId='workbench-card-team'
          title={<span className='text-14px font-600 text-t-primary'>{t('team.workbench.tabs.team')}</span>}
          extra={
            <Button size='mini' type='primary' data-testid='workbench-enter-team' onClick={() => onOpenTab('team')}>
              {t('team.workbench.team.enter')}
            </Button>
          }
          footer={t('team.workbench.team.footer', { count: todos.counts.handedOff })}
        >
          {members.map((member) => {
            const state = live.get(member.slot_id);
            const status = state?.status ?? member.status;
            const iconAvatar = member.icon ? resolveAssistantAvatar(member.icon) : undefined;
            return (
              <div
                key={member.slot_id}
                role='button'
                tabIndex={0}
                className='flex items-start gap-10px px-8px py-8px rd-8px cursor-pointer hover:bg-fill-1'
                data-testid='workbench-member'
                onClick={() => onOpenMember(member.slot_id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') onOpenMember(member.slot_id);
                }}
              >
                <MemberAvatar
                  name={member.assistant_name}
                  assistantId={member.assistant_id}
                  color={colorOf(member.slot_id)}
                  size={30}
                  imageSrc={iconAvatar?.kind === 'image' ? iconAvatar.value : undefined}
                  emoji={iconAvatar?.kind === 'emoji' ? iconAvatar.value : undefined}
                  overlay={<AgentStatusBadge status={status} />}
                />
                <span className='flex-1 min-w-0 flex flex-col'>
                  <span className='text-13px font-500 text-t-primary truncate'>
                    {member.assistant_name}
                    {member.role === 'leader' && (
                      <span className='ms-6px text-12px font-400 text-t-tertiary'>{t('team.workbench.team.lead')}</span>
                    )}
                  </span>
                  <span className='text-12px text-t-tertiary truncate'>
                    {state?.last_message || t(`team.workbench.team.status.${status}`)}
                  </span>
                </span>
              </div>
            );
          })}
        </Card>
      </div>

      <Card
        testId='workbench-card-docs'
        title={<span className='text-14px font-600 text-t-primary'>{t('team.workbench.tabs.docs')}</span>}
        extra={
          <Button size='mini' type='text' onClick={() => onOpenTab('docs')}>
            {t('team.workbench.docs.all')}
          </Button>
        }
      >
        <RequirementsFolder workbench={workbench} compact />
        {workbench.settings.requirements_dir && (
          <DocumentList
            list={requirements.list}
            loading={requirements.loading}
            limit={DOCUMENTS_SHOWN}
            empty={t('team.workbench.docs.empty')}
            testId='workbench-overview-req-docs'
          />
        )}
        <DocExpertPanel
          workbench={workbench}
          outputs={outputs.list}
          outputsLoading={outputs.loading}
          outputLimit={OUTPUTS_SHOWN}
          onOpenMember={onOpenMember}
        />
      </Card>
    </div>
  );
}
