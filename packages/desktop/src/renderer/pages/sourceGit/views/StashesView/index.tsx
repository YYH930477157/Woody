/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Empty, Modal, Spin, Tabs, Tag } from '@arco-design/web-react';
import { Archive, Delete, History, Plus } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type { GitStash } from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type { GitStashFile } from '@/common/types/sourceControl/workingTreeTypes';
import { LocalHistory } from '@renderer/pages/conversation/SourceControl/Workbench/Storage/LocalHistory';
import { HunkDiffViewer } from '../../shared/HunkDiffViewer';
import styles from './StashesView.module.css';

export type StashesViewProps = {
  scope: GitWorkbenchScope;
  stashes: GitStash[];
  busy: boolean;
  onOpenSaveStash: () => void;
  onApplyStash: (stash: GitStash) => Promise<void>;
  onPopStash: (stash: GitStash) => Promise<void>;
  onDropStash: (stash: GitStash) => Promise<void>;
};

/**
 * SourceGit Stashes & Local History view:
 * Sub-tab 1: 3-column Git Stashes viewer (stash list -> changed files -> diff).
 * Sub-tab 2: Retained Woody Local History (auto-recorded saves & guarded file restore).
 */
export const StashesView: React.FC<StashesViewProps> = ({
  scope,
  stashes,
  busy,
  onOpenSaveStash,
  onApplyStash,
  onPopStash,
  onDropStash,
}) => {
  const { t } = useTranslation();
  const [subTab, setSubTab] = useState<'stashes' | 'localHistory'>('stashes');
  const [selectedRef, setSelectedRef] = useState<string>('');
  const [files, setFiles] = useState<GitStashFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [diffState, setDiffState] = useState<{ patch?: string; binary?: boolean; truncated?: boolean }>({});
  const [loadingDiff, setLoadingDiff] = useState(false);

  const scopeKey = `${scope.projectId}:${scope.peId}:${scope.relativePath}`;
  const historyScope = useMemo(() => ({ ...scope, relativePath: '' }), [scopeKey]);

  const activeStash = useMemo(
    () => stashes.find((s) => s.ref === selectedRef) ?? stashes[0] ?? null,
    [stashes, selectedRef]
  );

  useEffect(() => {
    if (!activeStash) {
      setFiles([]);
      setSelectedFile('');
      setDiffState({});
      return;
    }
    let cancelled = false;
    setLoadingFiles(true);
    void gitWorkbench.operate
      .invoke({
        scope,
        request: { kind: 'stash.files', ref: activeStash.ref, expectedRef: activeStash.hash },
      })
      .then((res) => {
        if (cancelled) return;
        const nextFiles = res.data?.stashFiles ?? [];
        setFiles(nextFiles);
        setSelectedFile(nextFiles[0]?.path ?? '');
      })
      .finally(() => {
        if (!cancelled) setLoadingFiles(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scopeKey, activeStash?.ref, activeStash?.hash]);

  useEffect(() => {
    if (!activeStash || !selectedFile) {
      setDiffState({});
      return;
    }
    let cancelled = false;
    setLoadingDiff(true);
    void gitWorkbench.operate
      .invoke({
        scope,
        request: {
          kind: 'stash.fileDiff',
          ref: activeStash.ref,
          expectedRef: activeStash.hash,
          file: selectedFile,
        },
      })
      .then((res) => {
        if (!cancelled) {
          setDiffState({
            patch: res.data?.patch,
            binary: res.data?.binary,
            truncated: res.data?.truncated,
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDiff(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scopeKey, activeStash?.ref, activeStash?.hash, selectedFile]);

  const confirmDrop = (stash: GitStash) => {
    Modal.confirm({
      title: t('sourceGit.stashes.dropConfirmTitle'),
      content: `${stash.ref} · ${stash.subject}`,
      okText: t('common.delete'),
      cancelText: t('common.cancel'),
      okButtonProps: { status: 'danger' },
      onOk: () => onDropStash(stash),
    });
  };

  return (
    <div className={styles.root} data-testid='sourcegit-stashes-view'>
      <div className={styles.headerBar}>
        <Tabs
          activeTab={subTab}
          type='text'
          size='small'
          className='[&_.arco-tabs-header-nav::before]:hidden'
          onChange={(k) => setSubTab(k as 'stashes' | 'localHistory')}
        >
          <Tabs.TabPane
            key='stashes'
            title={
              <span className='inline-flex items-center gap-4px'>
                <Archive size='13' />
                {t('sourceGit.stashes.gitStashes')} ({stashes.length})
              </span>
            }
          />
          <Tabs.TabPane
            key='localHistory'
            title={
              <span className='inline-flex items-center gap-4px'>
                <History size='13' />
                {t('sourceGit.stashes.localHistory')}
              </span>
            }
          />
        </Tabs>

        {subTab === 'stashes' && (
          <Button size='mini' type='primary' disabled={busy} icon={<Plus size='12' />} onClick={onOpenSaveStash}>
            {t('sourceGit.stashes.newStash')}
          </Button>
        )}
      </div>

      {subTab === 'localHistory' ? (
        <div className='flex-1 min-h-0 overflow-auto p-12px' data-testid='sourcegit-local-history-panel'>
          <LocalHistory key={JSON.stringify(historyScope)} scope={historyScope} />
        </div>
      ) : (
        <div className={styles.threeCol}>
          <div className={styles.stashCol}>
            {stashes.length === 0 ? (
              <Empty description={t('sourceGit.stashes.empty')} />
            ) : (
              stashes.map((stash) => {
                const selected = activeStash?.ref === stash.ref;
                return (
                  <div
                    key={`${stash.ref}:${stash.hash}`}
                    role='button'
                    tabIndex={0}
                    className={classNames(styles.stashCard, selected && styles.stashCardSelected)}
                    onClick={() => setSelectedRef(stash.ref)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') setSelectedRef(stash.ref);
                    }}
                  >
                    <div className='flex items-center justify-between gap-6px'>
                      <Tag size='small' color='arcoblue'>
                        {stash.ref}
                      </Tag>
                      <span className='text-11px text-t-tertiary'>
                        {new Date(stash.date * 1000).toLocaleDateString()}
                      </span>
                    </div>
                    <div className='text-12px text-t-primary truncate' title={stash.subject}>
                      {stash.subject}
                    </div>
                    <div className='flex items-center gap-4px pt-2px'>
                      <Button
                        size='mini'
                        type='outline'
                        disabled={busy}
                        onClick={(event) => {
                          event.stopPropagation();
                          void onApplyStash(stash);
                        }}
                      >
                        {t('sourceGit.stashes.apply')}
                      </Button>
                      <Button
                        size='mini'
                        type='primary'
                        disabled={busy}
                        onClick={(event) => {
                          event.stopPropagation();
                          void onPopStash(stash);
                        }}
                      >
                        {t('sourceGit.stashes.pop')}
                      </Button>
                      <Button
                        size='mini'
                        type='text'
                        status='danger'
                        disabled={busy}
                        icon={<Delete size='12' />}
                        aria-label={t('sourceGit.stashes.drop')}
                        onClick={(event) => {
                          event.stopPropagation();
                          confirmDrop(stash);
                        }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div className={styles.filesCol}>
            {loadingFiles ? (
              <div className='flex-1 flex items-center justify-center'>
                <Spin size={16} />
              </div>
            ) : files.length === 0 ? (
              <Empty description={t('sourceGit.stashes.noFiles')} />
            ) : (
              files.map((file) => (
                <div
                  key={`${file.status}:${file.path}`}
                  role='button'
                  tabIndex={0}
                  className={classNames(styles.fileRow, selectedFile === file.path && styles.fileRowSelected)}
                  title={file.path}
                  onClick={() => setSelectedFile(file.path)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') setSelectedFile(file.path);
                  }}
                >
                  <span className='font-mono text-11px font-700 text-warning'>{file.status[0]}</span>
                  <span className='flex-1 min-w-0 truncate'>{file.path}</span>
                </div>
              ))
            )}
          </div>

          <div className='flex-1 min-w-0 h-full'>
            <HunkDiffViewer
              filePath={selectedFile}
              patch={diffState.patch}
              binary={diffState.binary}
              truncated={diffState.truncated}
              loading={loadingDiff}
              hunkMode='readonly'
            />
          </div>
        </div>
      )}
    </div>
  );
};
