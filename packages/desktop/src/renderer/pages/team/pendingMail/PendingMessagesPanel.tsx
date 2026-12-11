/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { Down, Mail, Up } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { useTeamPendingMail } from './PendingMailContext';
import WithdrawMessageButton from './WithdrawMessageButton';

const previewOf = (content: string): string => content.replace(/\s+/g, ' ').trim();

/**
 * Sits above a member's send box and lists the messages other members sent it
 * that it has not consumed yet, so a stale one can be withdrawn before the
 * member answers it.
 */
const PendingMessagesPanel: React.FC<{ slot_id: string }> = ({ slot_id }) => {
  const { t } = useTranslation();
  const pendingMail = useTeamPendingMail();
  const [collapsed, setCollapsed] = useState(false);
  const messages = pendingMail?.bySlot[slot_id] ?? [];
  if (!pendingMail || messages.length === 0) return null;

  const title = t('team.withdraw.panelTitle');
  // Mail that reaches a member mid-turn is handed over together when the turn ends, not one by one.
  const queuedCount = messages.filter((message) => !pendingMail.activeMessageIds.has(message.id)).length;
  const queueHint =
    pendingMail.busySlots.has(slot_id) && queuedCount > 0
      ? t('team.withdraw.queuedHint', { name: pendingMail.nameOf(slot_id), count: queuedCount })
      : undefined;
  return (
    <div className='relative z-1 mb--12px px-8px pt-8px pb-12px' data-testid='team-pending-messages'>
      <div
        aria-label={title}
        className='overflow-hidden rd-t-18px border b-solid'
        style={{
          borderColor: 'color-mix(in srgb, var(--color-border-2) 56%, transparent)',
          background: 'color-mix(in srgb, var(--color-fill-1) 84%, var(--color-bg-1))',
        }}
      >
        <div className='flex items-center justify-between gap-8px px-12px pt-8px pb-4px'>
          <span className='inline-flex items-center gap-5px text-12px font-600 text-t-secondary whitespace-nowrap leading-none'>
            <Mail theme='outline' size='14' fill='currentColor' />
            {title}
            <span
              className='inline-flex items-center justify-center rd-999px px-6px h-16px text-10px leading-none font-600'
              style={{ background: 'var(--color-fill-3)', color: 'var(--color-text-2)' }}
            >
              {messages.length}
            </span>
          </span>
          <Button
            size='mini'
            type='text'
            className='h-24px px-6px'
            data-testid='team-pending-messages-toggle'
            onClick={() => setCollapsed((value) => !value)}
            icon={
              collapsed ? (
                <Down theme='outline' size='12' fill='currentColor' />
              ) : (
                <Up theme='outline' size='12' fill='currentColor' />
              )
            }
          >
            {collapsed ? t('team.activity.expand') : t('team.activity.collapse')}
          </Button>
        </div>
        {queueHint && (
          <div className='px-12px pb-4px text-11px leading-16px text-t-tertiary' data-testid='team-pending-queue-hint'>
            {queueHint}
          </div>
        )}
        {!collapsed && (
          <div className='flex flex-col gap-2px px-6px pb-6px max-h-160px overflow-y-auto'>
            {messages.map((message) => {
              const active = pendingMail.activeMessageIds.has(message.id);
              const preview = previewOf(message.summary || message.content);
              return (
                <div
                  key={message.id}
                  className='flex items-center gap-6px rd-10px px-8px py-3px'
                  style={{ background: 'color-mix(in srgb, var(--color-fill-1) 76%, transparent)' }}
                  data-testid='team-pending-message'
                  data-message-id={message.id}
                >
                  <span className='shrink-0 max-w-120px truncate text-12px text-t-secondary'>
                    {pendingMail.nameOf(message.from_agent_id)}
                  </span>
                  <Tag size='small' color={active ? 'arcoblue' : 'gray'} className='shrink-0'>
                    {active ? t('team.withdraw.processing') : t('team.withdraw.queued')}
                  </Tag>
                  <span className='flex-1 min-w-0 truncate text-12px text-t-primary' title={message.content}>
                    {preview}
                  </span>
                  <WithdrawMessageButton message={message} />
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default PendingMessagesPanel;
