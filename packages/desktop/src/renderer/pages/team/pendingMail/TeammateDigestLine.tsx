/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Mail } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { useTeammateDigest } from './TeammateDigestContext';

/**
 * One quiet line standing in for a run of teammate messages in the lead's
 * chat, so the user can tell why the lead started talking without the
 * messages themselves crowding the conversation.
 */
const TeammateDigestLine: React.FC<{ senders: string[]; count: number }> = ({ senders, count }) => {
  const { t } = useTranslation();
  const { openBoard } = useTeammateDigest();
  const label = t('team.teammateDigest.received', {
    senders: senders.join(t('team.teammateDigest.separator')),
    count,
  });
  return (
    <div
      className='flex items-center gap-8px w-full py-2px text-12px text-t-secondary'
      data-testid='teammate-digest-line'
    >
      <span className='flex-1 h-1px' style={{ background: 'var(--color-border-2)' }} />
      <span className='inline-flex items-center gap-4px min-w-0 max-w-80% shrink'>
        <Mail theme='outline' size='12' fill='currentColor' className='shrink-0' />
        <span className='truncate' title={label}>
          {label}
        </span>
        {openBoard && (
          <span
            role='button'
            tabIndex={0}
            className='shrink-0 cursor-pointer text-[color:var(--brand)] hover:underline'
            data-testid='teammate-digest-open-board'
            onClick={openBoard}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') openBoard();
            }}
          >
            {t('team.teammateDigest.openBoard')}
          </span>
        )}
      </span>
      <span className='flex-1 h-1px' style={{ background: 'var(--color-border-2)' }} />
    </div>
  );
};

export default TeammateDigestLine;
