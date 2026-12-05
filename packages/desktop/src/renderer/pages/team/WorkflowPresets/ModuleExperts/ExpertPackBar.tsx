/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Message, Select, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { ExpertPackEntry } from '@/common/types/team/expertPack';

type Props = {
  packs: ExpertPackEntry[];
  activePackId?: string;
  canExport: boolean;
  disabled: boolean;
  onApplyPack: (packId: string) => void;
  onExportPack: () => Promise<string | undefined>;
};

const SOURCE_COLOR = {
  project: 'green',
  user: 'arcoblue',
  builtin: 'gray',
} as const;

/**
 * Compact selector for applying a built-in, user-global, or project-local (`.woody/pack.json`)
 * domain expert pack, or exporting the current expert roster and guardrails as a reusable pack.
 */
const ExpertPackBar: React.FC<Props> = ({ packs, activePackId, canExport, disabled, onApplyPack, onExportPack }) => {
  const { t } = useTranslation();
  const [pickedId, setPickedId] = useState<string | undefined>(activePackId ?? packs[0]?.manifest.id);
  const [exporting, setExporting] = useState(false);

  if (packs.length === 0) return null;

  const effectiveId = pickedId && packs.some((p) => p.manifest.id === pickedId) ? pickedId : packs[0]?.manifest.id;
  const pickedEntry = packs.find((p) => p.manifest.id === effectiveId);

  const handleExport = async () => {
    setExporting(true);
    try {
      const savedFile = await onExportPack();
      if (savedFile) Message.success(t('team.packs.exportSuccess', { file: savedFile }));
    } catch (error) {
      Message.error(t('team.packs.exportFailed', { message: error instanceof Error ? error.message : String(error) }));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      data-testid='team-experts-pack-bar'
      className='flex flex-col gap-6px rounded-8px border border-border-2 bg-fill-1 px-12px py-8px'
    >
      <div className='flex flex-wrap items-center gap-8px'>
        <span className='text-12px font-500 text-t-secondary shrink-0'>{t('team.packs.label')}</span>
        <Select
          size='small'
          className='min-w-180px flex-1'
          disabled={disabled}
          value={effectiveId}
          onChange={(val: string) => setPickedId(val)}
          data-testid='team-experts-pack-select'
        >
          {packs.map((entry) => (
            <Select.Option key={entry.manifest.id} value={entry.manifest.id}>
              <span className='inline-flex items-center gap-6px'>
                <span>{entry.manifest.name}</span>
                <Tag size='small' color={SOURCE_COLOR[entry.source]}>
                  {t(`team.packs.source.${entry.source}`)}
                </Tag>
              </span>
            </Select.Option>
          ))}
        </Select>
        <Button
          size='mini'
          type='outline'
          disabled={disabled || !effectiveId}
          data-testid='team-experts-pack-apply'
          onClick={() => {
            if (effectiveId) onApplyPack(effectiveId);
          }}
        >
          {t('team.packs.apply')}
        </Button>
        <Button
          size='mini'
          type='text'
          disabled={disabled || !canExport || exporting}
          loading={exporting}
          data-testid='team-experts-pack-export'
          onClick={() => void handleExport()}
        >
          {t('team.packs.export')}
        </Button>
      </div>
      {pickedEntry?.manifest.description && (
        <div className='text-11px leading-16px text-t-tertiary'>{pickedEntry.manifest.description}</div>
      )}
    </div>
  );
};

export default ExpertPackBar;
