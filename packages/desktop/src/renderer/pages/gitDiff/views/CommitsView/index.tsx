/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Dropdown, Empty, Message, Modal, Spin, Tag } from '@arco-design/web-react';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import { GraphLayout, visualizeRow } from '@/common/git/graph';
import type { GitHistoryCommit, GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import { copyText } from '@/renderer/utils/ui/clipboard';
import { CommitContextMenu, type CommitContextMenuAction } from './CommitContextMenu';
import { CommitDetailPane } from './CommitDetailPane';
import { CommitFilterBar, type CommitFilterState } from './CommitFilterBar';
import { CommitGraphCell, WorkingCopyGraphCell } from './CommitGraphCell';
import styles from './CommitsView.module.css';

export type CommitsViewProps = {
  scope: GitWorkbenchScope;
  revision: number;
  head: string | null;
  branch: string | null;
  workingChangesCount: number;
  conflictCount: number;
  canRewrite: boolean;
  searchVisible: boolean;
  activeRef?: string;
  initialPathFilter?: string;
  highlightCommitHash?: string;
  onClearRef: () => void;
  onOpenWorkingCopy: () => void;
  onInspectFile: (filePath: string, mode: 'fileLog' | 'fileBlame') => void;
  onOpenCreateBranch: (target: string) => void;
  onOpenCreateTag: (target: string) => void;
  onOpenReset: (commit: GitHistoryCommit) => void;
  onOpenReword: (commit: GitHistoryCommit) => void;
  onRunCommitOperation: (
    kind: 'cherry-pick' | 'revert' | 'history.squash' | 'history.fixup' | 'history.drop',
    commit: GitHistoryCommit
  ) => Promise<void>;
};

const PAGE_SIZE = 100;
const VIRTUALIZE_COMMITS_THRESHOLD = 200;

function formatRelativeTime(unixSec: number): string {
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diffSec < 60) return `${diffSec}s`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  if (diffSec < 2592000) return `${Math.floor(diffSec / 86400)}d`;
  return new Date(unixSec * 1000).toLocaleDateString();
}

const EMPTY_FILTER: CommitFilterState = {
  text: '',
  author: '',
  path: '',
  firstParent: false,
  noMerges: false,
};

/**
 * Commit Graph & History view: Bezier SVG lanes, virtual Working Copy row,
 * search/filter bar, right-click commit actions, and full-context DiffCanvas detail pane.
 */
