/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { Left, Right } from '@renderer/components/icons';
import classNames from 'classnames';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { heatLevel, type DayLoad } from '../heatmapModel';
import { startOfDay } from '../todoModel';
import { HeatLegend, heatToneClass } from './TodoHeatmap';
import styles from './TodoHeatmap.module.css';

/** Flat month calendar shaded by open todos due each day, with past-due days highlighted. */
export default function MiniCalendar({
  load,
  selectedDay,
  onSelectDay,
}: {
  load: Map<number, DayLoad>;
  selectedDay: number | null;
  onSelectDay: (day: number | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language || 'en-US';
  const [month, setMonth] = useState(() => dayjs().startOf('month'));
  const today = startOfDay(Date.now());
  const cells = useMemo(() => {
    const start = month.startOf('week');
    return Array.from({ length: 42 }, (_, index) => start.add(index, 'day'));
  }, [month]);
  const weekdays = useMemo(() => {
    const format = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
    return cells.slice(0, 7).map((cell) => format.format(cell.toDate()));
  }, [cells, locale]);
  // The scale follows the busiest day on screen.
  const max = useMemo(
    () => cells.reduce((most, cell) => Math.max(most, load.get(cell.valueOf())?.total ?? 0), 0),
    [cells, load]
  );
  const title = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(month.toDate());

  const dayTip = (day: number, entry: DayLoad) =>
    [
      t('todo.cal.load', { count: entry.total }),
      entry.waiting > 0 && t('todo.cal.loadWaiting', { count: entry.waiting }),
      day < today && t('todo.cal.pastDue'),
    ]
      .filter(Boolean)
      .join(' · ');

  return (
    <div className='select-none'>
      <div className='flex items-center justify-between px-4px mb-6px'>
        <span className='text-13px font-600 text-t-primary'>{title}</span>
        <div className='flex items-center gap-2px'>
          <Tooltip content={t('todo.cal.prev')} mini>
            <Button
              size='mini'
              type='text'
              aria-label={t('todo.cal.prev')}
              icon={<Left theme='outline' fill='currentColor' size='14' />}
              onClick={() => setMonth((current) => current.subtract(1, 'month'))}
            />
          </Tooltip>
          <Button
            size='mini'
            type='text'
            onClick={() => {
              setMonth(dayjs().startOf('month'));
              onSelectDay(today);
            }}
          >
            {t('todo.cal.today')}
          </Button>
          <Tooltip content={t('todo.cal.next')} mini>
            <Button
              size='mini'
              type='text'
              aria-label={t('todo.cal.next')}
              icon={<Right theme='outline' fill='currentColor' size='14' />}
              onClick={() => setMonth((current) => current.add(1, 'month'))}
            />
          </Tooltip>
        </div>
      </div>
      <div className='grid grid-cols-7 gap-y-2px text-center'>
        {weekdays.map((weekday, index) => (
          <div key={index} className='h-22px leading-22px text-11px text-t-tertiary'>
            {weekday}
          </div>
        ))}
        {cells.map((cell) => {
          const day = cell.valueOf();
          const inMonth = cell.month() === month.month();
          const isToday = day === today;
          const selected = day === selectedDay;
          const entry = load.get(day);
          const level = heatLevel(entry?.total ?? 0, max);
          const overdueDay = Boolean(entry && day < today);
          const waitingOnly = Boolean(entry && !overdueDay && entry.waiting === entry.total);
          const select = () => onSelectDay(selected ? null : day);
          const mark = (
            <span
              className={classNames(
                styles.cell,
                selected && styles.selected,
                isToday && !selected && styles.todayRing,
                'relative size-28px rd-6px flex-center text-12px tabular-nums',
                level > 0
                  ? heatToneClass(
                      overdueDay ? 'overdue' : waitingOnly ? 'waiting' : 'normal',
                      level as Exclude<typeof level, 0>
                    )
                  : inMonth && day >= today
                    ? 'text-t-primary group-hover:bg-fill-2'
                    : inMonth
                      ? 'text-t-tertiary group-hover:bg-fill-2'
                      : 'text-t-disabled group-hover:bg-fill-2',
                level > 0 && !inMonth && 'opacity-50',
                (isToday || selected) && 'font-600'
              )}
            >
              {cell.date()}
              {overdueDay && (
                <i
                  className={classNames(
                    'absolute bottom-2px left-1/2 -translate-x-1/2 block size-4px rd-full',
                    level >= 3 ? 'bg-current opacity-85' : 'bg-danger'
                  )}
                />
              )}
              {!overdueDay && entry && entry.waiting > 0 && (
                <i className='absolute bottom-2px left-1/2 -translate-x-1/2 block size-4px rd-full bg-warning' />
              )}
            </span>
          );
          return (
            <div
              key={day}
              role='button'
              tabIndex={0}
              aria-pressed={selected}
              aria-label={cell.format('YYYY-MM-DD')}
              className='h-30px flex-center cursor-pointer outline-none group'
              onClick={select}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  select();
                }
              }}
            >
              {entry ? (
                <Tooltip content={dayTip(day, entry)} mini>
                  {mark}
                </Tooltip>
              ) : (
                mark
              )}
            </div>
          );
        })}
      </div>
      <div className='flex items-center justify-between gap-8px px-4px mt-8px'>
        <span className='inline-flex items-center gap-4px text-11px text-t-tertiary truncate'>
          <i className='block size-5px rd-full bg-danger shrink-0' />
          <span className='truncate'>{t('todo.cal.heatHint')}</span>
        </span>
        <HeatLegend />
      </div>
    </div>
  );
}
