/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { Refresh } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import type { PlaneConnectionView } from '@/common/types/todo/planeTypes';

/** The todo page header's Plane button: syncs every active connection; the tooltip shows each one's last sync. */
export default function PlaneSyncButton({
  connections,
  syncing,
  compact,
  onSync,
}: {
  /** Active connections only. */
  connections: PlaneConnectionView[];
  syncing: boolean;
  compact: boolean;
  onSync: () => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language || 'en-US';
  if (connections.length === 0) return null;
  const format = (time: number) =>
    new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(time));
  const failed = connections.some((connection) => connection.last_sync_error);
  const lines = connections.map((connection) => {
    if (!connection.last_sync_at) return t('todo.plane.tipNever', { name: connection.name });
    if (connection.last_sync_error) {
      return t('todo.plane.tipFailed', {
        name: connection.name,
        time: format(connection.last_sync_at),
        reason: t(`todo.plane.errors.${connection.last_sync_error}`),
      });
    }
    return t('todo.plane.tipOk', { name: connection.name, time: format(connection.last_sync_at) });
  });

  return (
    <Tooltip
      mini
      content={
        <div className='flex flex-col gap-2px'>
          {lines.map((line, index) => (
            <span key={index}>{line}</span>
          ))}
        </div>
      }
    >
      <Button size='small' loading={syncing} aria-label={t('todo.plane.sync')} onClick={onSync}>
        <span className='inline-flex items-center gap-6px'>
          <span className='relative flex'>
            <Refresh theme='outline' fill='currentColor' size='14' />
            {failed && <i className='absolute -right-2px -top-2px size-6px rd-full bg-danger' />}
          </span>
          {!compact && <span>{t('todo.plane.sync')}</span>}
        </span>
      </Button>
    </Tooltip>
  );
}
