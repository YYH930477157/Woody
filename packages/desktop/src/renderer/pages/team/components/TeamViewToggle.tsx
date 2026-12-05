/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { Dashboard, Square, ViewGridList } from '@icon-park/react';
import { useTranslation } from 'react-i18next';
import type { TeamViewMode } from '../hooks/useTeamViewMode';

type Props = {
  value: TeamViewMode;
  onChange: (mode: TeamViewMode) => void;
};

/**
 * 总览 / 成员对话 / 详细消息视图切换 —— 放在标题行右侧的分段控件。
 */
const TeamViewToggle: React.FC<Props> = ({ value, onChange }) => {
  const { t } = useTranslation();
  const options: Array<{ mode: TeamViewMode; icon: React.ReactNode; label: string }> = [
    {
      mode: 'overview',
      icon: <Dashboard theme='outline' size='15' fill='currentColor' />,
      label: t('team.view.overview'),
    },
    {
      mode: 'single',
      icon: <Square theme='outline' size='15' fill='currentColor' />,
      label: t('team.view.single'),
    },
    {
      mode: 'board',
      icon: <ViewGridList theme='outline' size='15' fill='currentColor' />,
      label: t('team.view.board'),
    },
  ];

  return (
    <div className='flex items-center gap-6px' data-testid='team-view-toggle'>
      <span className='text-12px text-[color:var(--color-text-3)] whitespace-nowrap select-none'>
        {t('team.view.label', { defaultValue: 'View' })}
      </span>
      <div className='flex items-center gap-2px p-2px rounded-8px bg-2'>
        {options.map((opt) => {
          const selected = value === opt.mode;
          return (
            <Tooltip key={opt.mode} content={opt.label} mini>
              <Button
                size='mini'
                type={selected ? 'primary' : 'text'}
                icon={opt.icon}
                data-testid={`team-view-toggle-${opt.mode}`}
                data-selected={selected ? 'true' : 'false'}
                aria-label={opt.label}
                aria-pressed={selected}
                onClick={() => onChange(opt.mode)}
                className={selected ? '' : '!text-t-secondary hover:!text-t-primary'}
              />
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
};

export default TeamViewToggle;
