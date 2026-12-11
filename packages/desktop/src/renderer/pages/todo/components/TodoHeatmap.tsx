/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import {
  buildHeatMatrix,
  HEAT_BUCKETS,
  heatItems,
  heatLevel,
  type HeatBucket,
  type HeatLevel,
  type HeatRow,
  type HeatSelection,
} from '../heatmapModel';
import type { TodoRowActions } from './TodoList';
import TodoRow from './TodoRow';
import styles from './TodoHeatmap.module.css';

// Project | six deadline columns | divider | waiting | divider | total. Waiting sits apart: it is blocked, not due.
const GRID = 'grid-cols-[minmax(140px,1.8fr)_repeat(6,minmax(40px,1fr))_10px_minmax(46px,1fr)_10px_44px]';
const GRID_COMPACT = 'grid-cols-[minmax(96px,1.3fr)_repeat(6,minmax(34px,1fr))_6px_minmax(38px,1fr)_6px_36px]';

type ActiveLevel = Exclude<HeatLevel, 0>;

const NORMAL_TONE: Record<ActiveLevel, string> = {
  1: styles.toneNormal1,
  2: styles.toneNormal2,
  3: styles.toneNormal3,
  4: styles.toneNormal4,
};

const OVERDUE_TONE: Record<ActiveLevel, string> = {
  1: styles.toneOverdue1,
  2: styles.toneOverdue2,
  3: styles.toneOverdue3,
  4: styles.toneOverdue4,
};

const WAITING_TONE: Record<ActiveLevel, string> = {
  1: styles.toneWaiting1,
  2: styles.toneWaiting2,
  3: styles.toneWaiting3,
  4: styles.toneWaiting4,
};

/** Returns the flat semantic tone class for a heatmap cell or calendar day. */
export function heatToneClass(kind: 'normal' | 'overdue' | 'waiting', level: ActiveLevel): string {
  if (kind === 'overdue') return OVERDUE_TONE[level];
  if (kind === 'waiting') return WAITING_TONE[level];
  return NORMAL_TONE[level];
}

const bucketToneKind = (bucket: HeatBucket): 'normal' | 'overdue' | 'waiting' =>
  bucket === 'overdue' ? 'overdue' : bucket === 'waiting' ? 'waiting' : 'normal';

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
      <i className={classNames('block size-10px rd-2px', styles.emptyCell)} />
      {([1, 2, 3, 4] as const).map((level) => (
        <i key={level} className={classNames('block size-10px rd-2px', NORMAL_TONE[level])} />
      ))}
      <span className='ml-2px'>{t('todo.heatmap.more')}</span>
    </span>
  );
}

function ColumnDivider() {
  return (
    <div className='h-full flex justify-center py-2px' aria-hidden='true'>
      <span className='w-1px h-full bg-[var(--border-base)]' />
    </div>
  );
}

function HeatCell({
  bucket,
  count,
  max,
  label,
  selected,
  dimmed,
  crosshair,
  onSelect,
  onHover,
}: {
  bucket: HeatBucket;
  count: number;
  max: number;
  label: string;
  selected: boolean;
  dimmed: boolean;
  crosshair: boolean;
  onSelect: () => void;
  onHover: () => void;
}) {
  const level = heatLevel(count, max);
  if (level === 0) {
    return (
      <div
        className={classNames(
          'h-32px rd-5px',
          styles.emptyCell,
          crosshair && styles.crosshair,
          dimmed && styles.dimmed
        )}
        onMouseEnter={onHover}
      />
    );
  }
  return (
    <Tooltip content={label} mini>
      <div
        {...pressable(onSelect, label, selected)}
        onMouseEnter={onHover}
        className={classNames(
          styles.cell,
          selected && styles.selected,
          dimmed && styles.dimmed,
          'h-32px rd-5px flex-center text-12px font-600 tabular-nums cursor-pointer',
          heatToneClass(bucketToneKind(bucket), level)
        )}
      >
        {count}
      </div>
    </Tooltip>
  );
}

