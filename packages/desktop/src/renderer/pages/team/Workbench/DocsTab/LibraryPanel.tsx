/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Message, Popconfirm, Spin, Tag, Tooltip } from '@arco-design/web-react';
import { DeleteOne, FileText, FolderOpen, Refresh } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { DocAddResult, DocRecord } from '@/common/types/todo/docLibrary';
import type { WorkbenchEntry } from '@renderer/pages/todo/workbench/useWorkbenches';
import EmbeddingModelModal from './EmbeddingModelModal';
import LibrarySearch from './LibrarySearch';
import { useDocLibrary, useDocLibraryModel } from './useDocLibrary';

const KIND_COLOR: Record<DocRecord['kind'], string> = { docx: 'arcoblue', xlsx: 'green', pdf: 'red' };
const STATUS_COLOR: Record<DocRecord['status'], string> = {
  ready: 'green',
  embedding: 'arcoblue',
  stale: 'orange',
  missing: 'gray',
  failed: 'red',
};

/** One document: its type, title, size in passages, status and actions. */
function DocRow({ doc, team_id, onChanged }: { doc: DocRecord; team_id: string; onChanged: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const act = async (work: () => Promise<unknown>, failure: string) => {
    setBusy(true);
    try {
      await work();
      onChanged();
    } catch (error) {
      console.error('[DocLibrary] action failed:', error);
      Message.error(t(failure));
    } finally {
      setBusy(false);
    }
  };
  const status =
    doc.status === 'embedding'
      ? t('team.workbench.library.status.embedding', { done: doc.embedded, total: doc.chunks })
      : doc.status === 'failed'
        ? t(`team.workbench.library.errors.${doc.error ?? 'unreadable'}`)
        : t(`team.workbench.library.status.${doc.status}`);
  return (
    <div
      className='group flex items-center gap-8px px-8px py-6px rd-6px hover:bg-fill-2 min-w-0'
      data-testid='doc-library-doc'
    >
      <Tag size='small' color={KIND_COLOR[doc.kind]} className='!w-46px shrink-0 text-center !px-0'>
        {doc.kind.toUpperCase()}
      </Tag>
      <span className='flex-1 min-w-0 flex flex-col'>
        <span className='truncate text-13px text-t-primary' title={doc.source}>
          {doc.title}
        </span>
        <span className='truncate text-11px text-t-tertiary'>
          {[
            t('team.workbench.library.passages', { count: doc.chunks }),
            doc.sections ? t('team.workbench.library.sections', { count: doc.sections }) : '',
            doc.pages ? t('team.workbench.library.pages', { count: doc.pages }) : '',
            t(`team.workbench.library.addedBy.${doc.added_by}`),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <Tag size='small' color={STATUS_COLOR[doc.status]} className='shrink-0' data-testid='doc-library-doc-status'>
        {status}
      </Tag>
      <span className='shrink-0 flex items-center gap-2px'>
        <Tooltip content={t('team.workbench.library.openSource')} mini>
          <Button
            size='mini'
            type='text'
            disabled={doc.status === 'missing'}
            icon={<FolderOpen theme='outline' size='14' fill='currentColor' />}
            aria-label={t('team.workbench.library.openSource')}
            onClick={() =>
              void ipcBridge.shell.openFile.invoke(doc.source).catch(() => {
                Message.error(t('team.workbench.docs.openFailed'));
              })
            }
          />
        </Tooltip>
        <Tooltip content={t('team.workbench.library.openText')} mini>
          <Button
            size='mini'
            type='text'
            disabled={doc.chunks === 0}
            icon={<FileText theme='outline' size='14' fill='currentColor' />}
            aria-label={t('team.workbench.library.openText')}
            onClick={() =>
              void act(
                () => ipcBridge.docLibrary.openText.invoke({ team_id, id: doc.id }),
                'team.workbench.docs.openFailed'
              )
            }
          />
        </Tooltip>
        <Tooltip content={t('team.workbench.library.reindex')} mini>
          <Button
            size='mini'
            type='text'
            loading={busy}
            disabled={doc.status === 'missing'}
            icon={<Refresh theme='outline' size='14' fill='currentColor' />}
            aria-label={t('team.workbench.library.reindex')}
            data-testid='doc-library-reindex'
            onClick={() =>
              void act(
                () => ipcBridge.docLibrary.reindex.invoke({ team_id, id: doc.id }),
                'team.workbench.library.actionFailed'
              )
            }
          />
        </Tooltip>
        <Popconfirm
          title={t('team.workbench.library.removeConfirm', { title: doc.title })}
          onOk={() =>
            void act(
              () => ipcBridge.docLibrary.remove.invoke({ team_id, id: doc.id }),
              'team.workbench.library.actionFailed'
            )
          }
        >
          <Button
            size='mini'
            type='text'
            status='danger'
            icon={<DeleteOne theme='outline' size='14' fill='currentColor' />}
            aria-label={t('team.workbench.library.remove')}
            data-testid='doc-library-remove'
          />
        </Popconfirm>
      </span>
    </div>
  );
}

/** What an add did, as one message. */
export function addSummary(
  result: DocAddResult,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  return [
    t('team.workbench.library.addResult.added', { count: result.added.length }),
    result.unchanged.length ? t('team.workbench.library.addResult.unchanged', { count: result.unchanged.length }) : '',
    result.failed.length ? t('team.workbench.library.addResult.failed', { count: result.failed.length }) : '',
    result.skipped ? t('team.workbench.library.addResult.skipped', { count: result.skipped }) : '',
  ]
    .filter(Boolean)
    .join(t('team.workbench.listSeparator'));
}

/**
 * The project's document library: the full text of its documents, cut by chapter and searched by
 * keywords and vectors. The documentation expert adds what it reads; the user adds files, folders
 * or the whole requirement folder, and chooses the embedding model.
 */
export default function LibraryPanel({ workbench }: { workbench: WorkbenchEntry }) {
  const { t } = useTranslation();
  const team_id = workbench.team.id;
  const { state, loading, failed, refresh } = useDocLibrary(team_id);
  const { model, refresh: refreshModel } = useDocLibraryModel();
  const [adding, setAdding] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const requirementsDir = workbench.settings.requirements_dir;

  const add = async (paths: string[] | undefined) => {
    if (!paths?.length) return;
    setAdding(true);
    try {
      const result = await ipcBridge.docLibrary.add.invoke({ team_id, paths });
      const summary = addSummary(result, t);
      if (result.added.length + result.unchanged.length > 0) Message.success(summary);
      else Message.warning(summary);
      await refresh();
    } catch (error) {
      console.error('[DocLibrary] adding failed:', error);
      Message.error(t('team.workbench.library.actionFailed'));
    } finally {
      setAdding(false);
    }
  };
  const pick = async (folder: boolean) => {
    try {
      const picked = await ipcBridge.dialog.showOpen.invoke(
        folder
          ? { properties: ['openDirectory'] }
          : {
              properties: ['openFile', 'multiSelections'],
              filters: [{ name: t('team.workbench.library.fileFilter'), extensions: ['docx', 'xlsx', 'pdf'] }],
            }
      );
      await add(picked);
    } catch (error) {
      console.error('[DocLibrary] opening picker failed:', error);
      Message.error(t('team.workbench.library.actionFailed'));
    }
  };
  const retry = async () => {
    setRetrying(true);
    try {
      await ipcBridge.docLibrary.retry.invoke({ team_id });
      await refresh();
    } catch (error) {
      console.error('[DocLibrary] retry failed:', error);
      Message.error(t('team.workbench.library.actionFailed'));
    } finally {
      setRetrying(false);
    }
  };

  if (loading && state === undefined) return <Spin className='block mx-auto my-16px' size={18} />;
  if (failed && state === undefined) {
    return (
      <div
        className='flex items-center gap-8px px-10px py-8px rd-8px bg-fill-1 text-12px text-danger'
        data-testid='doc-library-load-failed'
      >
        <span className='flex-1 min-w-0'>{t('team.workbench.library.loadFailed')}</span>
        <Button size='mini' onClick={() => void refresh()}>
          {t('team.workbench.library.retry')}
        </Button>
      </div>
    );
  }
  if (state === null) {
    return (
      <div className='px-10px py-8px text-12px text-t-tertiary' data-testid='doc-library-no-workspace'>
        {t('team.workbench.library.noWorkspace')}
      </div>
    );
  }
  const docs = state?.docs ?? [];
  const passages = docs.reduce((sum, doc) => sum + doc.chunks, 0);
  const modelText = model
    ? state?.dims && state.model === model.model
      ? t('team.workbench.library.model.currentDims', { model: model.model, dims: state.dims })
      : model.model
    : t('team.workbench.library.model.none');

  return (
    <div
      className='flex flex-col gap-10px p-12px rd-10px border border-solid border-[var(--border-base)]'
      data-testid='doc-library'
    >
      <div className='flex items-center gap-8px min-w-0 flex-wrap'>
        <span className='text-14px font-600 text-t-primary'>{t('team.workbench.library.title')}</span>
        <span className='text-12px text-t-tertiary'>
          {t('team.workbench.library.summary', { docs: docs.length, passages })}
        </span>
        <span className='ms-auto flex items-center gap-6px min-w-0 text-12px'>
          <span className='shrink-0 text-t-tertiary'>{t('team.workbench.library.model.label')}</span>
          <span className='min-w-0 truncate text-t-primary' data-testid='doc-library-model'>
            {modelText}
          </span>
          <Button size='mini' type='text' data-testid='doc-library-model-change' onClick={() => setChoosing(true)}>
            {model ? t('team.workbench.library.model.change') : t('team.workbench.library.model.choose')}
          </Button>
        </span>
      </div>
      <div className='text-12px text-t-secondary'>{t('team.workbench.library.hint')}</div>
      {!model && (
        <div className='px-10px py-6px rd-6px bg-fill-1 text-12px text-t-secondary' data-testid='doc-library-no-model'>
          {t('team.workbench.library.noModelHint')}
        </div>
      )}
      {state?.embed_error && (
        <div
          className='flex items-center gap-8px px-10px py-6px rd-6px bg-warning-light-1 text-12px text-t-primary'
          data-testid='doc-library-embed-error'
        >
          <span className='flex-1 min-w-0 break-all'>
            {t('team.workbench.library.embedStopped', { error: state.embed_error })}
          </span>
          <Button size='mini' loading={retrying} onClick={() => void retry()}>
            {t('team.workbench.library.retry')}
          </Button>
        </div>
      )}
      <div className='flex flex-wrap items-center gap-8px'>
        <Button size='small' loading={adding} data-testid='doc-library-add-files' onClick={() => void pick(false)}>
          {t('team.workbench.library.addFiles')}
        </Button>
        <Button size='small' disabled={adding} data-testid='doc-library-add-folder' onClick={() => void pick(true)}>
          {t('team.workbench.library.addFolder')}
        </Button>
        {requirementsDir && (
          <Button
            size='small'
            type='primary'
            disabled={adding}
            data-testid='doc-library-add-requirements'
            onClick={() => void add([requirementsDir])}
          >
            {t('team.workbench.library.addRequirements')}
          </Button>
        )}
        {state?.busy && <Spin size={14} className='ms-4px' />}
      </div>
      <LibrarySearch team_id={team_id} disabled={docs.length === 0} />
      {docs.length === 0 ? (
        <div className='px-8px py-10px text-12px text-t-tertiary'>{t('team.workbench.library.empty')}</div>
      ) : (
        <div className='flex flex-col' data-testid='doc-library-docs'>
          {docs.map((doc) => (
            <DocRow key={doc.id} doc={doc} team_id={team_id} onChanged={() => void refresh()} />
          ))}
        </div>
      )}
      <EmbeddingModelModal
        visible={choosing}
        current={model}
        onClose={() => setChoosing(false)}
        onSaved={(saved) => {
          void refreshModel(saved, { revalidate: false });
          void refresh();
        }}
      />
    </div>
  );
}
