/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Empty, Input, Message, Radio, Spin, Tooltip } from '@arco-design/web-react';
import type { RefInputType } from '@arco-design/web-react/es/Input/interface';
import { ArrowLeft, Down, FileDiff, GitCommit, History, LinkOut, Search, Up, User } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type {
  GitBlameLine,
  GitCommitDetails,
  GitCommitDiff,
  GitHistoryCommit,
  GitWorkbenchScope,
} from '@/common/types/sourceControl/workbenchTypes';
import type { GitFileDocument } from '@/common/types/sourceControl/workingTreeTypes';
import { usePreviewContext } from '@renderer/pages/conversation/Preview';
import { getFileTypeInfo } from '@renderer/utils/file/fileType';
import { DiffCanvas } from '../../components/DiffCanvas';
import { findTextMatches, renderHighlightedText, type TextMatchRange } from '../../shared/textSearch';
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
const VIRTUALIZE_BLAME_THRESHOLD = 400;

/**
 * File History (`git log --follow` + `-S` content pickaxe) and Virtualized Git Blame view.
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

  const [commits, setCommits] = useState<GitHistoryCommit[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextSkip, setNextSkip] = useState(0);
  const [loadingLog, setLoadingLog] = useState(false);
  const [logError, setLogError] = useState<string>();
  const [selectedCommit, setSelectedCommit] = useState<GitHistoryCommit | null>(null);
  const [commitDoc, setCommitDoc] = useState<GitFileDocument | null>(null);
  const [commitDiff, setCommitDiff] = useState<GitCommitDiff | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);

  const [blameLines, setBlameLines] = useState<GitBlameLine[]>([]);
  const [loadingBlame, setLoadingBlame] = useState(false);
  const [blameError, setBlameError] = useState<string>();
  const [blameCommitDetails, setBlameCommitDetails] = useState<Record<string, GitCommitDetails>>({});
  const inFlightDetailsRef = useRef<Set<string>>(new Set());

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedHistoryQuery, setDebouncedHistoryQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matchesOnlyInBlame, setMatchesOnlyInBlame] = useState(false);
  const [filterHistoryByContent, setFilterHistoryByContent] = useState(false);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [diffMatchCount, setDiffMatchCount] = useState(0);
  const searchInputRef = useRef<RefInputType | null>(null);
  const activeBlameMatchElRef = useRef<HTMLElement | null>(null);
  const blameVirtuosoRef = useRef<VirtuosoHandle | null>(null);

  const scopeKey = `${scope.projectId}:${scope.peId}:${scope.relativePath}`;

  useEffect(() => {
    setBlameCommitDetails({});
    inFlightDetailsRef.current.clear();
  }, [scopeKey]);

  useEffect(() => {
    if (!searchQuery) {
      setDebouncedHistoryQuery('');
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedHistoryQuery(searchQuery);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const blameSearch = useMemo(() => {
    const rangesByLine = new Map<number, { matches: TextMatchRange[]; offset: number }>();
    const rowIdxByGlobalMatch: number[] = [];
    let total = 0;
    if (!searchQuery) {
      return { visibleLines: blameLines, rangesByLine, rowIdxByGlobalMatch, total: 0 };
    }
    const matchedLines: GitBlameLine[] = [];
    for (let i = 0; i < blameLines.length; i++) {
      const line = blameLines[i];
      const matches = findTextMatches(line.content, searchQuery, caseSensitive);
      if (matches.length > 0) {
        rangesByLine.set(line.line, { matches, offset: total });
        const visibleRowIdx = matchesOnlyInBlame ? matchedLines.length : i;
        for (let m = 0; m < matches.length; m++) {
          rowIdxByGlobalMatch.push(visibleRowIdx);
        }
        total += matches.length;
        matchedLines.push(line);
      }
    }
    return {
      visibleLines: matchesOnlyInBlame ? matchedLines : blameLines,
      rangesByLine,
      rowIdxByGlobalMatch,
      total,
    };
  }, [blameLines, searchQuery, caseSensitive, matchesOnlyInBlame]);

  const totalMatches = mode === 'fileBlame' ? blameSearch.total : diffMatchCount;
  const clampedActiveIndex = totalMatches > 0 ? ((activeMatchIndex % totalMatches) + totalMatches) % totalMatches : -1;

  useEffect(() => {
    setActiveMatchIndex(0);
  }, [searchQuery, caseSensitive, mode, filePath, selectedCommit?.hash]);

  useEffect(() => {
    if (mode !== 'fileBlame' || !searchQuery || blameSearch.total === 0 || clampedActiveIndex < 0) return;
    if (blameSearch.visibleLines.length > VIRTUALIZE_BLAME_THRESHOLD && blameVirtuosoRef.current) {
      const targetRow = blameSearch.rowIdxByGlobalMatch[clampedActiveIndex];
      if (targetRow !== undefined) {
        blameVirtuosoRef.current.scrollToIndex({ index: targetRow, align: 'center', behavior: 'smooth' });
      }
      return;
    }
    activeBlameMatchElRef.current?.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  }, [mode, searchQuery, blameSearch, clampedActiveIndex]);

  const stepMatch = useCallback(
    (delta: number) => {
      if (totalMatches === 0) return;
      setActiveMatchIndex((prev) => (((prev + delta) % totalMatches) + totalMatches) % totalMatches);
    },
    [totalMatches]
  );

  const ensureBlameCommitDetails = useCallback(
    (hash: string) => {
      if (!hash || inFlightDetailsRef.current.has(hash) || blameCommitDetails[hash]) return;
      inFlightDetailsRef.current.add(hash);
      void gitWorkbench.details
        .invoke({ scope, hash })
        .then((details) => {
          setBlameCommitDetails((prev) => (prev[hash] ? prev : { ...prev, [hash]: details }));
        })
        .catch(() => {
          inFlightDetailsRef.current.delete(hash);
        });
    },
    [scopeKey, blameCommitDetails]
  );

  const renderBlameCommitTooltip = (line: GitBlameLine) => {
    const detail = blameCommitDetails[line.hash];
    const messageText = detail?.body?.trim() || line.summary?.trim();
    const authorText = detail?.commit?.authorName || line.author;
    const timeSec = detail?.commit?.authorDate ?? line.authorTime;
    const filesCount = detail?.files.length;
    return (
      <div className={styles.blameTooltipContent} data-testid='gitdiff-blame-tooltip'>
        <div className={styles.blameTooltipHeader}>
          <code className={styles.blameTooltipSha}>{line.hash.slice(0, 10)}</code>
          {authorText && <span className={styles.blameTooltipMeta}>{authorText}</span>}
          {timeSec ? (
            <span className={styles.blameTooltipMeta}>{new Date(timeSec * 1000).toLocaleString()}</span>
          ) : null}
        </div>
        {messageText && <div className={styles.blameTooltipMessage}>{messageText}</div>}
        <div className={styles.blameTooltipFooter}>
          {filesCount !== undefined && <span>{t('gitDiff.inspector.blameFilesChanged', { count: filesCount })}</span>}
          <span>{t('gitDiff.inspector.blameClickHint')}</span>
        </div>
      </div>
    );
  };

  const historyContentFilter =
    filterHistoryByContent && debouncedHistoryQuery.length > 0 ? debouncedHistoryQuery : undefined;

  const loadFileLog = useCallback(
    async (append: boolean, skip = 0) => {
      setLoadingLog(true);
      setLogError(undefined);
      try {
        const page = await gitWorkbench.fileHistory.invoke({
          scope,
          query: {
            path: filePath,
            skip,
            limit: PAGE_SIZE,
            ...(historyContentFilter ? { contentText: historyContentFilter, caseSensitive } : {}),
          },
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
    [scopeKey, filePath, historyContentFilter, caseSensitive]
  );

  useEffect(() => {
    if (mode !== 'fileLog') return;
    void loadFileLog(false, 0);
  }, [mode, loadFileLog]);

  useEffect(() => {
    if (mode !== 'fileLog' || !selectedCommit) {
      setCommitDoc(null);
      setCommitDiff(null);
      return;
    }
    let cancelled = false;
    setLoadingDiff(true);
    const loadDoc = gitWorkbench.workingTreeDocument?.invoke;
    if (loadDoc) {
      void loadDoc({
        scope,
        request: {
          file: filePath,
          source: 'commit',
          targetRef: selectedCommit.hash,
        },
      })
        .then((doc) => {
          if (!cancelled) {
            setCommitDoc(doc);
            setCommitDiff(null);
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingDiff(false);
        });
    } else {
      setCommitDoc(null);
      void gitWorkbench.diff
        .invoke({ scope, hash: selectedCommit.hash, file: filePath })
        .then((res) => {
          if (!cancelled) setCommitDiff(res);
        })
        .finally(() => {
          if (!cancelled) setLoadingDiff(false);
        });
    }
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
        Message.info(t('gitDiff.inspector.revisionUnavailable'));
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

  const renderBlameRow = (line: GitBlameLine, idx: number) => {
    const prevHash = idx > 0 ? blameSearch.visibleLines[idx - 1].hash : null;
    const isNewGroup = prevHash !== line.hash;
    const hit = blameSearch.rangesByLine.get(line.line);
    const hasActiveMatch =
      hit !== undefined && clampedActiveIndex >= hit.offset && clampedActiveIndex < hit.offset + hit.matches.length;

    return (
      <div
        key={line.line}
        className={classNames(
          styles.blameRow,
          isNewGroup && idx > 0 && styles.blameGroupStart,
          hasActiveMatch && styles.blameRowActiveMatch
        )}
      >
        <span className={styles.blameCell}>
          {isNewGroup ? (
            line.committed ? (
              <Tooltip position='right' content={renderBlameCommitTooltip(line)}>
                <Button
                  size='mini'
                  type='text'
                  className='!p-0 !h-auto font-mono text-11px'
                  data-testid={`gitdiff-blame-commit-${line.line}`}
                  onMouseEnter={() => ensureBlameCommitDetails(line.hash)}
                  onFocus={() => ensureBlameCommitDetails(line.hash)}
                  onClick={() => onLocateCommit(line.hash)}
                >
                  {line.hash.slice(0, 7)}
                </Button>
              </Tooltip>
            ) : (
              <span className='text-11px text-warning'>{t('gitDiff.inspector.uncommitted')}</span>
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
        <span className={styles.blameCode}>
          {hit
            ? renderHighlightedText(
                line.content,
                hit.matches,
                hit.offset,
                clampedActiveIndex,
                { match: styles.searchMatch, active: styles.searchMatchActive },
                (el) => {
                  if (el) activeBlameMatchElRef.current = el;
                }
              )
            : line.content}
        </span>
      </div>
    );
  };

  return (
    <div className={styles.root} data-testid='gitdiff-file-inspector'>
      <div className={styles.topBar}>
        <div className='flex items-center gap-8px min-w-0'>
          <Button size='mini' type='text' icon={<ArrowLeft size='14' />} onClick={onBack}>
            {t('common.back')}
          </Button>
          <span className={styles.filePath} title={filePath} data-testid='gitdiff-inspector-path'>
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
              {t('gitDiff.inspector.viewWorkingDiff')}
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
                {t('gitDiff.inspector.fileLog')}
              </span>
            </Radio>
            <Radio value='fileBlame'>
              <span className='inline-flex items-center gap-4px'>
                <User size='12' />
                {t('gitDiff.inspector.blame')}
              </span>
            </Radio>
          </Radio.Group>
        </div>
      </div>

      <div className={styles.searchBar} data-testid='gitdiff-inspector-search-bar'>
        <div className={styles.searchInputWrap}>
          <Input
            ref={searchInputRef}
            size='mini'
            allowClear
            prefix={<Search size='12' />}
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={
              mode === 'fileBlame'
                ? t('gitDiff.inspector.searchBlamePlaceholder')
                : t('gitDiff.inspector.searchLogPlaceholder')
            }
            data-testid='gitdiff-inspector-search-input'
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                stepMatch(event.shiftKey ? -1 : 1);
              } else if (event.key === 'Escape') {
                setSearchQuery('');
              }
            }}
          />
        </div>

        {searchQuery && (
          <span
            className={classNames(styles.matchCount, totalMatches === 0 && styles.matchCountEmpty)}
            data-testid='gitdiff-inspector-match-count'
          >
            {totalMatches > 0 ? `${clampedActiveIndex + 1} / ${totalMatches}` : t('gitDiff.inspector.noSearchMatches')}
          </span>
        )}

        <div className='flex items-center gap-2px shrink-0'>
          <Tooltip content={t('gitDiff.inspector.prevMatch')} mini>
            <Button
              size='mini'
              type='text'
              disabled={totalMatches === 0}
              icon={<Up size='12' />}
              aria-label={t('gitDiff.inspector.prevMatch')}
              data-testid='gitdiff-inspector-search-prev'
              onClick={() => stepMatch(-1)}
            />
          </Tooltip>
          <Tooltip content={t('gitDiff.inspector.nextMatch')} mini>
            <Button
              size='mini'
              type='text'
              disabled={totalMatches === 0}
              icon={<Down size='12' />}
              aria-label={t('gitDiff.inspector.nextMatch')}
              data-testid='gitdiff-inspector-search-next'
              onClick={() => stepMatch(1)}
            />
          </Tooltip>
          <Tooltip content={t('gitDiff.inspector.caseSensitive')} mini>
            <Button
              size='mini'
              type={caseSensitive ? 'primary' : 'text'}
              className='!px-6px font-mono text-11px'
              aria-label={t('gitDiff.inspector.caseSensitive')}
              data-testid='gitdiff-inspector-search-case'
              onClick={() => setCaseSensitive((prev) => !prev)}
            >
              Aa
            </Button>
          </Tooltip>
        </div>

        {mode === 'fileBlame' ? (
          <Tooltip content={t('gitDiff.inspector.matchesOnlyTip')} mini>
            <Button
              size='mini'
              type={matchesOnlyInBlame ? 'primary' : 'outline'}
              data-testid='gitdiff-inspector-blame-filter-matches'
              onClick={() => setMatchesOnlyInBlame((prev) => !prev)}
            >
              {t('gitDiff.inspector.matchesOnly')}
            </Button>
          </Tooltip>
        ) : (
          <Tooltip content={t('gitDiff.inspector.filterHistoryByContentTip')} mini>
            <Button
              size='mini'
              type={filterHistoryByContent ? 'primary' : 'outline'}
              data-testid='gitdiff-inspector-log-filter-history'
              onClick={() => {
                setFilterHistoryByContent((prev) => {
                  const next = !prev;
                  if (next) setDebouncedHistoryQuery(searchQuery);
                  return next;
                });
              }}
            >
              {t('gitDiff.inspector.filterHistoryByContent')}
            </Button>
          </Tooltip>
        )}
      </div>

      {mode === 'fileLog' ? (
        <div className={styles.logSplit} data-testid='gitdiff-file-log-view'>
          <div className={styles.commitList}>
            {logError && <Alert type='error' content={logError} />}
            {loadingLog && commits.length === 0 ? (
              <div className='flex-1 flex items-center justify-center'>
                <Spin />
              </div>
            ) : commits.length === 0 ? (
              <Empty
                description={
                  historyContentFilter ? t('gitDiff.inspector.noMatchingHistory') : t('gitDiff.inspector.noHistory')
                }
              />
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
                          <Tooltip content={t('gitDiff.inspector.locateInGraph')} mini>
                            <Button
                              size='mini'
                              type='text'
                              className='!px-4px'
                              icon={<GitCommit size='12' />}
                              aria-label={t('gitDiff.inspector.locateInGraph')}
                              onClick={(event) => {
                                event.stopPropagation();
                                onLocateCommit(commit.hash);
                              }}
                            />
                          </Tooltip>
                          <Tooltip content={t('gitDiff.inspector.openRevision')} mini>
                            <Button
                              size='mini'
                              type='text'
                              className='!px-4px'
                              icon={<LinkOut size='12' />}
                              aria-label={t('gitDiff.inspector.openRevision')}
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
                    {t('gitDiff.commits.loadMore')}
                  </Button>
                )}
              </>
            )}
          </div>

          <div className='flex-1 min-w-0 h-full'>
            <DiffCanvas
              filePath={filePath}
              document={commitDoc}
              patch={commitDiff?.patch}
              binary={commitDiff?.binary}
              truncated={commitDiff?.truncated}
              loading={loadingDiff}
              hunkMode='readonly'
              searchQuery={searchQuery}
              searchCaseSensitive={caseSensitive}
              activeMatchIndex={activeMatchIndex}
              onSearchMatchCountChange={setDiffMatchCount}
            />
          </div>
        </div>
      ) : (
        <div className={styles.blameTableWrap} data-testid='gitdiff-file-blame-view'>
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
              <Empty description={t('gitDiff.inspector.noBlame')} />
            </div>
          ) : blameSearch.visibleLines.length === 0 ? (
            <div className='h-full flex items-center justify-center'>
              <Empty description={t('gitDiff.inspector.noSearchMatches')} />
            </div>
          ) : blameSearch.visibleLines.length > VIRTUALIZE_BLAME_THRESHOLD ? (
            <Virtuoso
              ref={blameVirtuosoRef}
              style={{ height: '100%' }}
              totalCount={blameSearch.visibleLines.length}
              itemContent={(idx) => renderBlameRow(blameSearch.visibleLines[idx], idx)}
            />
          ) : (
            blameSearch.visibleLines.map((line, idx) => renderBlameRow(line, idx))
          )}
        </div>
      )}
    </div>
  );
};