/**
 * Plain-number total (row or column); totals are not shaded so they do not swamp the scale.
 * The outline of a picked row or column sits on its header, so a total only turns bold.
 */
function TotalCell({
  count,
  label,
  selected,
  dimmed,
  crosshair,
  onSelect,
}: {
  count: number;
  label: string;
  selected: boolean;
  dimmed?: boolean;
  crosshair?: boolean;
  onSelect: () => void;
}) {
  if (!count) {
    return (
      <div
        className={classNames(
          'h-32px rd-5px flex-center text-12px text-t-disabled',
          crosshair && styles.crosshair,
          dimmed && styles.dimmed
        )}
      >
        ·
      </div>
    );
  }
  return (
    <div
      {...pressable(onSelect, label, selected)}
      className={classNames(
        styles.cell,
        dimmed && styles.dimmed,
        'h-32px rd-5px flex-center text-12px tabular-nums cursor-pointer',
        selected
          ? 'bg-fill-2 text-t-primary font-600'
          : crosshair
            ? classNames(styles.crosshair, 'text-t-primary font-500')
            : 'text-t-secondary hover:bg-fill-2'
      )}
    >
      {count}
    </div>
  );
}

const sameSelection = (a: HeatSelection | null, b: HeatSelection) =>
  a !== null && a.rowKey === b.rowKey && a.bucket === b.bucket;

