/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@arco-design/web-react';
import { ListCheckbox, Plus } from '@renderer/components/icons';
import classNames from 'classnames';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import styles from '../Sider.module.css';

type SiderToolbarProps = {
  isMobile: boolean;
  isActive?: boolean;
  isBatchMode: boolean;
  collapsed: boolean;
  siderTooltipProps: SiderTooltipProps;
  onNewChat: () => void;
  onToggleBatchMode: () => void;
};

const SiderToolbar: React.FC<SiderToolbarProps> = ({
  isMobile: _isMobile,
  isActive = false,
  isBatchMode,
  collapsed,
  siderTooltipProps,
  onNewChat,
  onToggleBatchMode,
}) => {
  const { t } = useTranslation();
  const newChatLabel = t('conversation.welcome.newConversation');
  const batchLabel = isBatchMode ? t('conversation.history.batchModeExit') : t('conversation.history.batchManage');

  if (collapsed) {
    return (
      <div className='shrink-0 flex flex-col items-center gap-4px w-full'>
        <Tooltip {...siderTooltipProps} content={newChatLabel} position='right'>
          <div
            role='button'
            tabIndex={0}
            aria-label={newChatLabel}
            aria-current={isActive ? 'page' : undefined}
            className={classNames(
              'w-full h-32px flex items-center justify-center cursor-pointer transition-colors rd-6px',
              isActive ? 'bg-active text-t-primary font-500' : 'text-t-secondary hover:bg-fill-2',
              styles.newChatTrigger
            )}
            onClick={onNewChat}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onNewChat();
              }
            }}
          >
            <Plus
              theme='outline'
              size='16'
              fill='currentColor'
              className={classNames('block leading-none', styles.newChatIcon)}
              style={{ lineHeight: 0 }}
            />
          </div>
        </Tooltip>
      </div>
    );
  }

  return (
    <div className='shrink-0 flex items-center gap-4px'>
      <Tooltip {...siderTooltipProps} content={newChatLabel} position='right'>
        <div
          role='button'
          tabIndex={0}
          aria-label={newChatLabel}
          aria-current={isActive ? 'page' : undefined}
          className={classNames(
            styles.newChatTrigger,
            'h-32px flex-1 min-w-0 flex items-center justify-start gap-8px px-8px rd-6px cursor-pointer group transition-colors select-none',
            isActive ? 'bg-active text-t-primary font-500' : 'text-t-secondary hover:bg-fill-2'
          )}
          onClick={onNewChat}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onNewChat();
            }
          }}
        >
          <span
            className={classNames(
              'size-16px flex items-center justify-center shrink-0',
              isActive ? 'text-t-primary' : 'text-t-secondary'
            )}
          >
            <Plus
              theme='outline'
              size='16'
              fill='currentColor'
              className={classNames('block leading-none', styles.newChatIcon)}
              style={{ lineHeight: 0 }}
            />
          </span>
          <span className='collapsed-hidden text-13px leading-none truncate'>{newChatLabel}</span>
        </div>
      </Tooltip>
      <Tooltip {...siderTooltipProps} content={batchLabel} position='right'>
        <div
          role='button'
          tabIndex={0}
          aria-label={batchLabel}
          aria-pressed={isBatchMode}
          className={classNames(
            'size-32px rd-6px flex items-center justify-center cursor-pointer shrink-0 transition-colors',
            isBatchMode ? 'bg-active text-t-primary' : 'text-t-secondary hover:bg-fill-2 hover:text-t-primary'
          )}
          onClick={onToggleBatchMode}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onToggleBatchMode();
            }
          }}
        >
          <ListCheckbox
            theme='outline'
            size='16'
            fill='currentColor'
            className='block leading-none shrink-0'
            style={{ lineHeight: 0 }}
          />
        </div>
      </Tooltip>
    </div>
  );
};

export default SiderToolbar;
