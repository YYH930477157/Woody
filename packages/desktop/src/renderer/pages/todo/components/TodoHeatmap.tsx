/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import {
  buildHeatMatrix,
  HEAT_BUCKETS,
  HEAT_TONE,
  heatItems,
  heatLevel,
  type HeatBucket,
  type HeatRow,
  type HeatSelection,
} from '../heatmapModel';
import type { TodoRowActions } from './TodoList';
import TodoRow from './TodoRow';
import styles from './TodoHeatmap.module.css';

// Project | six deadline columns | gap | waiting | gap | total. Waiting sits apart: it is blocked, not due.
const GRID = 'grid-cols-[minmax(140px,1.8fr)_repeat(6,minmax(36px,1fr))_6px_minmax(36px,1fr)_6px_44px]';
const GRID_COMPACT = 'grid-cols-[minmax(96px,1.3fr)_repeat(6,minmax(32px,1fr))_4px_minmax(32px,1fr)_4px_36px]';

/** Enter / Space activation for the div-based hit targets. */
function pressable(onActivate: () => void, label: string, pressed: boolean) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    'aria-label': label,
    'aria-pressed': pressed,
    onClick: onActivate,
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onActivate();
      }
    },
  };
}

/** "Less [] [] [] [] More" key for the heat ramp. */
export function HeatLegend() {
  const { t } = useTranslation();
  return (
    <span className='inline-flex items-center gap-3px text-11px text-t-tertiary whitespace-nowrap'>
      <span className='mr-2px'>{t('todo.heatmap.less')}</span>
      <i className='block size-10px rd-2px bg-fill-2' />
      {([1, 2, 3, 4] as const).map((level) => (
        <i key={level} className={classNames('block size-10px rd-2px', HEAT_TONE[level])} />
      ))}
      <span className='ml-2px'>{t('todo.heatmap.more')}</span>
    </span>
  );
}

function HeatCell({
  count,
  max,
  label,
  selected,
  onSelect,
}: {
  count: number;
  max: number;
  label: string;
  selected: boolean;
  onSelect: () => void;
}) {
  const level = heatLevel(count, max);
  if (level === 0) return <div className='h-30px rd-4px bg-fill-1' />;
  return (
    <Tooltip content={label} mini>
      <div
        {...pressable(onSelect, label, selected)}
        className={classNames(
          styles.cell,
          selected && styles.selected,
          'h-30px rd-4px flex-center text-12px font-600 tabular-nums cursor-pointer',
          HEAT_TONE[level]
        )}
      >
        {count}
      </div>
    </Tooltip>
  );
}

/**
 * Plain-number total (row or column); totals are not shaded so they do not swamp the scale.
 * The ring of a picked row or column sits on its header, so a total only turns bold.
 */
function TotalCell({
  count,
  label,
  selected,
  onSelect,
}: {
  count: number;
  label: string;
  selected: boolean;
  onSelect: () => void;
}) {
  if (!count) return <div className='h-30px flex-center text-12px text-t-disabled'>·</div>;
  return (
    <div
      {...pressable(onSelect, label, selected)}
      className={classNames(
        styles.cell,
        'h-30px rd-4px flex-center text-12px tabular-nums cursor-pointer',
        selected ? 'bg-fill-2 text-t-primary font-600' : 'text-t-secondary hover:bg-fill-2'
      )}
    >
      {count}
    </div>
  );
}

const sameSelection = (a: HeatSelection | null, b: HeatSelection) =>
  a !== null && a.rowKey === b.rowKey && a.bucket === b.bucket;

/**
 * Project x deadline heatmap of the open todos: darker cells hold more todos. Picking a cell, a
 * project or a column lists those todos below, where they can be ticked off or opened.
 */
