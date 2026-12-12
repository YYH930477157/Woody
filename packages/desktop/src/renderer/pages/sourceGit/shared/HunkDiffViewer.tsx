/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Empty, Radio, Spin, Tooltip } from '@arco-design/web-react';
import { Minus, Plus, Undo } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import {
  buildHunkPatch,
  buildSplitDiffRows,
  parseUnifiedDiff,
  type DiffHunk,
  type DiffLine,
  type SplitDiffRow,
} from '@/common/git/hunkPatch';
import { findTextMatches, renderHighlightedText, type TextMatchRange } from './textSearch';
import styles from './HunkDiffViewer.module.css';

export type HunkActionMode = 'stage' | 'unstage' | 'discard';

export type HunkDiffViewerProps = {
  filePath?: string;
  patch?: string;
  binary?: boolean;
  truncated?: boolean;
  loading?: boolean;
  error?: string;
  /** Enables per-hunk Stage / Unstage / Discard buttons when viewing working tree diffs. */
  hunkMode?: 'unstaged' | 'staged' | 'readonly';
  /** Disables hunk actions while a git mutation is in flight. */
  busy?: boolean;
  /** Optional extra controls rendered in the diff header (e.g., File Log / Blame jump buttons). */
  headerExtra?: React.ReactNode;
  /** Optional literal content search query to highlight inside diff lines. */
  searchQuery?: string;
  /** Whether `searchQuery` matches case-sensitively. */
  searchCaseSensitive?: boolean;
  /** Active match index (0-based) to emphasize and scroll into view. */
  activeMatchIndex?: number;
  /** Notifies parent of the total number of matches in the currently displayed diff. */
  onSearchMatchCountChange?: (count: number) => void;
  onApplyHunk?: (hunkPatch: string, mode: HunkActionMode) => Promise<void> | void;
};

const lineClass = (kind: DiffLine['kind'] | undefined): string | undefined => {
  if (kind === 'add') return styles.lineAdd;
  if (kind === 'delete') return styles.lineDelete;
  if (kind === 'meta') return styles.lineMeta;
  return undefined;
};

/**
 * SourceGit Unified & Side-by-Side Diff Viewer with optional per-hunk Stage, Unstage, and Discard actions.
 */