/**
 * Project x deadline heatmap of the open todos: flat semantic steps with overdue highlighted,
 * crosshair hover readout, and top summary filter chips. Picking any slice lists those todos below.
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
  const [hovered, setHovered] = useState<{ rowKey: string; bucket: HeatBucket } | null>(null);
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

  const hoveredRow = hovered ? matrix.rows.find((candidate) => candidate.key === hovered.rowKey) : undefined;
  const hoveredSummary =
    hovered && hoveredRow ? cellLabel(rowLabel(hoveredRow), hovered.bucket, hoveredRow.cells[hovered.bucket]) : '';

  const isCellRelevant = (rowKey: string, bucket: HeatBucket) => {
    if (!selection) return true;
    if (selection.rowKey !== null && selection.rowKey !== rowKey) return false;
    if (selection.bucket !== null && selection.bucket !== bucket) return false;
    return true;
  };

  // Deadline columns, then the waiting column after a hairline divider.
  const columns = (render: (bucket: HeatBucket) => React.ReactNode) =>
    HEAT_BUCKETS.flatMap((bucket) =>
      bucket === 'waiting'
        ? [<ColumnDivider key='gap-waiting' />, <React.Fragment key={bucket}>{render(bucket)}</React.Fragment>]
        : [<React.Fragment key={bucket}>{render(bucket)}</React.Fragment>]
    );

  const rowHeaderClass = (active: boolean, isHovered: boolean, dimmed?: boolean) =>
    classNames(
      styles.cell,
      active && styles.selected,
      dimmed && styles.dimmed,
      'h-32px min-w-0 flex items-center gap-8px px-8px rd-5px cursor-pointer text-13px',
      active
        ? 'bg-fill-2 text-t-primary font-600'
        : isHovered
          ? classNames(styles.crosshair, 'text-t-primary font-500')
          : 'text-t-primary hover:bg-fill-2'
    );

  const summaryFilters: Array<{
    key: string;
    label: string;
    count: number;
    dot?: string;
    toneClass: string;
    target: HeatSelection;
  }> = [
    {
      key: 'all',
      label: t('todo.heatmap.allOpen'),
      count: matrix.total,
      toneClass: 'text-t-primary',
      target: { rowKey: null, bucket: null },
    },
    {
      key: 'overdue',
      label: bucketLabel('overdue'),
      count: matrix.columnTotals.overdue,
      dot: 'bg-danger',
      toneClass: matrix.columnTotals.overdue > 0 ? 'text-danger' : 'text-t-tertiary',
      target: { rowKey: null, bucket: 'overdue' },
    },
    {
      key: 'today',
      label: bucketLabel('today'),
      count: matrix.columnTotals.today,
      dot: 'bg-warning',
      toneClass: matrix.columnTotals.today > 0 ? 'text-t-primary' : 'text-t-tertiary',
      target: { rowKey: null, bucket: 'today' },
    },
    {
      key: 'waiting',
      label: bucketLabel('waiting'),
      count: matrix.columnTotals.waiting,
      dot: 'bg-fill-4',
      toneClass: 'text-t-secondary',
      target: { rowKey: null, bucket: 'waiting' },
    },
  ];

  return (
    <div className='flex flex-col gap-14px'>
      {matrix.total > 0 && (
        <div className='flex flex-wrap items-center gap-6px' data-testid='todo-heatmap-metrics'>
          {summaryFilters.map((chip) => {
            const active = sameSelection(selection, chip.target);
            return (
              <div
                key={chip.key}
                {...pressable(() => toggle(chip.target), `${chip.label} ${chip.count}`, active)}
                data-testid={`todo-heatmap-metric-${chip.key}`}
                className={classNames(
                  'h-28px px-10px rd-6px inline-flex items-center gap-6px text-12px cursor-pointer select-none',
                  styles.metricChip,
                  active && styles.metricChipActive
                )}
              >
                {chip.dot && <i className={classNames('block size-6px rd-full shrink-0', chip.dot)} />}
                <span className={active ? 'text-t-primary font-500' : 'text-t-secondary'}>{chip.label}</span>
                <span className={classNames('font-600 tabular-nums', chip.toneClass)}>{chip.count}</span>
              </div>
            );
          })}
        </div>
      )}

      <section
        className={classNames(
          'rd-8px border border-solid border-[var(--border-base)] bg-base',
          compact ? 'p-10px' : 'px-16px py-14px'
        )}
      >
        <div className='flex flex-wrap items-center justify-between gap-8px mb-12px'>
          <div className='flex items-center gap-10px min-w-0'>
            <span className='text-13px font-600 text-t-primary truncate'>{t('todo.heatmap.matrixTitle')}</span>
            {hoveredSummary && (
              <span className='text-12px text-t-tertiary truncate' data-testid='todo-heatmap-hover'>
                {hoveredSummary}
              </span>
            )}
          </div>
          <div className='flex flex-wrap items-center gap-12px'>
            <div className='hidden sm:inline-flex items-center gap-10px text-11px text-t-tertiary'>
              <span className='inline-flex items-center gap-4px'>
                <i className={classNames('block size-8px rd-2px', OVERDUE_TONE[4])} />
                <span>{bucketLabel('overdue')}</span>
              </span>
              <span className='inline-flex items-center gap-4px'>
                <i className={classNames('block size-8px rd-2px', NORMAL_TONE[4])} />
                <span>{t('todo.heatmap.scheduled')}</span>
              </span>
              <span className='inline-flex items-center gap-4px'>
                <i className={classNames('block size-8px rd-2px', WAITING_TONE[3])} />
                <span>{bucketLabel('waiting')}</span>
              </span>
            </div>
            <HeatLegend />
          </div>
        </div>
        {matrix.total === 0 ? (
          <div className='py-36px text-center text-13px text-t-tertiary'>{t('todo.heatmap.empty')}</div>
        ) : (
          // Padding inside the scroller keeps the selection outline from being clipped.
          <div className='overflow-x-auto p-4px -m-4px'>
            <div
              className={classNames('grid gap-4px items-center', compact ? GRID_COMPACT : GRID)}
              onMouseLeave={() => setHovered(null)}
            >
              {/* Column headers */}
              <span className='px-8px text-11px text-t-tertiary'>{t('todo.filter.project')}</span>
              {columns((bucket) => {
                const active = sameSelection(selection, { rowKey: null, bucket });
                const colHovered = hovered?.bucket === bucket;
                return (
                  <div
                    {...pressable(() => toggle({ rowKey: null, bucket }), bucketLabel(bucket), active)}
                    onMouseEnter={() => setHovered(null)}
                    className={classNames(
                      styles.cell,
                      active && styles.selected,
                      'h-26px px-4px rd-5px flex-center gap-4px cursor-pointer text-12px truncate',
                      bucket === 'overdue'
                        ? 'text-danger font-500'
                        : active || colHovered
                          ? 'text-t-primary font-500'
                          : 'text-t-tertiary',
                      active ? 'bg-fill-2' : colHovered ? styles.crosshair : 'hover:bg-fill-2'
                    )}
                  >
                    {bucket === 'today' && <i className='block size-5px rd-full bg-warning shrink-0' />}
                    <span className='truncate'>{bucketLabel(bucket)}</span>
                  </div>
                );
              })}
              <ColumnDivider />
              <div className='h-26px flex-center text-12px text-t-tertiary'>{t('todo.heatmap.total')}</div>

              {/* Column totals */}
              <div
                {...pressable(
                  () => toggle({ rowKey: null, bucket: null }),
                  t('todo.heatmap.allOpen'),
                  sameSelection(selection, { rowKey: null, bucket: null })
                )}
                className={rowHeaderClass(sameSelection(selection, { rowKey: null, bucket: null }), false)}
              >
                <span className='truncate text-t-secondary'>{t('todo.heatmap.total')}</span>
              </div>
              {columns((bucket) => (
                <TotalCell
                  count={matrix.columnTotals[bucket]}
                  label={totalLabel(bucketLabel(bucket))}
                  selected={sameSelection(selection, { rowKey: null, bucket })}
                  crosshair={hovered?.bucket === bucket}
                  onSelect={() => toggle({ rowKey: null, bucket })}
                />
              ))}
              <ColumnDivider />
              <div className='h-32px flex-center text-12px font-600 text-t-primary tabular-nums'>{matrix.total}</div>
              <div className='col-span-full h-1px my-4px bg-[var(--border-base)]' />

              {/* One row per project */}
              {matrix.rows.map((row) => {
                const name = rowLabel(row);
                const rowActive = sameSelection(selection, { rowKey: row.key, bucket: null });
                const rowHovered = hovered?.rowKey === row.key;
                const rowDimmed = Boolean(selection && selection.rowKey !== null && selection.rowKey !== row.key);
                return (
                  <React.Fragment key={row.key}>
                    <Tooltip content={name} mini position='left'>
                      <div
                        {...pressable(() => toggle({ rowKey: row.key, bucket: null }), name, rowActive)}
                        onMouseEnter={() => setHovered(null)}
                        className={rowHeaderClass(rowActive, rowHovered, rowDimmed)}
                      >
                        <span className={classNames('truncate', row.project === null && 'text-t-tertiary')}>
                          {name}
                        </span>
                      </div>
                    </Tooltip>
                    {columns((bucket) => (
                      <HeatCell
                        bucket={bucket}
                        count={row.cells[bucket]}
                        max={matrix.max}
                        label={cellLabel(name, bucket, row.cells[bucket])}
                        selected={sameSelection(selection, { rowKey: row.key, bucket })}
                        dimmed={Boolean(selection) && !isCellRelevant(row.key, bucket)}
                        crosshair={hovered?.rowKey === row.key || hovered?.bucket === bucket}
                        onSelect={() => toggle({ rowKey: row.key, bucket })}
                        onHover={() => setHovered({ rowKey: row.key, bucket })}
                      />
                    ))}
                    <ColumnDivider />
                    <TotalCell
                      count={row.total}
                      label={totalLabel(name)}
                      selected={rowActive}
                      dimmed={rowDimmed}
                      crosshair={rowHovered}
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
            <div className='flex items-center gap-8px px-2px'>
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
              <div className='rd-8px border border-solid border-[var(--border-base)] bg-base overflow-hidden'>
                {picked.map((item, index) => (
                  <div
                    key={item.id}
                    className={classNames(index > 0 && 'border-t border-solid border-[var(--border-light)]')}
                  >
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
