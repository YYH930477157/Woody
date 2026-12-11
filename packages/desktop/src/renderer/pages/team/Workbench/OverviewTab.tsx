/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Empty, Spin, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { TeammateStatus } from '@/common/types/team/teamTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { dueInfo, formatDue } from '@renderer/pages/todo/todoModel';
import { useHandOff } from '@renderer/pages/todo/workbench/useHandOff';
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
  onOpen,
  onHandOff,
}: {
  item: ITodoItem;
  pending: boolean;
  onOpen: () => void;
  onHandOff: () => void;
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
          <Tag size='small' color='green' className='shrink-0' data-testid='workbench-todo-handed'>
            {t('todo.workbench.handedOffShort')}
          </Tag>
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

/** The workbench at a glance: open todos, the code team, the requirement documents and the documentation expert. */
export default function OverviewTab({
  workbench,
  todos,
  onOpenTodo,
  onOpenTab,
  onOpenMember,
}: {
  workbench: WorkbenchEntry;
  todos: ReturnType<typeof useWorkbenchTodos>;
  onOpenTodo: (id: string) => void;
  onOpenTab: (tab: 'team' | 'todos' | 'docs') => void;
  onOpenMember: (slot_id: string) => void;
}) {
  const { t } = useTranslation();
  const { team } = workbench;
  const live = useLiveMemberStatus(team.id);
  const { handOff, pendingId } = useHandOff(() => void todos.refresh());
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
            {todos.open.slice(0, TODOS_SHOWN).map((item) => (
              <TodoLine
                key={item.id}
                item={item}
                pending={pendingId === item.id}
                onOpen={() => onOpenTodo(item.id)}
                onHandOff={() => void handOff(item, workbench)}
              />
            ))}
          </>
        )}
      </Card>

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
