/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Empty, Message, Radio, Spin, Tooltip } from '@arco-design/web-react';
import { ArrowLeft, FileDiff, GitCommit, History, LinkOut, User } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type {
  GitBlameLine,
  GitCommitDiff,
  GitHistoryCommit,
  GitWorkbenchScope,
} from '@/common/types/sourceControl/workbenchTypes';
import { usePreviewContext } from '@renderer/pages/conversation/Preview';
import { getFileTypeInfo } from '@renderer/utils/file/fileType';
import { HunkDiffViewer } from '../../shared/HunkDiffViewer';
import styles from './FileInspectorView.module.css';

export type FileInspectorMode = 'fileLog' | 'fileBlame';

export type FileInspectorViewProps = {
  scope: GitWorkbenchScope;
  filePath: string;
  mode: FileInspectorMode;
  isDirty?: boolean;
  onModeChange: (mode: FileInspectorMode) => void;
  onBack: () => void;
  onLocateCommit: (hash: string) => void;
  onOpenWorkingDiff: (filePath: string) => void;
};

const PAGE_SIZE = 80;

/**
 * Dedicated File History (File Log) and Git Blame view, triggered from the Explorer right-click menu,
 * Commit Detail Changes, or Working Copy file rows.
 */
export const FileInspectorView: React.FC<FileInspectorViewProps> = ({
  scope,
  filePath,
  mode,
  isDirty = false,
  onModeChange,
  onBack,
  onLocateCommit,
  onOpenWorkingDiff,
}) => {
  const { t } = useTranslation();
  const { openPreview } = usePreviewContext();

  // File Log state
  const [commits, setCommits] = useState<GitHistoryCommit[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextSkip, setNextSkip] = useState(0);
  const [loadingLog, setLoadingLog] = useState(false);
  const [logError, setLogError] = useState<string>();
  const [selectedCommit, setSelectedCommit] = useState<GitHistoryCommit | null>(null);
  const [commitDiff, setCommitDiff] = useState<GitCommitDiff | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);

  // Blame state
  const [blameLines, setBlameLines] = useState<GitBlameLine[]>([]);
  const [loadingBlame, setLoadingBlame] = useState(false);
  const [blameError, setBlameError] = useState<string>();

  const scopeKey = `${scope.projectId}:${scope.peId}:${scope.relativePath}`;

  const loadFileLog = useCallback(
    async (append: boolean, skip = 0) => {
      setLoadingLog(true);
      setLogError(undefined);
      try {
        const page = await gitWorkbench.fileHistory.invoke({
          scope,
          query: { path: filePath, skip, limit: PAGE_SIZE },
        });
        setCommits((prev) => (append ? [...prev, ...page.commits] : page.commits));
        setHasMore(page.hasMore);
        setNextSkip(page.nextSkip);
        if (!append) {
          setSelectedCommit(page.commits[0] ?? null);
        }
      } catch (err) {
        setLogError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoadingLog(false);
      }
    },
    [scopeKey, filePath]
  );

  useEffect(() => {
    if (mode !== 'fileLog') return;
    void loadFileLog(false, 0);
  }, [mode, loadFileLog]);

  useEffect(() => {
    if (mode !== 'fileLog' || !selectedCommit) {
      setCommitDiff(null);
      return;
    }
    let cancelled = false;
    setLoadingDiff(true);
    void gitWorkbench.diff
      .invoke({ scope, hash: selectedCommit.hash, file: filePath })
      .then((res) => {
        if (!cancelled) setCommitDiff(res);
      })
      .finally(() => {
        if (!cancelled) setLoadingDiff(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scopeKey, mode, selectedCommit?.hash, filePath]);

  useEffect(() => {
    if (mode !== 'fileBlame') return;
    let cancelled = false;
    setLoadingBlame(true);
    setBlameError(undefined);
    void gitWorkbench.blame
      .invoke({ scope, file: filePath })
      .then((lines) => {
        if (!cancelled) setBlameLines(lines);
      })
      .catch((err) => {
        if (!cancelled) setBlameError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingBlame(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scopeKey, mode, filePath]);

  const handleOpenRevision = async (commit: GitHistoryCommit) => {
    try {
      const rev = await gitWorkbench.readRevision.invoke({
        scope,
        anchor: { kind: 'revision', revision: commit.hash },
        file: filePath,
      });
      if (!rev.exists || rev.binary || rev.content === undefined) {
        Message.info(t('sourceGit.inspector.revisionUnavailable'));
        return;
      }
      const name = filePath.split('/').pop() || filePath;
      const { contentType } = getFileTypeInfo(name);
      openPreview(rev.content, contentType === 'markdown' ? 'markdown' : 'code', {
        title: `${name} (${commit.hash.slice(0, 7)})`,
        file_name: name,
        language: name.split('.').pop() || '',
        revision: `${commit.hash}:${filePath}`,
        editable: false,
      });
    } catch (error) {
      Message.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className={styles.root} data-testid='sourcegit-file-inspector'>
      <div className={styles.topBar}>
        <div className='flex items-center gap-8px min-w-0'>
          <Button size='mini' type='text' icon={<ArrowLeft size='14' />} onClick={onBack}>
            {t('common.back')}
          </Button>
          <span className={styles.filePath} title={filePath} data-testid='sourcegit-inspector-path'>
            {filePath}
          </span>
        </div>

        <div className='flex items-center gap-8px shrink-0'>
          {isDirty && (
            <Button
              size='mini'
              type='outline'
              icon={<FileDiff size='12' />}
              onClick={() => onOpenWorkingDiff(filePath)}
            >
              {t('sourceGit.inspector.viewWorkingDiff')}
            </Button>
          )}
          <Radio.Group
            type='button'
            size='mini'
            value={mode}
            onChange={(val) => onModeChange(val as FileInspectorMode)}
          >
            <Radio value='fileLog'>
              <span className='inline-flex items-center gap-4px'>
                <History size='12' />
                {t('sourceGit.inspector.fileLog')}
              </span>
            </Radio>
            <Radio value='fileBlame'>
              <span className='inline-flex items-center gap-4px'>
                <User size='12' />
                {t('sourceGit.inspector.blame')}
              </span>
            </Radio>
          </Radio.Group>
        </div>
      </div>

      {mode === 'fileLog' ? (
        <div className={styles.logSplit} data-testid='sourcegit-file-log-view'>
          <div className={styles.commitList}>
            {logError && <Alert type='error' content={logError} />}
            {loadingLog && commits.length === 0 ? (
              <div className='flex-1 flex items-center justify-center'>
                <Spin />
              </div>
            ) : commits.length === 0 ? (
              <Empty description={t('sourceGit.inspector.noHistory')} />
            ) : (
              <>
                {commits.map((commit) => {
                  const selected = selectedCommit?.hash === commit.hash;
                  return (
                    <div
                      key={commit.hash}
                      role='button'
                      tabIndex={0}
                      className={classNames(styles.commitItem, selected && styles.commitItemSelected)}
                      onClick={() => setSelectedCommit(commit)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') setSelectedCommit(commit);
                      }}
                    >
                      <div className='text-12px font-500 text-t-primary truncate' title={commit.subject}>
                        {commit.subject}
                      </div>
                      <div className='flex items-center justify-between text-11px text-t-tertiary'>
                        <span className='truncate'>{commit.authorName}</span>
                        <span>{new Date(commit.authorDate * 1000).toLocaleDateString()}</span>
                      </div>
                      <div className='flex items-center justify-between pt-2px'>
                        <code className='text-11px text-t-secondary'>{commit.hash.slice(0, 8)}</code>
                        <div className='flex items-center gap-2px'>
                          <Tooltip content={t('sourceGit.inspector.locateInGraph')} mini>
                            <Button
                              size='mini'
                              type='text'
                              className='!px-4px'
                              icon={<GitCommit size='12' />}
                              aria-label={t('sourceGit.inspector.locateInGraph')}
                              onClick={(event) => {
                                event.stopPropagation();
                                onLocateCommit(commit.hash);
                              }}
                            />
                          </Tooltip>
                          <Tooltip content={t('sourceGit.inspector.openRevision')} mini>
                            <Button
                              size='mini'
                              type='text'
                              className='!px-4px'
                              icon={<LinkOut size='12' />}
                              aria-label={t('sourceGit.inspector.openRevision')}
                              onClick={(event) => {
                                event.stopPropagation();
                                void handleOpenRevision(commit);
                              }}
                            />
                          </Tooltip>
                        </div>
                      </div>
                    </div>
                  );
                })}
                {hasMore && (
                  <Button size='mini' loading={loadingLog} onClick={() => void loadFileLog(true, nextSkip)}>
                    {t('sourceGit.commits.loadMore')}
                  </Button>
                )}
              </>
            )}
          </div>

          <div className='flex-1 min-w-0 h-full'>
            <HunkDiffViewer
              filePath={filePath}
              patch={commitDiff?.patch}
              binary={commitDiff?.binary}
              truncated={commitDiff?.truncated}
              loading={loadingDiff}
              hunkMode='readonly'
            />
          </div>
        </div>
      ) : (
        <div className={styles.blameTableWrap} data-testid='sourcegit-file-blame-view'>
          {blameError ? (
            <div className='p-12px'>
              <Alert type='error' content={blameError} />
            </div>
          ) : loadingBlame ? (
            <div className='h-full flex items-center justify-center'>
              <Spin />
            </div>
          ) : blameLines.length === 0 ? (
            <div className='h-full flex items-center justify-center'>
              <Empty description={t('sourceGit.inspector.noBlame')} />
            </div>
          ) : (
            blameLines.map((line, idx) => {
              const prevHash = idx > 0 ? blameLines[idx - 1].hash : null;
              const isNewGroup = prevHash !== line.hash;
              return (
                <div
                  key={line.line}
                  className={classNames(styles.blameRow, isNewGroup && idx > 0 && styles.blameGroupStart)}
                >
                  <span className={styles.blameCell}>
                    {isNewGroup ? (
                      line.committed ? (
                        <Button
                          size='mini'
                          type='text'
                          className='!p-0 !h-auto font-mono text-11px'
                          onClick={() => onLocateCommit(line.hash)}
                        >
                          {line.hash.slice(0, 7)}
                        </Button>
                      ) : (
                        <span className='text-11px text-warning'>{t('sourceGit.inspector.uncommitted')}</span>
                      )
                    ) : null}
                  </span>
                  <span className={classNames(styles.blameCell, 'text-11px text-t-secondary')} title={line.author}>
                    {isNewGroup ? line.author || '' : ''}
                  </span>
                  <span className={classNames(styles.blameCell, 'text-11px text-t-tertiary')}>
                    {isNewGroup && line.authorTime ? new Date(line.authorTime * 1000).toLocaleDateString() : ''}
                  </span>
                  <span
                    className={classNames(
                      styles.blameCell,
                      'text-right text-11px text-t-tertiary border-r border-solid border-[var(--border-base)]'
                    )}
                  >
                    {line.line}
                  </span>
                  <span className={styles.blameCode}>{line.content}</span>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
