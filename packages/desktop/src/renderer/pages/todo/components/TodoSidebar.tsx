/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button } from '@arco-design/web-react';
import {
  CalendarThirty,
  CheckOne,
  Fire,
  FolderClose,
  Hourglass,
  Inbox,
  Mosaic,
  Plus,
} from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { DayLoad } from '../heatmapModel';
import type { ProjectCount, TodoView } from '../todoModel';
import MiniCalendar from './MiniCalendar';

const VIEWS: Array<{ key: TodoView; icon: React.ReactNode; tone: string }> = [
  { key: 'all', icon: <Inbox theme='outline' fill='currentColor' size='16' />, tone: 'text-t-secondary' },
  { key: 'focus', icon: <Fire theme='outline' fill='currentColor' size='16' />, tone: 'text-danger' },
  { key: 'waiting', icon: <Hourglass theme='outline' fill='currentColor' size='16' />, tone: 'text-warning' },
  { key: 'upcoming', icon: <CalendarThirty theme='outline' fill='currentColor' size='16' />, tone: 'text-primary' },
  { key: 'done', icon: <CheckOne theme='outline' fill='currentColor' size='16' />, tone: 'text-success' },
];

function NavRow({
  active,
  onClick,
  children,
  label,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  label: string;
}) {
  return (
    <div
      role='button'
      tabIndex={0}
      aria-label={label}
      aria-pressed={active}
      className={classNames(
        'flex items-center gap-10px h-34px px-10px rd-8px cursor-pointer transition-colors outline-none text-13px',
        active ? 'bg-fill-3 text-t-primary font-500' : 'text-t-secondary hover:bg-fill-2 focus-visible:bg-fill-2'
      )}
      onClick={onClick}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick();
        }
      }}
    >
      {children}
    </div>
  );
}

function SectionTitle({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div className='flex items-center justify-between h-28px px-10px mt-14px mb-2px text-12px font-500 text-t-tertiary'>
      {text}
      {action}
    </div>
  );
}

export default function TodoSidebar({
  view,
  counts,
  onViewChange,
  heatmapActive,
  onOpenHeatmap,
  load,
  selectedDay,
  onSelectDay,
  projects,
  selectedProject,
  onSelectProject,
  onCreate,
}: {
  view: TodoView;
  counts: Record<TodoView, number>;
  onViewChange: (view: TodoView) => void;
  /** The project x deadline heatmap is on screen instead of a list view. */
  heatmapActive: boolean;
  onOpenHeatmap: () => void;
  load: Map<number, DayLoad>;
  selectedDay: number | null;
  onSelectDay: (day: number | null) => void;
  projects: ProjectCount[];
  /** A project key, see projectKey. */
  selectedProject: string | null;
  onSelectProject: (key: string | null) => void;
  onCreate: () => void;
}) {
  const { t } = useTranslation();
  return (
    <aside className='w-264px shrink-0 min-h-0 flex flex-col bg-1 border-r border-[var(--border-base)]'>
      <div className='shrink-0 flex items-center justify-between gap-8px px-16px h-56px'>
        <span className='text-15px font-600 text-t-primary truncate'>{t('todo.title')}</span>
        <Button size='small' type='primary' onClick={onCreate}>
          <span className='inline-flex items-center gap-6px'>
            <Plus theme='outline' fill='currentColor' size='14' />
            <span>{t('todo.new')}</span>
          </span>
        </Button>
      </div>
      <div className='flex-1 min-h-0 overflow-y-auto px-10px pb-16px'>
        <nav className='flex flex-col gap-2px'>
          {VIEWS.map((item) => (
            <NavRow
              key={item.key}
              label={t(`todo.tab.${item.key}`)}
              active={!heatmapActive && view === item.key && selectedDay === null}
              onClick={() => {
                onSelectDay(null);
                onViewChange(item.key);
              }}
            >
              <span className={classNames('shrink-0 flex', item.tone)}>{item.icon}</span>
              <span className='flex-1 min-w-0 truncate'>{t(`todo.tab.${item.key}`)}</span>
              <span
                className={classNames(
                  'text-12px tabular-nums',
                  item.key === 'focus' && counts.focus > 0 ? 'text-danger font-600' : 'text-t-tertiary'
                )}
              >
                {counts[item.key] || ''}
              </span>
            </NavRow>
          ))}
          <div className='mx-10px my-4px h-1px bg-[var(--border-light)]' />
          <NavRow label={t('todo.heatmap.title')} active={heatmapActive} onClick={onOpenHeatmap}>
            <span className='shrink-0 flex text-primary'>
              <Mosaic theme='outline' fill='currentColor' size='16' />
            </span>
            <span className='flex-1 min-w-0 truncate'>{t('todo.heatmap.title')}</span>
          </NavRow>
        </nav>

        <SectionTitle text={t('todo.nav.calendar')} />
        <div className='px-4px'>
          <MiniCalendar load={load} selectedDay={selectedDay} onSelectDay={onSelectDay} />
        </div>

        <SectionTitle
          text={t('todo.filter.project')}
          action={
            selectedProject !== null && (
              <Button size='mini' type='text' onClick={() => onSelectProject(null)}>
                {t('todo.filter.clear')}
              </Button>
            )
          }
        />
        {projects.length === 0 ? (
          <div className='px-10px text-12px text-t-tertiary'>{t('todo.filter.projectEmpty')}</div>
        ) : (
          <div className='flex flex-col gap-2px'>
            {projects.map((project) => {
              const name = project.name ?? t('todo.noProject');
              return (
                <NavRow
                  key={project.key}
                  label={name}
                  active={selectedProject === project.key}
                  onClick={() => onSelectProject(selectedProject === project.key ? null : project.key)}
                >
                  <span className='shrink-0 flex text-t-tertiary'>
                    <FolderClose theme='outline' fill='currentColor' size='16' />
                  </span>
                  <span className={classNames('flex-1 min-w-0 truncate', project.name === null && 'text-t-tertiary')}>
                    {name}
                  </span>
                  <span className='text-12px tabular-nums text-t-tertiary'>{project.count}</span>
                </NavRow>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
