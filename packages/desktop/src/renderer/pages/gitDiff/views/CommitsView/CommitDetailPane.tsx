/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Empty, Message, Spin, Tabs, Tag, Tooltip } from '@arco-design/web-react';
import { Copy, History, User } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type {
  GitCommitDetails,
  GitCommitDiff,
  GitHistoryCommit,
  GitWorkbenchScope,
} from '@/common/types/sourceControl/workbenchTypes';
import type { GitFileDocument } from '@/common/types/sourceControl/workingTreeTypes';
import { copyText } from '@/renderer/utils/ui/clipboard';
import { DiffCanvas } from '../../components/DiffCanvas';
import styles from './CommitsView.module.css';

export type CommitDetailPaneProps = {
  scope: GitWorkbenchScope;
  commitHash: string | null;
  commit: GitHistoryCommit | null;
  outsideLoadedList?: boolean;
  onLocateInList?: (hash: string) => void;
  onJumpToCommit: (hash: string) => void;
  onInspectFile: (filePath: string, mode: 'fileLog' | 'fileBlame') => void;
};

const statusColor = (status: string): string => {
  if (status.startsWith('A')) return 'text-success';
  if (status.startsWith('D')) return 'text-danger';
  if (status.startsWith('R')) return 'text-primary';
  return 'text-warning';
};

/**
 * Lower detail pane of the Commits view:
 * `Changes` (file list + full-context syntax-highlighted DiffCanvas) and `Information` (metadata, parents, body).
 */
