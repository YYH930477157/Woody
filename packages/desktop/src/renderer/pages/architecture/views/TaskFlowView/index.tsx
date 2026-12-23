/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Checkbox, Empty, Tag } from '@arco-design/web-react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { CodebaseMemoryInspection } from '@/common/types/codebaseMemory/types';
import styles from './TaskFlowView.module.css';

type TaskFlowViewProps = {
  inspection: CodebaseMemoryInspection;
  onInspectSymbol: (symbol: string) => void;
};

export const TaskFlowView: React.FC<TaskFlowViewProps> = ({ inspection, onInspectSymbol }) => {
  const { t } = useTranslation();
  const [expertFilter, setExpertFilter] = useState<string>('all');
  const [onlyConstrained, setOnlyConstrained] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string>(() => inspection.tasks[0]?.id ?? '__all__');
  const [selectedTableName, setSelectedTableName] = useState<string>(
    () => inspection.tasks[0]?.tables[0] ?? inspection.tables[0]?.name ?? ''
  );

  const expertNameById = useMemo(
    () => new Map(inspection.experts.map((expert) => [expert.id, expert.name] as const)),
    [inspection.experts]
  );

  const visibleTables = useMemo(() => {
    if (selectedTaskId === '__all__' || inspection.tasks.length === 0) return inspection.tables;
    const task = inspection.tasks.find((item) => item.id === selectedTaskId);
    if (!task || task.tables.length === 0) return inspection.tables;
    const wanted = new Set(task.tables);
    return inspection.tables.filter((tb) => wanted.has(tb.name));
  }, [inspection.tables, inspection.tasks, selectedTaskId]);

  const activeTable = useMemo(
    () => visibleTables.find((tb) => tb.name === selectedTableName) ?? visibleTables[0] ?? null,
    [selectedTableName, visibleTables]
  );

  const filteredEntries = useMemo(() => {
    if (!activeTable) return [];
    return activeTable.entries.filter((entry) => {
      if (expertFilter === '__none__' && entry.expertIds.length > 0) return false;
      if (expertFilter !== 'all' && expertFilter !== '__none__' && !entry.expertIds.includes(expertFilter)) {
        return false;
      }
      if (onlyConstrained && !entry.cond && !entry.note) return false;
      return true;
    });
  }, [activeTable, expertFilter, onlyConstrained]);

  if (inspection.tasks.length === 0 && inspection.tables.length === 0) {
    return (
      <div className='flex-1 flex items-center justify-center p-24px' data-testid='arch-flow-view'>
        <Empty description={t('conversation.codebaseMemory.workbench.flow.empty')} />
      </div>
    );
  }

  return (
    <div className={styles.root} data-testid='arch-flow-view'>
      <div className={styles.toolbar}>
        <span className='text-12px text-t-tertiary font-600'>
          {t('conversation.codebaseMemory.workbench.flow.filterByExpert')}
        </span>
        <Button
          size='mini'
          type={expertFilter === 'all' ? 'primary' : 'secondary'}
          onClick={() => setExpertFilter('all')}
        >
          {t('conversation.codebaseMemory.workbench.flow.allExperts')}
        </Button>
        {inspection.experts.map((expert) => (
          <Button
            key={expert.id}
            size='mini'
            type={expertFilter === expert.id ? 'primary' : 'secondary'}
            onClick={() => setExpertFilter(expert.id)}
          >
            {expert.name}
          </Button>
        ))}
        <Button
          size='mini'
          type={expertFilter === '__none__' ? 'primary' : 'secondary'}
          onClick={() => setExpertFilter('__none__')}
        >
          {t('conversation.codebaseMemory.modules.noExpert')}
        </Button>
        <div className='ml-auto'>
          <Checkbox checked={onlyConstrained} onChange={setOnlyConstrained}>
            <span className='text-12px text-t-secondary'>
              {t('conversation.codebaseMemory.workbench.flow.onlyConstrained')}
            </span>
          </Checkbox>
        </div>
      </div>

      <div className={styles.columns}>
        <div className={styles.col}>
          <div className={styles.colHead}>
            <span>{t('conversation.codebaseMemory.workbench.flow.tasksCol')}</span>
            <span className='font-mono'>{inspection.tasks.length}</span>
          </div>
          <div className={styles.colScroll}>
            <div
              role='button'
              tabIndex={0}
              className={classNames(styles.card, selectedTaskId === '__all__' && styles.cardActive)}
              onClick={() => setSelectedTaskId('__all__')}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  setSelectedTaskId('__all__');
                }
              }}
            >
              <div className='font-600 text-12px text-t-primary'>
                {t('conversation.codebaseMemory.workbench.flow.allTables')}
              </div>
              <div className='text-11px text-t-tertiary mt-2px'>
                {t('conversation.codebaseMemory.workbench.flow.tableCount', { count: inspection.tables.length })}
              </div>
            </div>
            {inspection.tasks.map((task) => (
              <div
                key={task.id}
                role='button'
                tabIndex={0}
                className={classNames(styles.card, selectedTaskId === task.id && styles.cardActive)}
                onClick={() => {
                  setSelectedTaskId(task.id);
                  if (task.tables[0]) setSelectedTableName(task.tables[0]);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setSelectedTaskId(task.id);
                    if (task.tables[0]) setSelectedTableName(task.tables[0]);
                  }
                }}
              >
                <div className='font-600 text-12px font-mono text-t-primary truncate'>{task.name}</div>
                {task.boot && (
                  <div className='text-11px text-t-secondary mt-3px truncate'>
                    {t('conversation.codebaseMemory.workbench.flow.bootPath')}
                  </div>
                )}
                {task.waits.length > 0 && (
                  <div className='text-11px font-mono text-t-secondary mt-3px truncate'>{task.waits.join(', ')}</div>
                )}
                <div className='text-11px font-mono text-t-tertiary mt-2px truncate'>
                  {task.site} · {task.tables.length}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className={styles.col}>
          <div className={styles.colHead}>
            <span>{t('conversation.codebaseMemory.workbench.flow.tablesCol')}</span>
            <span className='font-mono'>{visibleTables.length}</span>
          </div>
          <div className={styles.colScroll}>
            {visibleTables.map((table) => (
              <div
                key={`${table.file}:${table.name}`}
                role='button'
                tabIndex={0}
                className={classNames(styles.card, activeTable?.name === table.name && styles.cardActive)}
                onClick={() => setSelectedTableName(table.name)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setSelectedTableName(table.name);
                  }
                }}
              >
                <div className='font-600 text-12px font-mono text-t-primary truncate'>{table.name}</div>
                <div className='text-11px font-mono text-t-tertiary mt-3px truncate'>
                  {table.file}:{table.line} · {table.entries.length}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className={styles.col}>
          <div className={styles.colHead}>
            <span className='font-mono truncate'>
              {activeTable
                ? `${activeTable.name} · ${t('conversation.codebaseMemory.workbench.flow.entriesCol')}`
                : t('conversation.codebaseMemory.workbench.flow.entriesCol')}
            </span>
            <span className='text-11px font-400 text-t-tertiary'>
              {t('conversation.codebaseMemory.workbench.flow.clickToInspect')}
            </span>
          </div>
          <div className={styles.colScroll}>
            {filteredEntries.length === 0 ? (
              <Empty description={t('conversation.codebaseMemory.workbench.flow.noMatchingEntries')} />
            ) : (
              filteredEntries.map((entry) => (
                <div
                  key={`${entry.seq}-${entry.fn}`}
                  role='button'
                  tabIndex={0}
                  className={styles.entryRow}
                  onClick={() => onInspectSymbol(entry.fn)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onInspectSymbol(entry.fn);
                    }
                  }}
                >
                  <span className={styles.seqBadge}>{entry.seq}</span>
                  <div className='flex-1 min-w-0'>
                    <div className='flex items-center gap-6px flex-wrap'>
                      <span className='font-600 text-12.5px font-mono text-t-primary'>{entry.fn}</span>
                      {entry.cond ? (
                        <Tag size='small' color='arcoblue'>
                          {entry.cond}
                        </Tag>
                      ) : null}
                      {entry.note ? (
                        <Tag size='small' color='orange'>
                          {entry.note}
                        </Tag>
                      ) : null}
                    </div>
                    {entry.file && (
                      <div className='text-11px font-mono text-t-tertiary mt-2px truncate'>
                        {entry.file}
                        {entry.line ? `:${entry.line}` : ''}
                      </div>
                    )}
                  </div>
                  <div className='flex items-center gap-4px shrink-0'>
                    {entry.expertIds.length > 0 ? (
                      entry.expertIds.map((id) => (
                        <Tag key={id} size='small' color='green'>
                          {expertNameById.get(id) ?? id}
                        </Tag>
                      ))
                    ) : (
                      <Tag size='small'>{t('conversation.codebaseMemory.modules.noExpert')}</Tag>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
