/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Input } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';

/** A folder to type, or to choose in the window of the system. */
export default function FolderField({
  value,
  label,
  placeholder,
  testId,
  onChange,
}: {
  value: string;
  label: string;
  placeholder?: string;
  testId: string;
  onChange: (folder: string) => void;
}) {
  const { t } = useTranslation();
  const choose = async () => {
    const picked = await ipcBridge.dialog.showOpen.invoke({
      properties: ['openDirectory'],
      ...(value ? { defaultPath: value } : {}),
    });
    if (picked?.[0]) onChange(picked[0]);
  };
  return (
    <div className='flex gap-8px'>
      <Input
        className='flex-1 min-w-0'
        value={value}
        placeholder={placeholder}
        aria-label={label}
        allowClear
        data-testid={testId}
        onChange={(folder) => onChange(folder.replace(/^"|"$/g, ''))}
      />
      <Button data-testid={`${testId}-choose`} onClick={() => void choose()}>
        {t('manualApp.choose')}
      </Button>
    </div>
  );
}
