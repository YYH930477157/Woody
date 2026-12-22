/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Input, Message, Modal, Popconfirm, Tag } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import {
  DOC_RULES_MAX,
  DOC_TEMPLATE_EXTENSIONS,
  type DocStandardKind,
  type DocStandards,
} from '@/common/types/todo/docStandards';
import ChapterSources from './ChapterSources';
import { formatDocDraft } from './draftRules';

const K = 'settings.docStandards';

/** A failed call's message: the main process sends docStandards.* keys, shown translated. */
export function standardsError(t: TFunction, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith('docStandards.')
    ? t(`${K}.errors.${message.slice('docStandards.'.length)}`, { defaultValue: message })
    : message;
}

type Busy = 'save' | 'template' | 'sample' | null;

/**
 * One kind of document: its template (a copy kept by Woody) and its rules. Rules can start as a
 * draft read from a sample document; nothing is saved until the user saves.
 */
export default function StandardPanel({
  kind,
  standards,
  onChange,
}: {
  kind: DocStandardKind;
  standards: DocStandards;
  onChange: (next: DocStandards) => void;
}) {
  const { t } = useTranslation();
  const saved = standards.standards[kind];
  const [text, setText] = useState(saved.rules);
  const [busy, setBusy] = useState<Busy>(null);
  // The sample the draft came from, offered as the template when none is set.
  const [sample, setSample] = useState<string | null>(null);
  const dirty = text !== saved.rules;
  const extensions = DOC_TEMPLATE_EXTENSIONS[kind];
  const wordKind = extensions.includes('docx');

  const run = async (what: Exclude<Busy, null>, action: () => Promise<void>) => {
    setBusy(what);
    try {
      await action();
    } catch (error) {
      Message.error(standardsError(t, error));
    } finally {
      setBusy(null);
    }
  };

  const saveRules = () =>
    run('save', async () => {
      onChange(await ipcBridge.docStandards.save.invoke({ rules: { [kind]: text } }));
      Message.success(t(`${K}.saved`));
    });

  const setTemplate = (file: string | null) =>
    run('template', async () => {
      onChange(await ipcBridge.docStandards.setTemplate.invoke({ kind, path: file }));
      if (file) setSample(null);
      Message.success(t(file ? `${K}.templateSaved` : `${K}.templateRemoved`));
    });

  const chooseTemplate = async () => {
    const picked = await ipcBridge.dialog.showOpen.invoke({
      properties: ['openFile'],
      filters: [{ name: t(`${K}.fileTypes.${extensions[0]}`), extensions: [...extensions] }],
    });
    if (picked?.[0]) await setTemplate(picked[0]);
  };

  const fromSample = async () => {
    const picked = await ipcBridge.dialog.showOpen.invoke({
      properties: ['openFile'],
      filters: [{ name: t(`${K}.fileTypes.docx`), extensions: ['docx'] }],
    });
    const file = picked?.[0];
    if (!file) return;
    await run('sample', async () => {
      const draft = formatDocDraft(t, kind, await ipcBridge.docStandards.describeSample.invoke({ path: file }));
      const apply = () => {
        setText(draft.slice(0, DOC_RULES_MAX));
        setSample(file);
        Message.info(t(`${K}.draftReady`));
      };
      if (!text.trim()) {
        apply();
        return;
      }
      Modal.confirm({
        title: t(`${K}.replaceTitle`),
        content: t(`${K}.replaceContent`),
        okText: t(`${K}.replace`),
        onOk: apply,
      });
    });
  };

  const template = saved.template;
  return (
    <div className='flex flex-col gap-12px' data-testid={`doc-standard-${kind}`}>
      <div className='flex flex-col gap-6px'>
        <div className='text-13px font-600 text-t-primary'>{t(`${K}.template`)}</div>
        <div className='flex items-center gap-8px px-10px py-8px rd-8px bg-fill-1 text-12px min-w-0'>
          {template ? (
            <>
              <Tag size='small' color='arcoblue' className='shrink-0'>
                {extensions[0].toUpperCase()}
              </Tag>
              <span
                className='flex-1 min-w-0 truncate text-t-primary'
                title={template.path}
                data-testid={`doc-standard-${kind}-template`}
              >
                {template.name}
              </span>
              <Button
                size='mini'
                type='text'
                onClick={() => void ipcBridge.shell.openFile.invoke(template.path).catch((): undefined => undefined)}
              >
                {t(`${K}.openTemplate`)}
              </Button>
              <Popconfirm title={t(`${K}.removeConfirm`)} onOk={() => void setTemplate(null)}>
                <Button size='mini' type='text' status='danger' disabled={busy !== null}>
                  {t(`${K}.removeTemplate`)}
                </Button>
              </Popconfirm>
            </>
          ) : (
            <span className='flex-1 min-w-0 text-t-tertiary'>{t(`${K}.templateNone`)}</span>
          )}
          <Button
            size='mini'
            type={template ? 'secondary' : 'primary'}
            loading={busy === 'template'}
            disabled={busy !== null && busy !== 'template'}
            data-testid={`doc-standard-${kind}-choose-template`}
            onClick={() => void chooseTemplate()}
          >
            {t(template ? `${K}.changeTemplate` : `${K}.chooseTemplate`)}
          </Button>
        </div>
        <div className='text-12px leading-18px text-t-tertiary'>
          {t(wordKind ? `${K}.templateHint.docx` : `${K}.templateHint.xlsx`)}
        </div>
      </div>

      {kind === 'manual' && template && (
        <ChapterSources template={`${template.path}:${template.saved_at}`} onChange={onChange} />
      )}

      <div className='flex flex-col gap-6px'>
        <div className='flex items-center gap-8px flex-wrap'>
          <span className='text-13px font-600 text-t-primary'>{t(`${K}.rules`)}</span>
          {wordKind && (
            <Button
              size='mini'
              loading={busy === 'sample'}
              disabled={busy !== null && busy !== 'sample'}
              data-testid={`doc-standard-${kind}-from-sample`}
              onClick={() => void fromSample()}
            >
              {t(`${K}.fromSample`)}
            </Button>
          )}
          {sample && !template && (
            <Button
              size='mini'
              type='text'
              disabled={busy !== null}
              data-testid={`doc-standard-${kind}-sample-template`}
              onClick={() => void setTemplate(sample)}
            >
              {t(`${K}.useSampleAsTemplate`)}
            </Button>
          )}
        </div>
        {wordKind && <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.fromSampleHint`)}</div>}
        <Input.TextArea
          value={text}
          onChange={setText}
          placeholder={t(`${K}.rulesPlaceholder.${kind}`)}
          autoSize={{ minRows: 10, maxRows: 28 }}
          maxLength={DOC_RULES_MAX}
          showWordLimit
          className='font-mono text-12px'
          data-testid={`doc-standard-${kind}-rules`}
        />
        <div className='flex items-center gap-8px'>
          {dirty && <span className='text-12px text-warning'>{t(`${K}.unsaved`)}</span>}
          <Button
            type='primary'
            size='small'
            className='!ms-auto'
            disabled={!dirty || (busy !== null && busy !== 'save')}
            loading={busy === 'save'}
            data-testid={`doc-standard-${kind}-save`}
            onClick={() => void saveRules()}
          >
            {t(`${K}.save`)}
          </Button>
          {dirty && (
            <Button size='small' onClick={() => setText(saved.rules)}>
              {t(`${K}.discard`)}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
