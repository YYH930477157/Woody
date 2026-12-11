/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { Calendar } from '@renderer/components/icons';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import SiderNavRow from './SiderNavRow';

type SiderTodoEntryProps = {
  isMobile: boolean;
  isActive: boolean;
  collapsed: boolean;
  siderTooltipProps: SiderTooltipProps;
  onClick: () => void;
};

const SiderTodoEntry: React.FC<SiderTodoEntryProps> = ({
  isMobile: _isMobile,
  isActive,
  collapsed,
  siderTooltipProps,
  onClick,
}) => {
  const { t } = useTranslation();

  return (
    <SiderNavRow
      title={t('todo.title')}
      icon={
        <Calendar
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

export default SiderTodoEntry;
