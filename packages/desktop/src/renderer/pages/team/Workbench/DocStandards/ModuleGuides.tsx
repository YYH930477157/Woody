/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Input, InputTag, Message, Modal, Popconfirm, Spin, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import useSWR, { useSWRConfig } from 'swr';
import { ipcBridge } from '@/common';
import {
  GUIDE_NAME_MAX,
  GUIDE_TEXT_MAX,
  GUIDE_WORDS_MAX,
  type ModuleGuide,
  type ModuleGuideView,
} from '@/common/types/todo/docStandards';
import { CHAPTERS_KEY } from './ChapterSources';
import { standardsError } from './StandardPanel';

const K = 'settings.docStandards.guides';
const countLines = (text: string): number => text.split('\n').filter((line) => line.trim()).length;

/** One checklist: its name, the words its chapters are found by, and its lines. */
function GuideEditor({
  guide,
  isNew,
  onClose,
  onSave,
}: {
  guide: ModuleGuide;
  isNew: boolean;
  onClose: () => void;
  onSave: (guide: ModuleGuide) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(guide.name);
  const [words, setWords] = useState(guide.words);
  const [text, setText] = useState(guide.text);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const saved = await onSave({ id: guide.id, name, words, text });
    setSaving(false);
    if (saved) onClose();
  };
  return (
    <Modal
      visible
      title={isNew ? t(`${K}.editor.titleNew`) : t(`${K}.editor.title`, { name: guide.name })}
      style={{ width: 640 }}
      maskClosable={false}
      okText={t(`${K}.editor.save`)}
      cancelText={t(`${K}.editor.cancel`)}
      okButtonProps={{ disabled: !name.trim() || words.length === 0 }}
      confirmLoading={saving}
      onOk={() => void save()}
      onCancel={onClose}
    >
      <div className='flex flex-col gap-12px' data-testid='doc-guide-editor'>
        <label className='flex flex-col gap-4px'>
          <span className='text-12px text-t-secondary'>{t(`${K}.editor.name`)}</span>
          <Input
            value={name}
            maxLength={GUIDE_NAME_MAX}
            placeholder={t(`${K}.editor.namePlaceholder`)}
            data-testid='doc-guide-name'
            onChange={setName}
          />
        </label>
        <div className='flex flex-col gap-4px'>
          <span className='text-12px text-t-secondary'>{t(`${K}.editor.words`)}</span>
          <InputTag
            value={words}
            saveOnBlur
            placeholder={t(`${K}.editor.wordsPlaceholder`)}
            aria-label={t(`${K}.editor.words`)}
            data-testid='doc-guide-words'
            onChange={(next: string[]) => setWords(next.slice(0, GUIDE_WORDS_MAX))}
          />
        </div>
        <label className='flex flex-col gap-4px'>
          <span className='text-12px text-t-secondary'>{t(`${K}.editor.text`)}</span>
          <span className='text-12px leading-18px text-t-tertiary'>{t(`${K}.editor.textHint`)}</span>
          <Input.TextArea
            value={text}
            maxLength={GUIDE_TEXT_MAX}
            placeholder={t(`${K}.editor.textPlaceholder`)}
            autoSize={{ minRows: 10, maxRows: 18 }}
            className='text-13px leading-22px'
            data-testid='doc-guide-text'
            onChange={setText}
          />
        </label>
      </div>
    </Modal>
  );
}

/**
 * What each kind of chapter of the user manual has to tell. Woody brings checklists along; the
 * user changes them or adds others, and the expert answers them from the code before it writes.
 */
export default function ModuleGuides() {
  const { t } = useTranslation();
  const { mutate: refresh } = useSWRConfig();
  const [editing, setEditing] = useState<{ guide: ModuleGuide; isNew: boolean } | null>(null);
  const { data, error, mutate } = useSWR('doc-standards/guides', () => ipcBridge.docStandards.guides.invoke());

  const change = async (action: () => Promise<ModuleGuideView[]>): Promise<boolean> => {
    try {
      await mutate(await action(), { revalidate: false });
      void refresh((key) => typeof key === 'string' && key.startsWith(CHAPTERS_KEY));
      return true;
    } catch (failure) {
      Message.error(standardsError(t, failure));
      return false;
    }
  };
  const save = async (guide: ModuleGuide): Promise<boolean> => {
    const saved = await change(() => ipcBridge.docStandards.saveGuide.invoke(guide));
    if (saved) Message.success(t(`${K}.saved`));
    return saved;
  };
  const add = () =>
    setEditing({ guide: { id: `own-${Date.now().toString(36)}`, name: '', words: [], text: '' }, isNew: true });

  return (
    <div className='flex flex-col gap-6px' data-testid='doc-standard-guides'>
      <div className='flex items-center gap-8px'>
        <span className='text-13px font-600 text-t-primary'>{t(`${K}.title`)}</span>
        <Button size='mini' disabled={!data} data-testid='doc-guide-add' onClick={add}>
          {t(`${K}.add`)}
        </Button>
      </div>
      <div className='text-12px leading-18px text-t-tertiary'>{t(`${K}.hint`)}</div>
      {error ? (
        <div className='text-12px text-danger'>{t(`${K}.failed`)}</div>
      ) : !data ? (
        <Spin className='block mx-auto my-12px' size={16} />
      ) : (
        <div className='flex flex-col max-h-320px overflow-y-auto rd-8px bg-fill-1 px-10px py-6px'>
          {data.map(({ origin, ...guide }) => (
            <div
              key={guide.id}
              className='flex items-center gap-8px py-3px min-w-0 text-12px'
              data-testid={`doc-guide-${guide.id}`}
            >
              <span className='shrink-0 font-500 text-t-primary'>{guide.name}</span>
              {origin !== 'builtin' && (
                <Tag size='small' color='arcoblue' className='shrink-0'>
                  {t(`${K}.origin.${origin}`)}
                </Tag>
              )}
              <span
                className='flex-1 min-w-0 truncate text-t-tertiary'
                title={t(`${K}.usedFor`, { words: guide.words.join(t('team.workbench.listSeparator')) })}
              >
                {guide.words.join(t('team.workbench.listSeparator'))}
              </span>
              <span className='shrink-0 text-t-tertiary'>
                {guide.text.trim() ? t(`${K}.lines`, { count: countLines(guide.text) }) : t(`${K}.empty`)}
              </span>
              {origin !== 'builtin' && (
                <Popconfirm
                  title={t(origin === 'own' ? `${K}.removeConfirm` : `${K}.resetConfirm`)}
                  onOk={() => void change(() => ipcBridge.docStandards.removeGuide.invoke({ id: guide.id }))}
                >
                  <Button size='mini' type='text' status={origin === 'own' ? 'danger' : 'default'}>
                    {t(origin === 'own' ? `${K}.remove` : `${K}.reset`)}
                  </Button>
                </Popconfirm>
              )}
              <Button
                size='mini'
                type='text'
                data-testid={`doc-guide-edit-${guide.id}`}
                onClick={() => setEditing({ guide, isNew: false })}
              >
                {t(`${K}.edit`)}
              </Button>
            </div>
          ))}
        </div>
      )}
      {editing && <GuideEditor {...editing} onClose={() => setEditing(null)} onSave={save} />}
    </div>
  );
}
