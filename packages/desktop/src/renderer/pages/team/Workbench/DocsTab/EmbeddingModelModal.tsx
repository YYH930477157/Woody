/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Message, Modal, Select } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { DocLibraryEmbedding, DocLibraryModelTest } from '@/common/types/todo/docLibrary';
import { embeddingFirst, isEmbeddingModelName, useProviders } from './useDocLibrary';

/**
 * Chooses the embedding model of every document library: a configured provider and one of its
 * models (or a name typed in), tested before it is saved. Clearing it leaves keyword search only.
 */
export default function EmbeddingModelModal({
  visible,
  current,
  onClose,
  onSaved,
}: {
  visible: boolean;
  current: DocLibraryEmbedding | null | undefined;
  onClose: () => void;
  onSaved: (choice: DocLibraryEmbedding | null) => void;
}) {
  const { t } = useTranslation();
  const providers = useProviders();
  const [providerId, setProviderId] = useState<string | undefined>(current?.provider_id);
  const [model, setModel] = useState<string | undefined>(current?.model);
  const [test, setTest] = useState<DocLibraryModelTest | null>(null);
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);
  const testSeqRef = useRef(0);

  useEffect(() => {
    testSeqRef.current += 1;
    if (!visible) return;
    setProviderId(current?.provider_id);
    setModel(current?.model);
    setTest(null);
    setBusy(null);
  }, [visible, current?.provider_id, current?.model]);

  const provider = providers.find((entry) => entry.id === providerId);
  const models = useMemo(() => embeddingFirst(provider), [provider]);
  const choice = providerId && model?.trim() ? { provider_id: providerId, model: model.trim() } : null;

  const runTest = async () => {
    if (!choice) return;
    const seq = ++testSeqRef.current;
    setBusy('test');
    try {
      const outcome = await ipcBridge.docLibrary.model.test.invoke(choice);
      if (seq === testSeqRef.current) setTest(outcome);
    } catch (error) {
      if (seq === testSeqRef.current) {
        setTest({ ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    } finally {
      if (seq === testSeqRef.current) setBusy(null);
    }
  };

  const formatTestError = (error: string): string => {
    if (error === 'provider') return t('team.workbench.library.model.testErrors.provider');
    if (error === 'format') return t('team.workbench.library.model.testErrors.format');
    return error;
  };

  const save = async (next: DocLibraryEmbedding | null) => {
    setBusy('save');
    try {
      const saved = await ipcBridge.docLibrary.model.save.invoke(next);
      Message.success(t(saved ? 'team.workbench.library.model.saved' : 'team.workbench.library.model.cleared'));
      onSaved(saved);
      onClose();
    } catch (error) {
      console.error('[DocLibrary] saving the model failed:', error);
      Message.error(t('team.workbench.saveFailed'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      visible={visible}
      title={t('team.workbench.library.model.title')}
      onCancel={onClose}
      unmountOnExit
      footer={
        <div className='flex items-center gap-8px'>
          {current && (
            <Button
              status='danger'
              type='text'
              disabled={busy !== null}
              data-testid='doc-library-model-clear'
              onClick={() => void save(null)}
            >
              {t('team.workbench.library.model.clear')}
            </Button>
          )}
          <Button className='!ms-auto' onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            type='primary'
            loading={busy === 'save'}
            disabled={!choice || busy === 'test' || test?.ok === false}
            data-testid='doc-library-model-save'
            onClick={() => choice && void save(choice)}
          >
            {t('common.save')}
          </Button>
        </div>
      }
    >
      <div className='flex flex-col gap-12px'>
        <div className='text-12px text-t-secondary'>{t('team.workbench.library.model.hint')}</div>
        <div className='flex flex-col gap-4px'>
          <span className='text-12px text-t-tertiary'>{t('team.workbench.library.model.provider')}</span>
          <Select
            value={providerId}
            disabled={busy !== null}
            placeholder={t('team.workbench.library.model.providerPlaceholder')}
            data-testid='doc-library-model-provider'
            onChange={(value: string) => {
              testSeqRef.current += 1;
              setProviderId(value);
              const next = providers.find((entry) => entry.id === value);
              setModel(next?.models.find(isEmbeddingModelName));
              setTest(null);
            }}
            options={providers.map((entry) => ({ label: entry.name, value: entry.id }))}
          />
        </div>
        <div className='flex flex-col gap-4px'>
          <span className='text-12px text-t-tertiary'>{t('team.workbench.library.model.model')}</span>
          <Select
            value={model}
            showSearch
            allowCreate
            disabled={!providerId || busy !== null}
            placeholder={t('team.workbench.library.model.modelPlaceholder')}
            data-testid='doc-library-model-name'
            onChange={(value: string) => {
              testSeqRef.current += 1;
              setModel(value);
              setTest(null);
            }}
            options={models.map((name) => ({
              label: isEmbeddingModelName(name) ? name : `${name} · ${t('team.workbench.library.model.notEmbedding')}`,
              value: name,
            }))}
          />
        </div>
        <div className='flex items-center gap-8px min-h-28px'>
          <Button
            size='small'
            loading={busy === 'test'}
            disabled={!choice || busy === 'save'}
            data-testid='doc-library-model-test'
            onClick={() => void runTest()}
          >
            {t('team.workbench.library.model.test')}
          </Button>
          {test && (
            <span
              className={`min-w-0 text-12px break-all ${test.ok ? 'text-success' : 'text-danger'}`}
              data-testid='doc-library-model-result'
            >
              {'dims' in test
                ? t('team.workbench.library.model.testOk', { dims: test.dims })
                : t('team.workbench.library.model.testFailed', { error: formatTestError(test.error) })}
            </span>
          )}
        </div>
      </div>
    </Modal>
  );
}
