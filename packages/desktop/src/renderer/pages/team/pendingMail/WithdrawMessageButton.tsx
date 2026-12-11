/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Popconfirm } from '@arco-design/web-react';
import { Undo } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import type { ITeamMailboxMessage } from '@/common/types/team/teamTypes';
import { useTeamPendingMail } from './PendingMailContext';
import { isWithdrawableMessage } from './withdrawable';

/**
 * "Withdraw" with a confirmation that says whether the recipient is already
 * working on the message. Renders nothing outside a team page or for a
 * message that cannot be withdrawn.
 */
const WithdrawMessageButton: React.FC<{ message: ITeamMailboxMessage }> = ({ message }) => {
  const { t } = useTranslation();
  const pendingMail = useTeamPendingMail();
  if (!pendingMail || !isWithdrawableMessage(message)) return null;

  const name = pendingMail.nameOf(message.to_agent_id);
  const active = pendingMail.activeMessageIds.has(message.id);
  return (
    <Popconfirm
      position='tr'
      title={active ? t('team.withdraw.confirmActive', { name }) : t('team.withdraw.confirmQueued', { name })}
      okText={t('team.withdraw.action')}
      okButtonProps={{ status: 'danger' }}
      onOk={async () => {
        await pendingMail.withdraw(message);
      }}
    >
      <Button
        size='mini'
        type='text'
        status='danger'
        className='shrink-0 px-6px'
        loading={pendingMail.withdrawingIds.has(message.id)}
        icon={<Undo theme='outline' size='12' fill='currentColor' />}
        data-testid='team-withdraw-message'
        data-message-id={message.id}
      >
        {t('team.withdraw.action')}
      </Button>
    </Popconfirm>
  );
};

export default WithdrawMessageButton;