export default function TodoHeatmap({
  items,
  selection,
  onSelect,
  selectedId,
  actions,
  compact,
}: {
  /** Open todos after the project and search filters. */
  items: ITodoItem[];
  selection: HeatSelection | null;
  onSelect: (selection: HeatSelection | null) => void;
  selectedId: string | null;
  actions: TodoRowActions;
  compact: boolean;
}) {
  const { t } = useTranslation();
  const matrix = useMemo(() => buildHeatMatrix(items), [items]);
  const picked = useMemo(() => (selection ? heatItems(items, selection) : []), [items, selection]);

  const bucketLabel = (bucket: HeatBucket) => t(`todo.heatmap.bucket.${bucket}`);
  const rowLabel = (row: Pick<HeatRow, 'project'>) => row.project ?? t('todo.noProject');
  const toggle = (next: HeatSelection) => onSelect(sameSelection(selection, next) ? null : next);
  const rowName = (rowKey: string | null) => {
    if (rowKey === null) return null;
    const row = matrix.rows.find((candidate) => candidate.key === rowKey);
    return row ? rowLabel(row) : null;
  };
  const selectionTitle = selection
    ? [rowName(selection.rowKey), selection.bucket && bucketLabel(selection.bucket)].filter(Boolean).join(' · ') ||
      t('todo.heatmap.allOpen')
    : '';
  const cellLabel = (name: string, bucket: HeatBucket, count: number) =>
    t('todo.heatmap.cellTip', { name, bucket: bucketLabel(bucket), count });
  const totalLabel = (name: string) => `${name} · ${t('todo.heatmap.total')}`;

  // Deadline columns, then the waiting column after a spacer.
  const columns = (render: (bucket: HeatBucket) => React.ReactNode) =>
    HEAT_BUCKETS.flatMap((bucket) =>
      bucket === 'waiting'
        ? [<span key='gap-waiting' />, <React.Fragment key={bucket}>{render(bucket)}</React.Fragment>]
        : [<React.Fragment key={bucket}>{render(bucket)}</React.Fragment>]
    );

  const rowHeaderClass = (active: boolean) =>
    classNames(
      styles.cell,
      active && styles.selected,
      'h-30px min-w-0 flex items-center gap-8px px-6px rd-6px cursor-pointer text-13px',
      active ? 'text-t-primary font-600' : 'text-t-primary hover:bg-fill-2'
    );

  return (
    <div className='flex flex-col gap-16px'>
      <section
        className={classNames('rd-12px border border-[var(--border-base)]', compact ? 'p-10px' : 'px-16px py-14px')}
      >
        <div className='flex items-center justify-between gap-12px mb-10px'>
          <span className='text-13px font-600 text-t-primary truncate'>{t('todo.heatmap.matrixTitle')}</span>
          <HeatLegend />
        </div>
        {matrix.total === 0 ? (
          <div className='py-36px text-center text-13px text-t-tertiary'>{t('todo.heatmap.empty')}</div>
        ) : (
          // Padding inside the scroller keeps the selection ring from being clipped.
          <div className='overflow-x-auto p-4px -m-4px'>
            <div className={classNames('grid gap-2px items-center', compact ? GRID_COMPACT : GRID)}>
              {/* Column headers */}
              <span />
              {columns((bucket) => {
                const active = sameSelection(selection, { rowKey: null, bucket });
                return (
                  <div
                    {...pressable(() => toggle({ rowKey: null, bucket }), bucketLabel(bucket), active)}
                    className={classNames(
                      styles.cell,
                      active && styles.selected,
                      'h-26px px-2px rd-4px flex-center cursor-pointer text-12px truncate',
                      bucket === 'overdue' ? 'text-danger font-500' : 'text-t-tertiary',
                      !active && 'hover:bg-fill-2'
                    )}
                  >
                    <span className='truncate'>{bucketLabel(bucket)}</span>
                  </div>
                );
              })}
              <span />
              <div className='h-26px flex-center text-12px text-t-tertiary'>{t('todo.heatmap.total')}</div>

              {/* Column totals */}
              <div
                {...pressable(
                  () => toggle({ rowKey: null, bucket: null }),
                  t('todo.heatmap.allOpen'),
                  sameSelection(selection, { rowKey: null, bucket: null })
                )}
                className={rowHeaderClass(sameSelection(selection, { rowKey: null, bucket: null }))}
              >
                <span className='truncate text-t-secondary'>{t('todo.heatmap.total')}</span>
              </div>
              {columns((bucket) => (
                <TotalCell
                  count={matrix.columnTotals[bucket]}
                  label={totalLabel(bucketLabel(bucket))}
                  selected={sameSelection(selection, { rowKey: null, bucket })}
                  onSelect={() => toggle({ rowKey: null, bucket })}
                />
              ))}
              <span />
              <div className='h-30px flex-center text-12px font-600 text-t-primary tabular-nums'>{matrix.total}</div>
              <div className='col-span-full h-1px my-4px bg-[var(--border-light)]' />

              {/* One row per project */}
              {matrix.rows.map((row) => {
                const name = rowLabel(row);
                const rowActive = sameSelection(selection, { rowKey: row.key, bucket: null });
                return (
                  <React.Fragment key={row.key}>
                    <Tooltip content={name} mini position='left'>
                      <div
                        {...pressable(() => toggle({ rowKey: row.key, bucket: null }), name, rowActive)}
                        className={rowHeaderClass(rowActive)}
                      >
                        <span className={classNames('truncate', row.project === null && 'text-t-tertiary')}>
                          {name}
                        </span>
                      </div>
                    </Tooltip>
                    {columns((bucket) => (
                      <HeatCell
                        count={row.cells[bucket]}
                        max={matrix.max}
                        label={cellLabel(name, bucket, row.cells[bucket])}
                        selected={sameSelection(selection, { rowKey: row.key, bucket })}
                        onSelect={() => toggle({ rowKey: row.key, bucket })}
                      />
                    ))}
                    <span />
                    <TotalCell
                      count={row.total}
                      label={totalLabel(name)}
                      selected={rowActive}
                      onSelect={() => toggle({ rowKey: row.key, bucket: null })}
                    />
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {matrix.total > 0 &&
        (selection ? (
          <section className='flex flex-col gap-8px'>
            <div className='flex items-center gap-8px px-4px'>
              <h3 className='m-0 min-w-0 truncate text-13px font-600 text-t-primary'>{selectionTitle}</h3>
              <span className='text-12px text-t-tertiary tabular-nums'>{picked.length}</span>
              <span className='flex-1' />
              <Button size='mini' type='text' onClick={() => onSelect(null)}>
                {t('todo.heatmap.clearSelection')}
              </Button>
            </div>
            {picked.length === 0 ? (
              <div className='py-24px text-center text-13px text-t-tertiary'>{t('todo.heatmap.selectionEmpty')}</div>
            ) : (
              <div className='rd-12px border border-[var(--border-base)] overflow-hidden'>
                {picked.map((item, index) => (
                  <div key={item.id} className={classNames(index > 0 && 'border-t border-[var(--border-light)]')}>
                    <TodoRow
                      item={item}
                      selected={item.id === selectedId}
                      onSelect={() => actions.onSelect(item)}
                      onToggle={(done) => actions.onToggle(item, done)}
                      onUnblock={() => actions.onUnblock(item)}
                      onEdit={() => actions.onEdit(item)}
                      onRemove={() => actions.onRemove(item)}
                    />
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : (
          <div className='py-8px text-center text-13px text-t-tertiary'>{t('todo.heatmap.hint')}</div>
        ))}
    </div>
  );
}
