/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Tooltip } from '@arco-design/web-react';
import classNames from 'classnames';
import type { SiderTooltipProps } from '@renderer/utils/ui/siderTooltip';

type SiderNavRowProps = {
  title: string;
  icon: React.ReactNode;
  isActive: boolean;
  collapsed: boolean;
  siderTooltipProps: SiderTooltipProps;
  onClick: () => void;
};

/** Compact sidebar navigation row shared across desktop, mobile, and collapsed modes. */
const SiderNavRow: React.FC<SiderNavRowProps> = ({ title, icon, isActive, collapsed, siderTooltipProps, onClick }) => {
  return (
    <Tooltip {...siderTooltipProps} content={title} position='right'>
      <div
        role='link'
        tabIndex={0}
        aria-label={title}
        aria-current={isActive ? 'page' : undefined}
        className={classNames(
          'box-border h-32px w-full flex items-center rd-6px cursor-pointer shrink-0 transition-colors select-none',
          collapsed ? 'justify-center' : 'justify-start gap-8px px-8px',
          isActive ? 'bg-active text-t-primary font-500' : 'text-t-secondary hover:bg-fill-2'
        )}
        onClick={onClick}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onClick();
          }
        }}
      >
        <span
          className={classNames(
            'size-16px flex items-center justify-center shrink-0',
            isActive ? 'text-t-primary' : 'text-t-secondary'
          )}
        >
          {icon}
        </span>
        {!collapsed && <span className='collapsed-hidden text-13px leading-none truncate'>{title}</span>}
      </div>
    </Tooltip>
  );
};

export default SiderNavRow;