export const CommitsView: React.FC<CommitsViewProps> = ({
  scope,
  revision,
  head,
  branch,
  workingChangesCount,
  conflictCount,
  canRewrite,
  searchVisible,
  activeRef,
  initialPathFilter,
  highlightCommitHash,
  onClearRef,
  onOpenWorkingCopy,
  onInspectFile,
  onOpenCreateBranch,
  onOpenCreateTag,
  onOpenReset,
  onOpenReword,
  onRunCommitOperation,
}) => {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<CommitFilterState>(() => ({
    ...EMPTY_FILTER,
    path: initialPathFilter ?? '',
  }));
  const [commits, setCommits] = useState<GitHistoryCommit[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextSkip, setNextSkip] = useState(0);
  const [snapshot, setSnapshot] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string>();
  const [selectedHash, setSelectedHash] = useState<string | null>(highlightCommitHash ?? null);
  const [pinnedHash, setPinnedHash] = useState<string | null>(highlightCommitHash ?? null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const virtuosoRef = useRef<VirtuosoHandle | null>(null);
  const lastScrolledHashRef = useRef<string | undefined>(undefined);
  const pinnedHashRef = useRef<string | null>(highlightCommitHash ?? null);
  pinnedHashRef.current = pinnedHash;

  const scopeKey = `${scope.projectId}:${scope.peId}:${scope.relativePath}`;

  useEffect(() => {
    if (initialPathFilter !== undefined) {
      setFilter((prev) => ({ ...prev, path: initialPathFilter }));
    }
  }, [initialPathFilter]);

  useEffect(() => {
    if (highlightCommitHash) {
      setPinnedHash(highlightCommitHash);
      setSelectedHash(highlightCommitHash);
      lastScrolledHashRef.current = undefined;
    } else {
      setPinnedHash(null);
    }
  }, [highlightCommitHash]);

  useEffect(() => {
    const targetHash = pinnedHash ?? highlightCommitHash;
    if (!targetHash || lastScrolledHashRef.current === targetHash) return;
    const idx = commits.findIndex((c) => c.hash === targetHash);
    if (idx >= 0 && commits.length > VIRTUALIZE_COMMITS_THRESHOLD && virtuosoRef.current) {
      virtuosoRef.current.scrollToIndex({ index: idx, align: 'center', behavior: 'smooth' });
      lastScrolledHashRef.current = targetHash;
      return;
    }
    const rowEl = rowRefs.current[targetHash];
    if (rowEl) {
      rowEl.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      lastScrolledHashRef.current = targetHash;
    }
  }, [pinnedHash, highlightCommitHash, commits]);

  const loadPage = useCallback(
    async (append: boolean, skip = 0, existingSnapshot?: string) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(undefined);
      try {
        const page = await gitWorkbench.history.invoke({
          scope,
          query: {
            skip,
            limit: PAGE_SIZE,
            ref: activeRef || undefined,
            text: filter.text.trim() || undefined,
            author: filter.author.trim() || undefined,
            path: filter.path.trim() || undefined,
            firstParent: filter.firstParent || undefined,
            noMerges: filter.noMerges || undefined,
            snapshot: append ? existingSnapshot : undefined,
          },
        });
        setCommits((prev) => (append ? [...prev, ...page.commits] : page.commits));
        setHasMore(page.hasMore);
        setNextSkip(page.nextSkip);
        setSnapshot(page.snapshot);
        if (!append) {
          const pinned = pinnedHashRef.current;
          setSelectedHash((prev) => {
            if (pinned) return pinned;
            if (prev && page.commits.some((c) => c.hash === prev)) return prev;
            return page.commits[0]?.hash ?? null;
          });
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [scopeKey, activeRef, filter.text, filter.author, filter.path, filter.firstParent, filter.noMerges]
  );

  useEffect(() => {
    void loadPage(false, 0);
  }, [loadPage, revision]);

  const graphRows = useMemo(() => {
    const known = new Set(commits.map((c) => c.hash));
    const layout = new GraphLayout(known);
    const raw = commits.map((c) => layout.add(c.hash, c.parents));
    return raw.map((row, idx) => visualizeRow(row, idx, layout.segments, false));
  }, [commits]);

  const selectedCommit = useMemo(() => commits.find((c) => c.hash === selectedHash) ?? null, [commits, selectedHash]);

  const handleContextAction = (action: CommitContextMenuAction, commit: GitHistoryCommit) => {
    if (action === 'copySha') {
      void copyText(commit.hash).then(() => Message.success(t('gitDiff.commits.shaCopied')));
      return;
    }
    if (action === 'createBranch') {
      onOpenCreateBranch(commit.hash);
      return;
    }
    if (action === 'createTag') {
      onOpenCreateTag(commit.hash);
      return;
    }
    if (action === 'reset') {
      onOpenReset(commit);
      return;
    }
    if (action === 'reword') {
      onOpenReword(commit);
      return;
    }

    const opMap: Record<
      'cherryPick' | 'revert' | 'squash' | 'fixup' | 'drop',
      'cherry-pick' | 'revert' | 'history.squash' | 'history.fixup' | 'history.drop'
    > = {
      cherryPick: 'cherry-pick',
      revert: 'revert',
      squash: 'history.squash',
      fixup: 'history.fixup',
      drop: 'history.drop',
    };
    const titleKeyMap: Record<'cherryPick' | 'revert' | 'squash' | 'fixup' | 'drop', string> = {
      cherryPick: 'gitDiff.commits.menu.cherryPick',
      revert: 'gitDiff.commits.menu.revert',
      squash: 'gitDiff.commits.menu.squashWithParent',
      fixup: 'gitDiff.commits.menu.fixupWithParent',
      drop: 'gitDiff.commits.menu.drop',
    };
    const kind = opMap[action];
    Modal.confirm({
      title: t(titleKeyMap[action]),
      content: (
        <div className='text-12px'>
          <code>{commit.hash.slice(0, 10)}</code> · {commit.subject}
        </div>
      ),
      okText: t('common.confirm'),
      cancelText: t('common.cancel'),
      okButtonProps: action === 'drop' ? { status: 'danger' } : undefined,
      onOk: async () => {
        await onRunCommitOperation(kind, commit);
      },
    });
  };

  const renderCommitRow = (commit: GitHistoryCommit, idx: number) => {
    const isSelected = commit.hash === selectedHash;
    const isHead = commit.hash === head;
    const rowGraph = graphRows[idx];
    return (
      <Dropdown
        key={commit.hash}
        trigger='contextMenu'
        droplist={
          <CommitContextMenu
            commit={commit}
            canRewrite={canRewrite}
            hasBranch={Boolean(branch)}
            onAction={handleContextAction}
          />
        }
      >
        <div
          ref={(el) => {
            rowRefs.current[commit.hash] = el;
          }}
          role='button'
          tabIndex={0}
          className={classNames(styles.row, isSelected && styles.rowSelected)}
          data-testid={`gitdiff-commit-row-${commit.hash.slice(0, 7)}`}
          onClick={() => {
            setPinnedHash(null);
            setSelectedHash(commit.hash);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              setPinnedHash(null);
              setSelectedHash(commit.hash);
            }
          }}
        >
          <div className={styles.subjectCell}>
            {rowGraph && <CommitGraphCell row={rowGraph} isHead={isHead} isMerge={commit.parents.length > 1} />}
            {commit.refs.slice(0, 3).map((ref) => (
              <Tag
                key={ref}
                size='small'
                color={ref === 'HEAD' ? 'arcoblue' : ref.includes('/') ? 'gray' : 'green'}
                className='!px-5px !h-18px !leading-18px text-10px shrink-0'
              >
                {ref}
              </Tag>
            ))}
            <span className={styles.subjectText} title={commit.subject}>
              {commit.subject}
            </span>
          </div>
          <span className={styles.metaCell} title={commit.authorName}>
            {commit.authorName}
          </span>
          <span className={styles.metaCell} title={new Date(commit.authorDate * 1000).toLocaleString()}>
            {formatRelativeTime(commit.authorDate)}
          </span>
          <span className={styles.shaCell}>{commit.hash.slice(0, 8)}</span>
        </div>
      </Dropdown>
    );
  };

  return (
    <div className={styles.root} data-testid='gitdiff-commits-view'>
      <CommitFilterBar
        visible={searchVisible}
        filter={filter}
        activeRef={activeRef}
        onChange={(next) => {
          setPinnedHash(null);
          setFilter(next);
        }}
        onClearRef={() => {
          setPinnedHash(null);
          onClearRef();
        }}
        onResetAll={() => {
          setPinnedHash(null);
          setFilter(EMPTY_FILTER);
          onClearRef();
        }}
      />

      <div className={styles.graphPane}>
        <div className={styles.tableHeader}>
          <span>{t('gitDiff.commits.columns.graphAndSubject')}</span>
          <span>{t('gitDiff.commits.columns.author')}</span>
          <span>{t('gitDiff.commits.columns.date')}</span>
          <span>{t('gitDiff.commits.columns.sha')}</span>
        </div>

        {error && <Alert type='error' banner content={error} className='shrink-0' />}

        {loading && commits.length === 0 ? (
          <div className='flex-1 flex items-center justify-center'>
            <Spin />
          </div>
        ) : (
          <div className={styles.list} data-testid='gitdiff-commit-list'>
            {(workingChangesCount > 0 || conflictCount > 0) && (
              <div
                role='button'
                tabIndex={0}
                className={classNames(styles.row, styles.rowWorkingCopy)}
                data-testid='gitdiff-working-copy-row'
                onClick={onOpenWorkingCopy}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') onOpenWorkingCopy();
                }}
              >
                <div className={styles.subjectCell}>
                  <WorkingCopyGraphCell />
                  <Tag size='small' color={conflictCount > 0 ? 'red' : 'orange'} className='shrink-0'>
                    {t('gitDiff.commits.workingCopyTag')}
                  </Tag>
                  <span className={styles.subjectText}>
                    {conflictCount > 0
                      ? t('gitDiff.commits.workingCopyConflicts', {
                          conflicts: conflictCount,
                          changes: workingChangesCount,
                        })
                      : t('gitDiff.commits.workingCopyChanges', { count: workingChangesCount })}
                  </span>
                </div>
                <span className={styles.metaCell}>{t('gitDiff.commits.uncommitted')}</span>
                <span className={styles.metaCell}>—</span>
                <span className={styles.shaCell}>*</span>
              </div>
            )}

            {commits.length === 0 && !loading ? (
              <div className='py-32px'>
                <Empty description={t('gitDiff.commits.empty')} />
              </div>
            ) : commits.length > VIRTUALIZE_COMMITS_THRESHOLD ? (
              <Virtuoso
                ref={virtuosoRef}
                style={{ height: '100%' }}
                totalCount={commits.length}
                itemContent={(idx) => renderCommitRow(commits[idx], idx)}
                components={
                  hasMore
                    ? {
                        Footer: () => (
                          <div className='flex justify-center py-8px'>
                            <Button
                              size='mini'
                              loading={loadingMore}
                              onClick={() => void loadPage(true, nextSkip, snapshot)}
                            >
                              {t('gitDiff.commits.loadMore')}
                            </Button>
                          </div>
                        ),
                      }
                    : undefined
                }
              />
            ) : (
              <>
                {commits.map((commit, idx) => renderCommitRow(commit, idx))}
                {hasMore && (
                  <div className='flex justify-center py-8px'>
                    <Button size='mini' loading={loadingMore} onClick={() => void loadPage(true, nextSkip, snapshot)}>
                      {t('gitDiff.commits.loadMore')}
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      <CommitDetailPane
        scope={scope}
        commitHash={selectedHash}
        commit={selectedCommit}
        outsideLoadedList={Boolean(selectedHash && !loading && !selectedCommit)}
        onLocateInList={(hash) => {
          setPinnedHash(hash);
          setSelectedHash(hash);
          onClearRef();
          setFilter({ ...EMPTY_FILTER, text: hash });
        }}
        onJumpToCommit={(hash) => {
          setPinnedHash(hash);
          setSelectedHash(hash);
          lastScrolledHashRef.current = undefined;
        }}
        onInspectFile={onInspectFile}
      />
    </div>
  );
};
