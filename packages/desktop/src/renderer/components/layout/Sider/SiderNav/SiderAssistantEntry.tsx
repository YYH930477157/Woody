/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { Ghost } from '@renderer/components/icons';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import SiderNavRow from './SiderNavRow';

type SiderAssistantEntryProps = {
  isMobile: boolean;
  isActive: boolean;
  collapsed: boolean;
  siderTooltipProps: SiderTooltipProps;
  onClick: () => void;
};

const SiderAssistantEntry: React.FC<SiderAssistantEntryProps> = ({
  isMobile: _isMobile,
  isActive,
  collapsed,
  siderTooltipProps,
  onClick,
}) => {
  const { t } = useTranslation();

  return (
    <SiderNavRow
      title={t('settings.assistants')}
      icon={
        <Ghost
          theme='outline'
          size='16'
          fill='currentColor'
          className='block leading-none shrink-0'
          style={{ lineHeight: 0 }}
        />
      }
      isActive={isActive}
      collapsed={collapsed}
      siderTooltipProps={siderTooltipProps}
      onClick={onClick}
    />
  );
};

export default SiderAssistantEntry;
