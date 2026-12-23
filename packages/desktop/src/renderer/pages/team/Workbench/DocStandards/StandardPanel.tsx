/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Input, Message, Modal, Popconfirm, Tag } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import { cleanFormat, formatFromFacts, type DocFormat } from '@/common/types/todo/docFormat';
import {
  DOC_RULES_MAX,
  DOC_TEMPLATE_EXTENSIONS,
  type DocStandardKind,
  type DocStandards,
} from '@/common/types/todo/docStandards';
import ChapterSources from './ChapterSources';
import FormatOptions from './FormatOptions';
import { formatDocDraft } from './draftRules';

const K = 'settings.docStandards';

/** A failed call's message: the main process sends docStandards.* keys, shown translated. */
export function standardsError(t: TFunction, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.startsWith('docStandards.')
    ? t(`${K}.errors.${message.slice('docStandards.'.length)}`, { defaultValue: message })
    : message;
}

const isSame = (a: DocFormat | undefined, b: DocFormat | undefined): boolean =>
  JSON.stringify(cleanFormat(a)) === JSON.stringify(cleanFormat(b));

type Busy = 'save' | 'template' | 'sample' | null;

/**
 * One kind of document: its template (a copy kept by Woody), its format as choices, and what else
 * is asked for in words. Format and words can be taken from a sample document; nothing of them is
 * saved until the user saves.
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
  const [format, setFormat] = useState<DocFormat>(saved.format ?? {});
  const [busy, setBusy] = useState<Busy>(null);
  // The sample the draft came from, offered as the template when none is set.
  const [sample, setSample] = useState<string | null>(null);
  const newFormat = !isSame(format, saved.format);
  const dirty = text !== saved.rules || newFormat;
  const extensions = DOC_TEMPLATE_EXTENSIONS[kind];
  const wordKind = extensions.includes('docx');
  const source = wordKind ? saved.template : null;
  // What the template looks like, so that the user sees what a part follows.
  const { data: facts } = useSWR(source && `doc-standards/template/${source.path}:${source.saved_at}`, () =>
    ipcBridge.docStandards.describeSample.invoke({ path: source!.path }).catch((): null => null)
  );
  const own = useMemo(() => (facts ? formatFromFacts(facts) : null), [facts]);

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
      onChange(
        await ipcBridge.docStandards.save.invoke({
          ...(text === saved.rules ? {} : { rules: { [kind]: text } }),
          ...(newFormat ? { format: { [kind]: cleanFormat(format) } } : {}),
        })
      );
      setFormat((before) => cleanFormat(before));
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
      const sampled = await ipcBridge.docStandards.describeSample.invoke({ path: file });
      const draft = formatDocDraft(t, kind, sampled);
      const apply = () => {
        setText(draft.slice(0, DOC_RULES_MAX));
        setFormat(formatFromFacts(sampled));
        setSample(file);
        Message.info(t(`${K}.draftReady`));
      };
      if (!text.trim() && Object.keys(format).length === 0) {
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
          <span className='text-13px font-600 text-t-primary'>{t(wordKind ? `${K}.format.title` : `${K}.rules`)}</span>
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
        {wordKind && (
          <>
            <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.format.hint`)}</div>
            <FormatOptions format={format} template={own} hasTemplate={Boolean(source)} onChange={setFormat} />
            {kind === 'manual' && (
              <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.format.manualHint`)}</div>
            )}
            <div className='mt-6px text-13px font-600 text-t-primary'>{t(`${K}.rules`)}</div>
            <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.rulesHint`)}</div>
          </>
        )}
        <Input.TextArea
          value={text}
          onChange={setText}
          placeholder={t(`${K}.rulesPlaceholder.${kind}`)}
          autoSize={{ minRows: 6, maxRows: 28 }}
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
            <Button
              size='small'
              onClick={() => {
                setText(saved.rules);
                setFormat(saved.format ?? {});
              }}
            >
              {t(`${K}.discard`)}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
