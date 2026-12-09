/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { Left, Right } from '@icon-park/react';
import classNames from 'classnames';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { HEAT_TONE, heatLevel, type DayLoad } from '../heatmapModel';
import { startOfDay } from '../todoModel';
import { HeatLegend } from './TodoHeatmap';
import styles from './TodoHeatmap.module.css';

/** Month calendar shaded by how many open todos are due each day. */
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
      <div className='flex items-center justify-between px-4px mb-4px'>
        <span className='text-13px font-600 text-t-primary'>{title}</span>
        <div className='flex items-center'>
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
      <div className='grid grid-cols-7 text-center'>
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
          const select = () => onSelectDay(selected ? null : day);
          const mark = (
            <span
              className={classNames(
                styles.cell,
                selected && styles.selected,
                'relative size-28px rd-6px flex-center text-12px tabular-nums',
                level > 0
                  ? HEAT_TONE[level as Exclude<typeof level, 0>]
                  : inMonth && day >= today
                    ? 'text-t-primary group-hover:bg-fill-2'
                    : inMonth
                      ? 'text-t-tertiary group-hover:bg-fill-2'
                      : 'text-t-disabled group-hover:bg-fill-2',
                level > 0 && !inMonth && 'opacity-50',
                (isToday || selected) && 'font-700'
              )}
            >
              {cell.date()}
              {isToday && (
                <i className='absolute bottom-3px left-1/2 -translate-x-1/2 block w-10px h-2px rd-1px bg-current' />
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
              className='h-32px flex-center cursor-pointer outline-none group'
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
      <div className='flex items-center justify-between gap-8px px-4px mt-6px'>
        <span className='text-11px text-t-tertiary truncate'>{t('todo.cal.heatHint')}</span>
        <HeatLegend />
      </div>
    </div>
  );
}
