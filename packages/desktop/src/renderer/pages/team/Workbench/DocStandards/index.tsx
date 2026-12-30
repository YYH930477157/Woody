/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Input, Message, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import { DOC_CODE_GUIDE_MAX, type DocStandards } from '@/common/types/todo/docStandards';
import SettingsPageWrapper from '@renderer/pages/settings/components/SettingsPageWrapper';
import AionScrollArea from '@/renderer/components/base/AionScrollArea';
import { useSettingsViewMode } from '@/renderer/components/settings/SettingsModal/settingsViewContext';
import CheckChats from './CheckChats';
import StandardPanel, { standardsError } from './StandardPanel';
import StandardsExchange from './StandardsExchange';
import { useStandards } from './useStandards';

const K = 'settings.docStandards';

/** Where the code keeps its defaults. */
export function CodeGuide({
  standards,
  onChange,
}: {
  standards: DocStandards;
  onChange: (next: DocStandards) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(standards.code_guide);
  const [saving, setSaving] = useState(false);
  const dirty = text !== standards.code_guide;
  const save = async () => {
    setSaving(true);
    try {
      onChange(await ipcBridge.docStandards.save.invoke({ code_guide: text }));
      Message.success(t(`${K}.saved`));
    } catch (error) {
      Message.error(standardsError(t, error));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className='flex flex-col gap-6px' data-testid='doc-standards-code-guide'>
      <div className='text-14px font-600 text-t-primary'>{t(`${K}.codeGuide`)}</div>
      <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.codeGuideHint`)}</div>
      <Input.TextArea
        value={text}
        onChange={setText}
        placeholder={t(`${K}.codeGuidePlaceholder`)}
        autoSize={{ minRows: 6, maxRows: 20 }}
        maxLength={DOC_CODE_GUIDE_MAX}
        showWordLimit
        className='font-mono text-12px'
        data-testid='doc-standards-code-guide-text'
      />
      <div className='flex items-center gap-8px'>
        {dirty && <span className='text-12px text-warning'>{t(`${K}.unsaved`)}</span>}
        <Button
          type='primary'
          size='small'
          className='!ms-auto'
          disabled={!dirty}
          loading={saving}
          data-testid='doc-standards-code-guide-save'
          onClick={() => void save()}
        >
          {t(`${K}.save`)}
        </Button>
        {dirty && (
          <Button size='small' onClick={() => setText(standards.code_guide)}>
            {t(`${K}.discard`)}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Settings → 文档规范: the company template and rules the documentation expert follows for the user
 * manual, and where the code keeps its defaults. One set for the app, kept on this computer.
 */
const DocStandardsSettings: React.FC = () => {
  const { t } = useTranslation();
  const isPageMode = useSettingsViewMode() === 'page';
  const { standards: data, error, update, taken, takeOver } = useStandards();

  return (
    <SettingsPageWrapper>
      <AionScrollArea className='flex-1 min-h-0 pb-16px' disableOverflow={isPageMode}>
        <div className='space-y-16px' data-testid='doc-standards-panel'>
          <div className='px-[12px] md:px-[32px] py-16px bg-2 rd-16px space-y-12px'>
            <p className='m-0 text-13px leading-20px text-t-secondary'>{t(`${K}.intro`)}</p>
            {error ? (
              <div className='text-12px text-danger'>{standardsError(t, error)}</div>
            ) : !data ? (
              <Spin className='block mx-auto my-16px' size={18} />
            ) : (
              // The panel keeps drafts of its own: standards taken over start it anew.
              <StandardPanel key={taken} standards={data} onChange={update} />
            )}
          </div>
          <div className='px-[12px] md:px-[32px] py-16px bg-2 rd-16px space-y-8px'>
            <div className='text-14px font-600 text-t-primary'>{t(`${K}.exchange.title`)}</div>
            <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.exchange.hint`)}</div>
            <StandardsExchange onChange={takeOver} />
          </div>
          {data && (
            <div className='px-[12px] md:px-[32px] py-16px bg-2 rd-16px'>
              <CodeGuide key={taken} standards={data} onChange={update} />
            </div>
          )}
          {data && (
            <div className='px-[12px] md:px-[32px] py-16px bg-2 rd-16px space-y-8px'>
              <div className='text-14px font-600 text-t-primary'>{t(`${K}.checkChats.title`)}</div>
              <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.checkChats.hint`)}</div>
              <CheckChats standards={data} onChange={update} />
            </div>
          )}
        </div>
      </AionScrollArea>
    </SettingsPageWrapper>
  );
};

export default DocStandardsSettings;
