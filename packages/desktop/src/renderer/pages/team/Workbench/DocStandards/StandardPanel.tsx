/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Input, Message, Modal, Popconfirm, Select, Tag } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import { cleanFormat, formatFromFacts, type DocFormat } from '@/common/types/todo/docFormat';
import {
  BUILTIN_LANGUAGES,
  DOC_RULES_MAX,
  DOC_TEMPLATE_EXTENSION,
  builtinLanguageOf,
  type BuiltinLanguage,
  type DocStandards,
} from '@/common/types/todo/docStandards';
import ChapterSources from './ChapterSources';
import FormatOptions from './FormatOptions';
import ModuleGuides from './ModuleGuides';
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
 * How the user manual is written: its template (a copy kept by Woody), its format as choices, and
 * what else is asked for in words. Format and words can be taken from a sample document; nothing of
 * them is saved until the user saves.
 */
export default function StandardPanel({
  standards,
  onChange,
}: {
  standards: DocStandards;
  onChange: (next: DocStandards) => void;
}) {
  const { t, i18n } = useTranslation();
  const saved = standards.standards.manual;
  const [text, setText] = useState(saved.rules);
  const [format, setFormat] = useState<DocFormat>(saved.format ?? {});
  const [busy, setBusy] = useState<Busy>(null);
  // The sample the draft came from, offered as the template when none is set.
  const [sample, setSample] = useState<string | null>(null);
  const newFormat = !isSame(format, saved.format);
  const dirty = text !== saved.rules || newFormat;
  const template = saved.template;
  // Until the user chooses one, a manual is built from the template Woody brings along.
  const builtin = builtinLanguageOf(saved.builtin, i18n.language);
  const templateKey = template ? `${template.path}:${template.saved_at}` : `builtin:${builtin}`;
  // What the template looks like, so that the user sees what a part follows.
  const { data: facts } = useSWR(`doc-standards/template/${templateKey}`, () =>
    ipcBridge.docStandards.describeSample
      .invoke(template ? { path: template.path } : { builtin })
      .catch((): null => null)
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
          ...(text === saved.rules ? {} : { rules: { manual: text } }),
          ...(newFormat ? { format: { manual: cleanFormat(format) } } : {}),
        })
      );
      setFormat((before) => cleanFormat(before));
      Message.success(t(`${K}.saved`));
    });

  const setTemplate = (file: string | null) =>
    run('template', async () => {
      onChange(await ipcBridge.docStandards.setTemplate.invoke({ kind: 'manual', path: file }));
      if (file) setSample(null);
      Message.success(t(file ? `${K}.templateSaved` : `${K}.templateRemoved`));
    });

  const pickDocument = async (): Promise<string | undefined> => {
    const picked = await ipcBridge.dialog.showOpen.invoke({
      properties: ['openFile'],
      filters: [{ name: t(`${K}.fileTypes.docx`), extensions: [DOC_TEMPLATE_EXTENSION] }],
    });
    return picked?.[0];
  };

  const chooseTemplate = async () => {
    const file = await pickDocument();
    if (file) await setTemplate(file);
  };

  const fromSample = async () => {
    const file = await pickDocument();
    if (!file) return;
    await run('sample', async () => {
      const sampled = await ipcBridge.docStandards.describeSample.invoke({ path: file });
      const draft = formatDocDraft(t, sampled);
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

  const chooseBuiltin = (language: BuiltinLanguage) =>
    run('template', async () => onChange(await ipcBridge.docStandards.setBuiltin.invoke({ language })));
  const exportBuiltin = (language: BuiltinLanguage) =>
    run('template', async () => {
      const file = await ipcBridge.docStandards.exportBuiltin.invoke({ language });
      if (!file) return;
      Message.success(t(`${K}.builtin.exported`));
      await ipcBridge.shell.openFile.invoke(file).catch((): undefined => undefined);
    });

  return (
    <div className='flex flex-col gap-12px' data-testid='doc-standard-manual'>
      <div className='flex flex-col gap-6px'>
        <div className='text-13px font-600 text-t-primary'>{t(`${K}.template`)}</div>
        <div className='flex items-center gap-8px px-10px py-8px rd-8px bg-fill-1 text-12px min-w-0'>
          {template ? (
            <>
              <Tag size='small' color='arcoblue' className='shrink-0'>
                {DOC_TEMPLATE_EXTENSION.toUpperCase()}
              </Tag>
              <span
                className='flex-1 min-w-0 truncate text-t-primary'
                title={template.path}
                data-testid='doc-standard-manual-template'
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
              <Popconfirm title={t(`${K}.builtin.removeConfirm`)} onOk={() => void setTemplate(null)}>
                <Button size='mini' type='text' status='danger' disabled={busy !== null}>
                  {t(`${K}.removeTemplate`)}
                </Button>
              </Popconfirm>
            </>
          ) : (
            <>
              <span className='flex-1 min-w-0 truncate text-t-primary' data-testid='doc-standard-manual-builtin'>
                {t(`${K}.builtin.name`)}
              </span>
              <Select
                size='mini'
                className='!w-96px shrink-0'
                value={builtin}
                disabled={busy !== null}
                aria-label={t(`${K}.builtin.language`)}
                data-testid='doc-standard-manual-builtin-language'
                options={BUILTIN_LANGUAGES.map((value) => ({ value, label: t(`${K}.builtin.languages.${value}`) }))}
                onChange={(language: BuiltinLanguage) => void chooseBuiltin(language)}
              />
              <Button
                size='mini'
                type='text'
                disabled={busy !== null}
                data-testid='doc-standard-manual-builtin-export'
                onClick={() => void exportBuiltin(builtin)}
              >
                {t(`${K}.builtin.export`)}
              </Button>
            </>
          )}
          <Button
            size='mini'
            loading={busy === 'template'}
            disabled={busy !== null && busy !== 'template'}
            data-testid='doc-standard-manual-choose-template'
            onClick={() => void chooseTemplate()}
          >
            {t(template ? `${K}.changeTemplate` : `${K}.chooseTemplate`)}
          </Button>
        </div>
        <div className='text-12px leading-18px text-t-tertiary'>
          {t(template ? `${K}.templateHint` : `${K}.builtin.hint`)}
        </div>
      </div>

      <ChapterSources template={templateKey} onChange={onChange} />
      <ModuleGuides />

      <div className='flex flex-col gap-6px'>
        <div className='flex items-center gap-8px flex-wrap'>
          <span className='text-13px font-600 text-t-primary'>{t(`${K}.format.title`)}</span>
          <Button
            size='mini'
            loading={busy === 'sample'}
            disabled={busy !== null && busy !== 'sample'}
            data-testid='doc-standard-manual-from-sample'
            onClick={() => void fromSample()}
          >
            {t(`${K}.fromSample`)}
          </Button>
          {sample && !template && (
            <Button
              size='mini'
              type='text'
              disabled={busy !== null}
              data-testid='doc-standard-manual-sample-template'
              onClick={() => void setTemplate(sample)}
            >
              {t(`${K}.useSampleAsTemplate`)}
            </Button>
          )}
        </div>
        <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.format.hint`)}</div>
        <FormatOptions format={format} template={own} onChange={setFormat} />
        <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.format.manualHint`)}</div>
        <div className='mt-6px text-13px font-600 text-t-primary'>{t(`${K}.rules`)}</div>
        <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.rulesHint`)}</div>
        <Input.TextArea
          value={text}
          onChange={setText}
          placeholder={t(`${K}.rulesPlaceholder`)}
          autoSize={{ minRows: 6, maxRows: 28 }}
          maxLength={DOC_RULES_MAX}
          showWordLimit
          className='font-mono text-12px'
          data-testid='doc-standard-manual-rules'
        />
        <div className='flex items-center gap-8px'>
          {dirty && <span className='text-12px text-warning'>{t(`${K}.unsaved`)}</span>}
          <Button
            type='primary'
            size='small'
            className='!ms-auto'
            disabled={!dirty || (busy !== null && busy !== 'save')}
            loading={busy === 'save'}
            data-testid='doc-standard-manual-save'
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