export const CommitDetailPane: React.FC<CommitDetailPaneProps> = ({
  scope,
  commitHash,
  commit,
  outsideLoadedList = false,
  onLocateInList,
  onJumpToCommit,
  onInspectFile,
}) => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<'changes' | 'info'>('changes');
  const [details, setDetails] = useState<GitCommitDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState<string>();
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [fileDoc, setFileDoc] = useState<GitFileDocument | null>(null);
  const [diff, setDiff] = useState<GitCommitDiff | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [diffError, setDiffError] = useState<string>();

  const scopeKey = `${scope.projectId}:${scope.peId}:${scope.relativePath}`;
  const effectiveHash = commit?.hash ?? commitHash;
  const resolvedCommit = commit ?? details?.commit ?? null;

  useEffect(() => {
    if (!effectiveHash) {
      setDetails(null);
      setSelectedFile('');
      setFileDoc(null);
      setDiff(null);
      return;
    }
    let cancelled = false;
    setDetails(null);
    setSelectedFile('');
    setFileDoc(null);
    setDiff(null);
    setLoadingDetails(true);
    setDetailsError(undefined);
    void gitWorkbench.details
      .invoke({ scope, hash: effectiveHash })
      .then((res) => {
        if (cancelled) return;
        setDetails(res);
        setSelectedFile(res.files[0]?.path ?? '');
      })
      .catch((error) => {
        if (cancelled) return;
        setDetailsError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setLoadingDetails(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scopeKey, effectiveHash]);

  useEffect(() => {
    if (!effectiveHash || !selectedFile) {
      setFileDoc(null);
      setDiff(null);
      return;
    }
    let cancelled = false;
    setLoadingDiff(true);
    setDiffError(undefined);

    const matchedFile = details?.files.find((f) => f.path === selectedFile);
    const loadDoc = gitWorkbench.workingTreeDocument?.invoke;

    if (loadDoc) {
      void loadDoc({
        scope,
        request: {
          file: selectedFile,
          ...(matchedFile?.oldPath ? { oldPath: matchedFile.oldPath } : {}),
          source: 'commit',
          targetRef: effectiveHash,
        },
      })
        .then((doc) => {
          if (!cancelled) {
            setFileDoc(doc);
            setDiff(null);
          }
        })
        .catch((error) => {
          if (!cancelled) setDiffError(error instanceof Error ? error.message : String(error));
        })
        .finally(() => {
          if (!cancelled) setLoadingDiff(false);
        });
    } else {
      setFileDoc(null);
      void gitWorkbench.diff
        .invoke({ scope, hash: effectiveHash, file: selectedFile })
        .then((res) => {
          if (!cancelled) setDiff(res);
        })
        .catch((error) => {
          if (!cancelled) setDiffError(error instanceof Error ? error.message : String(error));
        })
        .finally(() => {
          if (!cancelled) setLoadingDiff(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [scopeKey, effectiveHash, selectedFile, details?.files]);

  if (!effectiveHash) {
    return (
      <div className={styles.detailPane}>
        <div className='flex-1 flex items-center justify-center'>
          <Empty description={t('gitDiff.commits.selectCommit')} />
        </div>
      </div>
    );
  }

  const handleCopySha = () => {
    void copyText(effectiveHash).then(() => Message.success(t('gitDiff.commits.shaCopied')));
  };

  const commitSubject = resolvedCommit?.subject || details?.body?.split(/\r?\n/)[0] || '';

  return (
    <div className={styles.detailPane} data-testid='gitdiff-commit-detail'>
      <div className='shrink-0 flex items-center justify-between gap-12px px-10px border-b border-solid border-[var(--border-base)] bg-2'>
        <Tabs
          activeTab={activeTab}
          type='text'
          size='small'
          className='shrink-0 [&_.arco-tabs-header-nav::before]:hidden'
          onChange={(k) => setActiveTab(k as 'changes' | 'info')}
        >
          <Tabs.TabPane
            key='changes'
            title={`${t('gitDiff.commits.tabs.changes')}${details ? ` (${details.files.length})` : ''}`}
          />
          <Tabs.TabPane key='info' title={t('gitDiff.commits.tabs.info')} />
        </Tabs>

        <div className='flex items-center gap-8px min-w-0 text-12px text-t-secondary'>
          {commitSubject && (
            <span className='truncate text-t-primary font-500 max-w-360px' title={commitSubject}>
              {commitSubject}
            </span>
          )}
          <code className='text-11px shrink-0' data-testid='gitdiff-commit-detail-sha'>
            {effectiveHash.slice(0, 10)}
          </code>
          <Tooltip content={t('gitDiff.commits.menu.copySha')} mini>
            <Button
              size='mini'
              type='text'
              icon={<Copy size='12' />}
              aria-label={t('gitDiff.commits.menu.copySha')}
              onClick={handleCopySha}
            />
          </Tooltip>
        </div>
      </div>

      {outsideLoadedList && onLocateInList && (
        <div
          className='shrink-0 flex items-center justify-between gap-8px px-12px py-4px text-12px bg-fill-1 border-b border-solid border-[var(--border-base)] text-t-secondary'
          data-testid='gitdiff-outside-loaded-banner'
        >
          <span className='truncate'>
            {t('gitDiff.commits.outsideLoadedPage')} · <code>{effectiveHash.slice(0, 10)}</code>
          </span>
          <Button size='mini' type='text' onClick={() => onLocateInList(effectiveHash)}>
            {t('gitDiff.commits.filterToCommit')}
          </Button>
        </div>
      )}

      {loadingDetails ? (
        <div className='flex-1 flex items-center justify-center'>
          <Spin />
        </div>
      ) : detailsError ? (
        <div className='p-12px text-12px text-danger'>{detailsError}</div>
      ) : activeTab === 'info' ? (
        <div className='flex-1 min-h-0 overflow-y-auto p-14px flex flex-col gap-10px text-12px'>
          <div className='grid grid-cols-[100px_1fr] gap-y-6px gap-x-12px'>
            <span className='text-t-tertiary'>{t('gitDiff.commits.info.sha')}</span>
            <code className='text-t-primary break-all'>{effectiveHash}</code>

            {resolvedCommit && (
              <>
                <span className='text-t-tertiary'>{t('gitDiff.commits.info.author')}</span>
                <span className='text-t-primary'>
                  {resolvedCommit.authorName} &lt;{resolvedCommit.authorEmail}&gt; ·{' '}
                  {new Date(resolvedCommit.authorDate * 1000).toLocaleString()}
                </span>

                <span className='text-t-tertiary'>{t('gitDiff.commits.info.committer')}</span>
                <span className='text-t-primary'>
                  {resolvedCommit.committerName} &lt;{resolvedCommit.committerEmail}&gt; ·{' '}
                  {new Date(resolvedCommit.commitDate * 1000).toLocaleString()}
                </span>
              </>
            )}

            {resolvedCommit && resolvedCommit.parents.length > 0 && (
              <>
                <span className='text-t-tertiary'>{t('gitDiff.commits.info.parents')}</span>
                <div className='flex flex-wrap gap-6px'>
                  {resolvedCommit.parents.map((parent) => (
                    <Button key={parent} size='mini' type='text' onClick={() => onJumpToCommit(parent)}>
                      <code>{parent.slice(0, 10)}</code>
                    </Button>
                  ))}
                </div>
              </>
            )}

            {resolvedCommit && resolvedCommit.refs.length > 0 && (
              <>
                <span className='text-t-tertiary'>{t('gitDiff.commits.info.refs')}</span>
                <div className='flex flex-wrap gap-4px'>
                  {resolvedCommit.refs.map((ref) => (
                    <Tag key={ref} size='small' color='arcoblue'>
                      {ref}
                    </Tag>
                  ))}
                </div>
              </>
            )}
          </div>

          <pre className='m-0 p-10px rd-6px bg-2 border border-solid border-[var(--border-base)] text-t-primary whitespace-pre-wrap break-words font-sans text-13px leading-relaxed'>
            {details?.body || resolvedCommit?.subject || ''}
          </pre>
        </div>
      ) : (
        <div className={styles.changesSplit}>
          <div className={styles.fileList}>
            {details?.files.length === 0 ? (
              <Empty description={t('gitDiff.commits.noChangedFiles')} />
            ) : (
              details?.files.map((file) => (
                <div
                  key={`${file.status}:${file.path}`}
                  role='button'
                  tabIndex={0}
                  className={classNames(styles.fileRow, selectedFile === file.path && styles.fileRowSelected)}
                  title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
                  onClick={() => setSelectedFile(file.path)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') setSelectedFile(file.path);
                  }}
                >
                  <span className={classNames(styles.statusBadge, statusColor(file.status))}>{file.status[0]}</span>
                  <span className='flex-1 min-w-0 truncate'>{file.path}</span>
                </div>
              ))
            )}
          </div>

          <div className='flex-1 min-w-0 h-full'>
            <DiffCanvas
              filePath={selectedFile}
              document={fileDoc}
              patch={diff?.patch}
              binary={diff?.binary}
              truncated={diff?.truncated}
              loading={loadingDiff}
              error={diffError}
              hunkMode='readonly'
              headerExtra={
                selectedFile ? (
                  <div className='flex items-center gap-4px'>
                    <Button
                      size='mini'
                      type='text'
                      icon={<History size='12' />}
                      onClick={() => onInspectFile(selectedFile, 'fileLog')}
                    >
                      {t('gitDiff.inspector.fileLog')}
                    </Button>
                    <Button
                      size='mini'
                      type='text'
                      icon={<User size='12' />}
                      onClick={() => onInspectFile(selectedFile, 'fileBlame')}
                    >
                      {t('gitDiff.inspector.blame')}
                    </Button>
                  </div>
                ) : null
              }
            />
          </div>
        </div>
      )}
    </div>
  );
};
