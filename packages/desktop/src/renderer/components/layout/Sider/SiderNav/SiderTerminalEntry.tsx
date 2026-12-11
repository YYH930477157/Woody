/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { Terminal } from '@renderer/components/icons';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import SiderNavRow from './SiderNavRow';

type SiderTerminalEntryProps = {
  isMobile: boolean;
  isActive: boolean;
  collapsed: boolean;
  siderTooltipProps: SiderTooltipProps;
  onClick: () => void;
};

const SiderTerminalEntry: React.FC<SiderTerminalEntryProps> = ({
  isMobile: _isMobile,
  isActive,
  collapsed,
  siderTooltipProps,
  onClick,
}) => {
  const { t } = useTranslation();

  return (
    <SiderNavRow
      title={t('tools.terminal.title')}
      icon={
        <Terminal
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

export default SiderTerminalEntry;
