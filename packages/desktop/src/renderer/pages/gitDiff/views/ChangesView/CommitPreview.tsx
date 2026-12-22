/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Modal } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type { GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type { GitFileDocument, GitPartialFile } from '@/common/types/sourceControl/workingTreeTypes';
import type { LineSelection } from '../../store/useReviewSession';
import type { ChangeEntryItem } from '../../components/ChangesTree/treeModel';
import { DiffCanvas } from '../../components/DiffCanvas';
import { computeFullFileDiff } from '../../components/DiffCanvas/diffModel';

type Props = {
  scope: GitWorkbenchScope;
  entries: ChangeEntryItem[];
  staged: boolean;
  partials: ReadonlyMap<string, GitPartialFile>;
  excluded: ReadonlyMap<string, LineSelection>;
  revision: number;
  close: () => void;
};

/** Read only the selected document. Never show the entire worktree as a partial commit. */
export function CommitPreview({ scope, entries, staged, partials, excluded, revision, close }: Props) {
  const { t } = useTranslation();
  const [path, setPath] = useState(entries[0]?.path);
  const entry = entries.find((item) => item.path === path) ?? entries[0];
  const partial = entry && !staged ? partials.get(entry.path) : undefined;
  const [doc, setDoc] = useState<GitFileDocument>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    setDoc(undefined);
    setError(undefined);
    if (!entry) return;
    let cancelled = false;
    void gitWorkbench.workingTreeDocument
      .invoke({
        scope,
        request: {
          file: entry.path,
          oldPath: entry.oldPath,
          untracked: entry.untracked,
          source: staged ? 'staged' : 'worktree',
          againstHead: !staged,
        },
      })
      .then((result) => {
        if (cancelled) return;
        if (partial && (result.truncated || result.binary || (result.newSha256 ?? null) !== partial.expectedSha256)) {
          setError(t('gitDiff.commitBox.selectionChanged'));
          return;
        }
        setDoc(partial ? { ...result, newContent: partial.resolvedContent } : result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [scope, entry?.path, entry?.oldPath, entry?.untracked, partial, staged, revision]);
  const diff = useMemo(
    () => (doc && !doc.binary && !doc.truncated ? computeFullFileDiff(doc.oldContent, doc.newContent) : undefined),
    [doc]
  );
  let added = 0;
  let removed = 0;
  let unknown = false;
  const files = entries.map((item) => {
    let additions = item.additions;
    let deletions = item.deletions;
    const omitted = staged ? undefined : excluded.get(item.path);
    if (item.path === doc?.file && diff) {
      additions = diff.additions;
      deletions = diff.deletions;
    } else if (omitted) {
      additions = omitted.additions;
      deletions = omitted.deletions;
    } else if (item.binary || (item.staged && item.unstaged) || additions === undefined || deletions === undefined) {
      additions = undefined;
      deletions = undefined;
      unknown = true;
    }
    added += additions ?? 0;
    removed += deletions ?? 0;
    return (
      <Button
        key={item.path}
        size='small'
        type={item === entry ? 'primary' : 'text'}
        className='!flex !items-center !justify-start w-full shrink-0'
        title={item.path}
        onClick={() => setPath(item.path)}
      >
        <span className='truncate'>{item.path}</span>
        {omitted && <span className='ms-4px'>{t('gitDiff.commitBox.partial')}</span>}
        {additions !== undefined && (
          <span className='ms-auto ps-6px'>
            +{additions} −{deletions}
          </span>
        )}
      </Button>
    );
  });
  return (
    <Modal visible title={t('gitDiff.commitBox.preview')} style={{ width: '90vw' }} footer={null} onCancel={close}>
      <div className='mb-8px'>
        {t('gitDiff.commitBox.previewStats', { count: entries.length, added, removed })}
        {unknown && <span className='ms-8px text-t-tertiary'>{t('gitDiff.commitBox.unknownStats')}</span>}
      </div>
      <div className='flex h-65vh gap-8px'>
        <div className='flex flex-col w-28% overflow-auto gap-4px'>{files}</div>
        <div className='flex-1 min-w-0'>
          <DiffCanvas
            showAllWhitespace
            key={entry?.path}
            document={doc?.file === entry?.path ? doc : null}
            computedDiff={diff}
            loading={!!entry && !doc && !error}
            filePath={entry?.path}
            error={error}
          />
        </div>
      </div>
    </Modal>
  );
}
