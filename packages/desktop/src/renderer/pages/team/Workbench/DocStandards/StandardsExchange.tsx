/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Message, Modal } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { DocStandards } from '@/common/types/todo/docStandards';
import { standardsError } from './StandardPanel';

const K = 'settings.docStandards.exchange';

/** The standards as one file: to give to colleagues, and to take over theirs. */
export default function StandardsExchange({ onChange }: { onChange: (next: DocStandards) => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<'export' | 'import' | null>(null);

  const run = async (what: 'export' | 'import', action: () => Promise<boolean>) => {
    setBusy(what);
    try {
      if (await action()) Message.success(t(`${K}.${what}ed`));
    } catch (error) {
      Message.error(standardsError(t, error));
    } finally {
      setBusy(null);
    }
  };
  const importFile = async () => {
    const [file] =
      (await ipcBridge.dialog.showOpen.invoke({
        properties: ['openFile'],
        filters: [{ name: t(`${K}.fileType`), extensions: ['json'] }],
      })) ?? [];
    if (!file) return;
    Modal.confirm({
      title: t(`${K}.importTitle`),
      content: t(`${K}.importContent`),
      okText: t(`${K}.replace`),
      onOk: () =>
        run('import', async () => {
          onChange(await ipcBridge.docStandards.importAll.invoke({ path: file }));
          return true;
        }),
    });
  };

  return (
    <div className='flex items-center gap-8px flex-wrap' data-testid='doc-standards-exchange'>
      <Button size='small' loading={busy === 'import'} disabled={busy !== null} onClick={() => void importFile()}>
        {t(`${K}.import`)}
      </Button>
      <Button
        size='small'
        loading={busy === 'export'}
        disabled={busy !== null}
        onClick={() => void run('export', async () => Boolean(await ipcBridge.docStandards.exportAll.invoke()))}
      >
        {t(`${K}.export`)}
      </Button>
    </div>
  );
}
