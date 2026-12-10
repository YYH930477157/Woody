/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Button, Message, TimePicker } from '@arco-design/web-react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { NightDutyReadiness } from '@/common/types/todo/nightDuty';
import { DEFAULT_END, duration, nightEnd, nightError } from './nightModel';

const K = 'team.workbench.night';

/** Whether a night can start, the move into a worktree when the team needs it, and the end time. */
export default function NightStartPanel({
  team_id,
  ready,
  onChanged,
}: {
  team_id: string;
  ready: NightDutyReadiness;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [time, setTime] = useState(DEFAULT_END);
  const [busy, setBusy] = useState<'move' | 'start' | null>(null);
  const now = new Date();
  const end = nightEnd(time, now);

  const move = async () => {
    setBusy('move');
    try {
      const workspace = await ipcBridge.workbench.night.moveToWorktree.invoke({ team_id });
      Message.success(t(`${K}.move.done`, { workspace }));
      onChanged();
    } catch (error) {
      Message.error(nightError(t, error));
    } finally {
      setBusy(null);
    }
  };

  const start = async () => {
    if ('error' in end) return;
    setBusy('start');
    try {
      await ipcBridge.workbench.night.start.invoke({ team_id, until: end.until, until_label: end.label });
      Message.success(t(`${K}.start.started`, { until: end.label }));
      onChanged();
    } catch (error) {
      Message.error(nightError(t, error));
      onChanged();
    } finally {
      setBusy(null);
    }
  };

  if (ready.problem === 'notIsolated') {
    return (
      <div className='flex flex-col gap-10px' data-testid='night-move'>
        <Alert type='info' title={t(`${K}.move.title`)} content={t(`${K}.move.body`)} />
        <Button type='primary' loading={busy === 'move'} data-testid='night-move-btn' onClick={() => void move()}>
          {t(`${K}.move.go`)}
        </Button>
      </div>
    );
  }

  const blocking = ready.problem && ready.problem !== 'noWork' ? ready.problem : null;
  const span = 'error' in end ? null : duration(now.getTime(), end.until);
  const tomorrow = 'error' in end ? false : new Date(end.until).getDate() !== now.getDate();

  return (
    <div className='flex flex-col gap-12px' data-testid='night-start'>
      {ready.branch && (
        <div className='text-12px text-t-tertiary'>
          {t(`${K}.start.branch`, { branch: ready.branch, base: ready.base })}
          {(ready.behind ?? 0) > 0 && <div>{t(`${K}.start.behind`, { base: ready.base, count: ready.behind })}</div>}
        </div>
      )}
      {blocking && <Alert type='warning' content={t(`${K}.errors.${blocking}`)} data-testid='night-problem' />}

      <section className='flex flex-col gap-6px'>
        <div className='text-13px font-600 text-t-primary'>{t(`${K}.start.work`, { count: ready.work.length })}</div>
        {ready.work.length === 0 ? (
          <div className='text-12px text-t-tertiary' data-testid='night-no-work'>
            {t(`${K}.errors.noWork`)}
          </div>
        ) : (
          ready.work.map((item) => (
            <div
              key={item.key}
              className='flex gap-8px px-10px py-6px rd-8px bg-fill-1 text-13px'
              data-testid='night-work'
            >
              <span className='shrink-0 text-t-tertiary'>{item.key}</span>
              <span className='min-w-0 truncate text-t-primary' title={item.title}>
                {item.title}
              </span>
            </div>
          ))
        )}
      </section>

      <section className='flex flex-col gap-6px'>
        <div className='text-13px font-600 text-t-primary'>{t(`${K}.start.endAt`)}</div>
        <TimePicker
          format='HH:mm'
          value={dayjs(`2000-01-01 ${time}`)}
          onChange={(_text, picked) => {
            if (picked) setTime(picked.format('HH:mm'));
          }}
          allowClear={false}
          className='w-160px'
          data-testid='night-end-time'
        />
        <div className={`text-12px ${'error' in end ? 'text-danger' : 'text-t-tertiary'}`}>
          {'error' in end
            ? t(`${K}.start.${end.error}`)
            : t(`${K}.start.endHint`, {
                day: t(`${K}.start.${tomorrow ? 'tomorrow' : 'today'}`),
                time: end.label,
                hours: span?.hours ?? 0,
                minutes: span?.minutes ?? 0,
              })}
        </div>
      </section>

      <Button
        type='primary'
        loading={busy === 'start'}
        disabled={Boolean(ready.problem) || 'error' in end}
        data-testid='night-start-btn'
        onClick={() => void start()}
      >
        {t(`${K}.start.go`)}
      </Button>
    </div>
  );
}