export const HunkDiffViewer: React.FC<HunkDiffViewerProps> = ({
  filePath,
  patch,
  binary,
  truncated,
  loading,
  error,
  hunkMode = 'readonly',
  busy = false,
  headerExtra,
  searchQuery = '',
  searchCaseSensitive = false,
  activeMatchIndex = 0,
  onSearchMatchCountChange,
  onApplyHunk,
}) => {
  const { t } = useTranslation();
  const [layout, setLayout] = useState<'unified' | 'split'>('unified');
  const activeMatchElRef = useRef<HTMLElement | null>(null);

  const parsed = useMemo(() => parseUnifiedDiff(patch ?? ''), [patch]);
  const effectivePath = filePath || parsed.newPath || parsed.oldPath || '';

  const splitRowsByHunk = useMemo(
    () => (layout === 'split' ? parsed.hunks.map((hunk) => buildSplitDiffRows(hunk)) : []),
    [layout, parsed.hunks]
  );

  const searchIndex = useMemo(() => {
    const query = searchQuery;
    const unified = new Map<string, { matches: TextMatchRange[]; offset: number }>();
    const split = new Map<string, { matches: TextMatchRange[]; offset: number }>();
    let total = 0;

    if (!query || binary || parsed.isBinary) {
      return { unified, split, total: 0 };
    }

    if (layout === 'unified') {
      parsed.hunks.forEach((hunk, hunkIdx) => {
        hunk.lines.forEach((line, lineIdx) => {
          const matches = findTextMatches(line.content, query, searchCaseSensitive);
          if (matches.length > 0) {
            unified.set(`${hunkIdx}:${lineIdx}`, { matches, offset: total });
            total += matches.length;
          }
        });
      });
    } else {
      splitRowsByHunk.forEach((rows: SplitDiffRow[], hunkIdx) => {
        rows.forEach((row, rowIdx) => {
          if (row.left) {
            const leftMatches = findTextMatches(row.left.content, query, searchCaseSensitive);
            if (leftMatches.length > 0) {
              split.set(`${hunkIdx}:${rowIdx}:L`, { matches: leftMatches, offset: total });
              total += leftMatches.length;
            }
          }
          if (row.right) {
            const rightMatches = findTextMatches(row.right.content, query, searchCaseSensitive);
            if (rightMatches.length > 0) {
              split.set(`${hunkIdx}:${rowIdx}:R`, { matches: rightMatches, offset: total });
              total += rightMatches.length;
            }
          }
        });
      });
    }

    return { unified, split, total };
  }, [layout, parsed.hunks, parsed.isBinary, binary, splitRowsByHunk, searchQuery, searchCaseSensitive]);

  useEffect(() => {
    onSearchMatchCountChange?.(searchIndex.total);
  }, [searchIndex.total, onSearchMatchCountChange]);

  useEffect(() => {
    if (!searchQuery || searchIndex.total === 0) return;
    activeMatchElRef.current?.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  }, [searchQuery, searchIndex.total, activeMatchIndex, layout, patch]);

  const setActiveMatchEl = (el: HTMLElement | null) => {
    if (el) activeMatchElRef.current = el;
  };
  const highlightClasses = { match: styles.searchMatch, active: styles.searchMatchActive };
  const clampedActiveIndex =
    searchIndex.total > 0 ? ((activeMatchIndex % searchIndex.total) + searchIndex.total) % searchIndex.total : -1;

  const triggerHunk = (hunk: DiffHunk, mode: HunkActionMode) => {
    if (!onApplyHunk || !effectivePath) return;
    const hunkPatch = buildHunkPatch(effectivePath, hunk, {
      oldPath: parsed.oldPath,
      isNew: parsed.isNew,
      isDeleted: parsed.isDeleted,
    });
    void onApplyHunk(hunkPatch, mode);
  };

  const canActOnHunk = hunkMode !== 'readonly' && Boolean(onApplyHunk) && !parsed.isNew && !parsed.isDeleted;

  return (
    <div className={styles.container} data-testid='sourcegit-hunk-diff-viewer'>
      <div className={styles.header}>
        <span className={styles.filePath} title={effectivePath}>
          {effectivePath || t('sourceGit.diff.selectFile')}
        </span>
        <div className='flex items-center gap-8px shrink-0'>
          {headerExtra}
          <Radio.Group
            type='button'
            size='mini'
            value={layout}
            onChange={(value) => setLayout(value as 'unified' | 'split')}
          >
            <Radio value='unified'>{t('sourceGit.diff.unified')}</Radio>
            <Radio value='split'>{t('sourceGit.diff.split')}</Radio>
          </Radio.Group>
        </div>
      </div>

      {truncated && (
        <Alert type='warning' banner content={t('sourceGit.diff.truncated')} className='shrink-0 text-12px' />
      )}

      {error ? (
        <div className='p-12px'>
          <Alert type='error' content={error} />
        </div>
      ) : loading ? (
        <div className={styles.stateBox}>
          <Spin />
        </div>
      ) : !effectivePath ? (
        <div className={styles.stateBox}>
          <Empty description={t('sourceGit.diff.selectFile')} />
        </div>
      ) : binary || parsed.isBinary ? (
        <div className={styles.stateBox}>
          <Empty description={t('sourceGit.diff.binary')} />
        </div>
      ) : parsed.hunks.length === 0 ? (
        <div className={styles.stateBox}>
          <Empty description={t('sourceGit.diff.empty')} />
        </div>
      ) : (
        <div className={styles.body}>
          {parsed.hunks.map((hunk, hunkIdx) => (
            <section key={`${hunk.index}-${hunk.header}`} className={styles.hunk} data-testid='sourcegit-diff-hunk'>
              <div className={styles.hunkHeader}>
                <span className={styles.hunkRange} title={hunk.header}>
                  {hunk.header}
                </span>
                {canActOnHunk && (
                  <div className={styles.hunkActions}>
                    {hunkMode === 'unstaged' ? (
                      <>
                        <Tooltip content={t('sourceGit.diff.stageHunk')} mini>
                          <Button
                            size='mini'
                            type='outline'
                            status='success'
                            disabled={busy}
                            icon={<Plus size='12' />}
                            data-testid='sourcegit-stage-hunk'
                            onClick={() => triggerHunk(hunk, 'stage')}
                          >
                            {t('sourceGit.diff.stageHunk')}
                          </Button>
                        </Tooltip>
                        <Tooltip content={t('sourceGit.diff.discardHunk')} mini>
                          <Button
                            size='mini'
                            type='text'
                            status='danger'
                            disabled={busy}
                            icon={<Undo size='12' />}
                            data-testid='sourcegit-discard-hunk'
                            onClick={() => triggerHunk(hunk, 'discard')}
                          >
                            {t('sourceGit.diff.discardHunk')}
                          </Button>
                        </Tooltip>
                      </>
                    ) : (
                      <Tooltip content={t('sourceGit.diff.unstageHunk')} mini>
                        <Button
                          size='mini'
                          type='outline'
                          status='warning'
                          disabled={busy}
                          icon={<Minus size='12' />}
                          data-testid='sourcegit-unstage-hunk'
                          onClick={() => triggerHunk(hunk, 'unstage')}
                        >
                          {t('sourceGit.diff.unstageHunk')}
                        </Button>
                      </Tooltip>
                    )}
                  </div>
                )}
              </div>

              {layout === 'unified' ? (
                <div>
                  {hunk.lines.map((line, idx) => {
                    const hit = searchIndex.unified.get(`${hunkIdx}:${idx}`);
                    return (
                      <div key={idx} className={classNames(styles.unifiedRow, lineClass(line.kind))}>
                        <span className={styles.lineNum}>{line.oldLine ?? ''}</span>
                        <span className={styles.lineNum}>{line.newLine ?? ''}</span>
                        <span className={styles.prefix}>
                          {line.kind === 'add' ? '+' : line.kind === 'delete' ? '-' : line.kind === 'meta' ? '\\' : ' '}
                        </span>
                        <span className={styles.code}>
                          {hit
                            ? renderHighlightedText(
                                line.content,
                                hit.matches,
                                hit.offset,
                                clampedActiveIndex,
                                highlightClasses,
                                setActiveMatchEl
                              )
                            : line.content}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div>
                  {(splitRowsByHunk[hunkIdx] ?? []).map((row, idx) => {
                    const leftHit = searchIndex.split.get(`${hunkIdx}:${idx}:L`);
                    const rightHit = searchIndex.split.get(`${hunkIdx}:${idx}:R`);
                    return (
                      <div key={idx} className={styles.splitRow}>
                        <span
                          className={classNames(
                            styles.lineNum,
                            lineClass(row.left?.kind),
                            !row.left && styles.emptySlot
                          )}
                        >
                          {row.left?.oldLine ?? ''}
                        </span>
                        <span
                          className={classNames(
                            styles.code,
                            styles.splitLeftCell,
                            lineClass(row.left?.kind),
                            !row.left && styles.emptySlot
                          )}
                        >
                          {row.left
                            ? leftHit
                              ? renderHighlightedText(
                                  row.left.content,
                                  leftHit.matches,
                                  leftHit.offset,
                                  clampedActiveIndex,
                                  highlightClasses,
                                  setActiveMatchEl
                                )
                              : row.left.content
                            : ''}
                        </span>
                        <span
                          className={classNames(
                            styles.lineNum,
                            lineClass(row.right?.kind),
                            !row.right && styles.emptySlot
                          )}
                        >
                          {row.right?.newLine ?? ''}
                        </span>
                        <span
                          className={classNames(
                            styles.code,
                            lineClass(row.right?.kind),
                            !row.right && styles.emptySlot
                          )}
                        >
                          {row.right
                            ? rightHit
                              ? renderHighlightedText(
                                  row.right.content,
                                  rightHit.matches,
                                  rightHit.offset,
                                  clampedActiveIndex,
                                  highlightClasses,
                                  setActiveMatchEl
                                )
                              : row.right.content
                            : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
