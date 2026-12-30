/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Message, Radio } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { CHECK_CHATS_MAX, type DocStandards } from '@/common/types/todo/docStandards';
import { standardsError } from './StandardPanel';

const CHOICES = Array.from({ length: CHECK_CHATS_MAX }, (_, index) => index + 1);

/** How many chats look things up in the code at the same time; saved at once. */
export default function CheckChats({
  standards,
  onChange,
}: {
  standards: DocStandards;
  onChange: (next: DocStandards) => void;
}) {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const save = async (check_chats: number) => {
    setSaving(true);
    try {
      onChange(await ipcBridge.docStandards.save.invoke({ check_chats }));
    } catch (error) {
      Message.error(standardsError(t, error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Radio.Group
      type='button'
      disabled={saving}
      value={standards.check_chats}
      onChange={(value: number) => void save(value)}
      aria-label={t('settings.docStandards.checkChats.title')}
      data-testid='doc-standards-check-chats'
    >
      {CHOICES.map((count) => (
        <Radio key={count} value={count}>
          {t('settings.docStandards.checkChats.count', { count })}
        </Radio>
      ))}
    </Radio.Group>
  );
}
