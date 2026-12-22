/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Empty, Input, Radio, Spin, Tag, Tooltip } from '@arco-design/web-react';
import {
  ArrowDown,
  ArrowUp,
  Close,
  Down,
  Edit,
  ExpandDownOne,
  FoldUpOne,
  Minus,
  Plus,
  Save,
  Search,
  Undo,
  Up,
} from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import type { GitFileDocument } from '@/common/types/sourceControl/workingTreeTypes';
import { useWorkingDraft } from './useWorkingDraft';
import { parseUnifiedDiff } from '@/common/git/hunkPatch';
import { findTextMatches, renderHighlightedText, type TextMatchRange } from '../../shared/textSearch';
import {
  buildChunkRollbackContent,
  buildOverviewMarkers,
  buildPatchFromChunk,
  buildVisibleDiffRows,
  computeFullFileDiff,
  type ComputedDiffDocument,
  type DiffSideCell,
  type IntralineSpan,
  type VirtualDiffRow,
} from './diffModel';
import {
  detectSyntaxLanguage,
  tokenizeSyntaxLine,
  type SupportedSyntaxLang,
  type SyntaxTokenKind,
} from './syntaxHighlight';
import { useDiffPreference } from '../../store/useDiffPreference';
import styles from './DiffCanvas.module.css';

export type HunkActionMode = 'stage' | 'unstage' | 'discard';

export type DiffCanvasProps = {
  filePath?: string;
  /** Full-context left/right file document (enables expand/collapse, word diff, in-place editing, partial line commit). */
  document?: GitFileDocument | null;
  /** Pre-computed diff document when parent manages partial-line commit state. */
  computedDiff?: ComputedDiffDocument | null;
  /** Fallback unified diff patch string (used for stashes or legacy callers). */
  patch?: string;
  binary?: boolean;
  truncated?: boolean;
  loading?: boolean;
  error?: string;
  defaultLayout?: 'split' | 'unified';
  /** Enables per-hunk Stage / Unstage / Discard buttons when operating in Staging Area mode. */
  hunkMode?: 'unstaged' | 'staged' | 'readonly';
  /** Enables per-hunk and per-line commit checkboxes when operating in Direct Selected Changes mode. */
  partialCommitEnabled?: boolean;
  /** Set of excluded diff line keys (`del:<idx>`, `add:<idx>`) for partial commit. */
  excludedLineKeys?: ReadonlySet<string>;
  onToggleLineKeys?: (lineKeys: string[], include: boolean) => void;
  /** Roll back a single chunk directly when full-file document is loaded. */
  onRollbackChunkContent?: (nextWorkingContent: string) => Promise<void> | void;
  /** Save in-place working-tree edits (autosave after 1s idle or Ctrl+S). */
  onSaveWorkingContent?: (nextContent: string) => Promise<void>;
  /** Step to previous/next changed file when F7 / Shift+F7 crosses the end/start of chunks. */
  onStepAdjacentFile?: (direction: -1 | 1) => void;
  startAtEnd?: boolean;
  shortcutsDisabled?: boolean;
  showAllWhitespace?: boolean;
  onTrackSave?: (flush: () => Promise<boolean>, dirty: boolean) => void;
  busy?: boolean;
  headerExtra?: React.ReactNode;
  /** Controlled search query (used by FileInspectorView); when omitted, internal Ctrl+F bar is available. */
  searchQuery?: string;
  searchCaseSensitive?: boolean;
  activeMatchIndex?: number;
  onSearchMatchCountChange?: (count: number) => void;
  onApplyHunk?: (hunkPatch: string, mode: HunkActionMode) => Promise<void> | void;
};

const VIRTUALIZE_THRESHOLD = 400;
const EMPTY_SET: ReadonlySet<string> = new Set();

function syntaxClass(kind: SyntaxTokenKind): string | undefined {
  if (kind === 'keyword') return styles.tokKeyword;
  if (kind === 'string') return styles.tokString;
  if (kind === 'comment') return styles.tokComment;
  if (kind === 'number') return styles.tokNumber;
  if (kind === 'type') return styles.tokType;
  if (kind === 'function') return styles.tokFunction;
  if (kind === 'operator') return styles.tokOperator;
  return undefined;
}

function renderCodeWithSyntaxAndWordSpans(
  text: string,
  lang: SupportedSyntaxLang,
  wordSpans: readonly IntralineSpan[] | undefined,
  wordClass: string
): React.ReactNode {
  if (!text) return '';
  const tokens = tokenizeSyntaxLine(text, lang);
  if (!wordSpans || wordSpans.length === 0) {
    return tokens.map((tok, idx) => {
      const cls = syntaxClass(tok.kind);
      return cls ? (
        <span key={idx} className={cls}>
          {tok.text}
        </span>
      ) : (
        <React.Fragment key={idx}>{tok.text}</React.Fragment>
      );
    });
  }

  // Intersect syntax tokens with intraline word-diff character spans.
  const nodes: React.ReactNode[] = [];
  let pos = 0;
  let keyCounter = 0;

  for (const tok of tokens) {
    const tokStart = pos;
    const tokEnd = pos + tok.text.length;
    const tokCls = syntaxClass(tok.kind);
    let cursor = tokStart;

    for (const span of wordSpans) {
      if (span.end <= cursor) continue;
      if (span.start >= tokEnd) break;
      if (span.start > cursor) {
        const plainSlice = text.slice(cursor, Math.min(span.start, tokEnd));
        nodes.push(
          tokCls ? (
            <span key={keyCounter++} className={tokCls}>
              {plainSlice}
            </span>
          ) : (
            <React.Fragment key={keyCounter++}>{plainSlice}</React.Fragment>
          )
        );
      }
      const hiStart = Math.max(cursor, span.start);
      const hiEnd = Math.min(tokEnd, span.end);
      if (hiEnd > hiStart) {
        nodes.push(
          <span key={keyCounter++} className={classNames(tokCls, wordClass)} data-testid='gitdiff-word-span'>
            {text.slice(hiStart, hiEnd)}
          </span>
        );
      }
      cursor = hiEnd;
    }

    if (cursor < tokEnd) {
      const restSlice = text.slice(cursor, tokEnd);
      nodes.push(
        tokCls ? (
          <span key={keyCounter++} className={tokCls}>
            {restSlice}
          </span>
        ) : (
          <React.Fragment key={keyCounter++}>{restSlice}</React.Fragment>
        )
      );
    }

    pos = tokEnd;
  }

  return nodes;
}

/**
 * DiffCode-style IDE Diff Canvas:
 * - Side-by-Side (with draggable splitter & double-click reset) and Unified views (`Alt+V`)
 * - Syntax highlighting + intraline word-diff highlights
 * - Collapse / Expand unchanged lines with clickable folded dividers ("⋯ N unchanged lines")
 * - Granular per-hunk & per-line commit checkboxes + 1-click hunk rollback
 * - In-place working-tree code editing with 1s idle autosave & `Ctrl+S` conflict-safe save
 * - `F7` / `Shift+F7` change navigation across chunks and files + clickable Overview Ruler
 */
export const DiffCanvas: React.FC<DiffCanvasProps> = ({
  filePath,
  document: fileDoc,
  computedDiff: externalComputedDiff,
  patch,
  binary,
  truncated,
  loading,
  error,
  defaultLayout = 'split',
  hunkMode = 'readonly',
  partialCommitEnabled: allowPartialCommit = false,
  excludedLineKeys = EMPTY_SET,
  onToggleLineKeys,
  onRollbackChunkContent,
  onSaveWorkingContent,
  onStepAdjacentFile,
  startAtEnd,
  shortcutsDisabled,
  showAllWhitespace,
  onTrackSave,
  busy = false,
  headerExtra,
  searchQuery: controlledSearchQuery,
  searchCaseSensitive: controlledCaseSensitive,
  activeMatchIndex: controlledActiveMatchIdx,
  onSearchMatchCountChange,
  onApplyHunk,
}) => {
  const { t } = useTranslation();
  const [layout, setLayout] = useDiffPreference<'split' | 'unified'>(
    'layout',
    defaultLayout,
    (v) => v === 'split' || v === 'unified'
  );
  const [collapseUnchanged, setCollapseUnchanged] = useDiffPreference<boolean>('fold', true);
  const [hideWhitespace, setIgnoreWhitespace] = useDiffPreference<boolean>('whitespace', false);
  const ignoreWhitespace = !showAllWhitespace && hideWhitespace;
  const [expandedGaps, setExpandedGaps] = useState<Set<number>>(() => new Set());
  const [splitRatio, setSplitRatio] = useDiffPreference<number>('splitRatio', 0.5, (v) => v >= 0.2 && v <= 0.8);
  const [draggingSplit, setDraggingSplit] = useState(false);
  const [activeChunkIdx, setActiveChunkIdx] = useState(0);

  // Internal search state (when parent does not control searchQuery)
  const isSearchControlled = controlledSearchQuery !== undefined;
  const [internalSearchOpen, setInternalSearchOpen] = useState(false);
  const [internalQuery, setInternalQuery] = useState('');
  const [internalCase, setInternalCase] = useState(false);
  const [internalMatchIdx, setInternalMatchIdx] = useState(0);

  // In-place editor state
  const [editing, setEditing] = useState(false);
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const virtuosoRef = useRef<VirtuosoHandle | null>(null);
  const rowDomRefs = useRef<Record<number, HTMLElement | null>>({});
  const activeMatchElRef = useRef<HTMLElement | null>(null);

  const parsedPatch = useMemo(() => (fileDoc ? null : parseUnifiedDiff(patch ?? '')), [fileDoc, patch]);
  const effectivePath = fileDoc?.file || filePath || parsedPatch?.newPath || parsedPatch?.oldPath || '';
  const { draftText, changeDraft, editDirty, savingEdit, flush } = useWorkingDraft(
    effectivePath,
    fileDoc?.newContent ?? '',
    onSaveWorkingContent,
    onTrackSave
  );
  const syntaxLang = useMemo(() => detectSyntaxLanguage(effectivePath), [effectivePath]);

  useEffect(() => {
    setExpandedGaps(new Set());
    setActiveChunkIdx(0);
    setEditing(false);
  }, [effectivePath]);

  const internalComputedDiff = useMemo(() => {
    if (!fileDoc || fileDoc.binary || fileDoc.isImage) return null;
    if (externalComputedDiff && !ignoreWhitespace) return externalComputedDiff;
    return computeFullFileDiff(fileDoc.oldContent, fileDoc.newContent, { ignoreWhitespace });
  }, [fileDoc, externalComputedDiff, ignoreWhitespace]);

  const isBinary = Boolean(binary || fileDoc?.binary || parsedPatch?.isBinary);
  const isImage = Boolean(fileDoc?.isImage);
  const isTruncated = Boolean(truncated || fileDoc?.truncated);
  const partialCommitEnabled = allowPartialCommit && !isTruncated;
  const canEditable = !isTruncated && Boolean(fileDoc?.editable && onSaveWorkingContent && !isBinary);
  const canActOnHunk =
    !isTruncated &&
    hunkMode !== 'readonly' &&
    Boolean(onApplyHunk) &&
    !(parsedPatch && (parsedPatch.isNew || parsedPatch.isDeleted)) &&
    !(fileDoc && (!fileDoc.oldExists || !fileDoc.newExists) && !onRollbackChunkContent);
  const canRollbackChunks =
    !isTruncated &&
    ((hunkMode === 'unstaged' && (Boolean(onRollbackChunkContent) || Boolean(onApplyHunk))) ||
      (partialCommitEnabled && Boolean(onRollbackChunkContent)));

  const showChunkHeaders = Boolean(partialCommitEnabled || canActOnHunk || canRollbackChunks || !internalComputedDiff);

  const effectiveQuery = isSearchControlled ? controlledSearchQuery : internalSearchOpen ? internalQuery : '';
  const fold = collapseUnchanged && !effectiveQuery;
  const { rows, chunkRowIndices } = useMemo(
    () =>
      buildVisibleDiffRows({
        doc: internalComputedDiff,
        patch,
        layout,
        collapseUnchanged: fold,
        contextLines: 3,
        expandedGaps,
        showChunkHeaders,
        canRollbackChunks,
      }),
    [internalComputedDiff, patch, layout, fold, expandedGaps, showChunkHeaders, canRollbackChunks]
  );

  const overviewMarkers = useMemo(() => buildOverviewMarkers(internalComputedDiff), [internalComputedDiff]);
  const totalChunks = chunkRowIndices.length;

  const effectiveCase = isSearchControlled ? Boolean(controlledCaseSensitive) : internalCase;
  const effectiveMatchIdx = isSearchControlled ? (controlledActiveMatchIdx ?? 0) : internalMatchIdx;

  const searchIndex = useMemo(() => {
    const byRow = new Map<string, { matches: TextMatchRange[]; offset: number }>();
    let total = 0;
    if (!effectiveQuery || isBinary) {
      return { byRow, total: 0 };
    }

    rows.forEach((row, rIdx) => {
      if (row.kind === 'unifiedLine') {
        const matches = findTextMatches(row.cell.content, effectiveQuery, effectiveCase);
        if (matches.length > 0) {
          byRow.set(`${rIdx}:U`, { matches, offset: total });
          total += matches.length;
        }
      } else if (row.kind === 'splitLine') {
        if (row.left) {
          const leftMatches = findTextMatches(row.left.content, effectiveQuery, effectiveCase);
          if (leftMatches.length > 0) {
            byRow.set(`${rIdx}:L`, { matches: leftMatches, offset: total });
            total += leftMatches.length;
          }
        }
        if (row.right) {
          const rightMatches = findTextMatches(row.right.content, effectiveQuery, effectiveCase);
          if (rightMatches.length > 0) {
            byRow.set(`${rIdx}:R`, { matches: rightMatches, offset: total });
            total += rightMatches.length;
          }
        }
      }
    });

    return { byRow, total };
  }, [rows, effectiveQuery, effectiveCase, isBinary]);

  useEffect(() => {
    onSearchMatchCountChange?.(searchIndex.total);
  }, [searchIndex.total, onSearchMatchCountChange]);

  const clampedMatchIdx =
    searchIndex.total > 0 ? ((effectiveMatchIdx % searchIndex.total) + searchIndex.total) % searchIndex.total : -1;

  useEffect(() => {
    if (!effectiveQuery || searchIndex.total === 0) return;
    if (rows.length > VIRTUALIZE_THRESHOLD && virtuosoRef.current) {
      for (const [key, hit] of searchIndex.byRow) {
        if (clampedMatchIdx >= hit.offset && clampedMatchIdx < hit.offset + hit.matches.length) {
          virtuosoRef.current.scrollToIndex({ index: Number(key.split(':')[0]), align: 'center' });
          break;
        }
      }
      return;
    }
    activeMatchElRef.current?.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  }, [effectiveQuery, searchIndex, clampedMatchIdx, layout, rows.length]);

  const scrollToChunk = useCallback(
    (chunkIdx: number) => {
      if (chunkIdx < 0 || chunkIdx >= chunkRowIndices.length) return;
      setActiveChunkIdx(chunkIdx);
      const rowIdx = chunkRowIndices[chunkIdx];
      if (rows.length > VIRTUALIZE_THRESHOLD && virtuosoRef.current) {
        virtuosoRef.current.scrollToIndex({ index: rowIdx, align: 'center', behavior: 'smooth' });
      } else {
        rowDomRefs.current[rowIdx]?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      }
    },
    [chunkRowIndices, rows.length]
  );

  const initialJump = useRef(startAtEnd);
  useEffect(() => {
    if (!initialJump.current || loading || !totalChunks) return;
    initialJump.current = false;
    scrollToChunk(totalChunks - 1);
  }, [loading, totalChunks, scrollToChunk]);

  const stepChange = useCallback(
    (direction: -1 | 1) => {
      if (totalChunks === 0) {
        onStepAdjacentFile?.(direction);
        return;
      }
      const next = activeChunkIdx + direction;
      if (next < 0 || next >= totalChunks) {
        if (onStepAdjacentFile) {
          onStepAdjacentFile(direction);
        } else {
          scrollToChunk(((next % totalChunks) + totalChunks) % totalChunks);
        }
        return;
      }
      scrollToChunk(next);
    },
    [totalChunks, activeChunkIdx, onStepAdjacentFile, scrollToChunk]
  );

  // Keyboard shortcuts: F7 / Shift+F7 (next/prev change), Alt+V (split/unified), Ctrl+F (find), Ctrl+S (save edit)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || shortcutsDisabled) return;
      if (editing && event.key.toLowerCase() !== 's') return;
      if (event.key === 'F7') {
        event.preventDefault();
        stepChange(event.shiftKey ? -1 : 1);
      } else if (event.altKey && event.key.toLowerCase() === 'v') {
        event.preventDefault();
        setLayout((prev) => (prev === 'split' ? 'unified' : 'split'));
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !isSearchControlled) {
        event.preventDefault();
        setInternalSearchOpen(true);
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && editing && editDirty) {
        event.preventDefault();
        void flush();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepChange, isSearchControlled, editing, editDirty, flush, shortcutsDisabled]);

  // Draggable split ratio handler
  useEffect(() => {
    if (!draggingSplit) return;
    const onMouseMove = (event: MouseEvent) => {
      const el = scrollContainerRef.current ?? canvasWrapRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = (event.clientX - rect.left) / rect.width;
      setSplitRatio(Math.min(0.8, Math.max(0.2, ratio)));
    };
    const onMouseUp = () => setDraggingSplit(false);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [draggingSplit]);

  const handleTriggerHunkPatch = (chunkIndex: number, mode: HunkActionMode) => {
    if (!effectivePath) return;
    if (mode === 'discard' && internalComputedDiff && onRollbackChunkContent) {
      const nextContent = buildChunkRollbackContent(internalComputedDiff, chunkIndex);
      void onRollbackChunkContent(nextContent);
      return;
    }
    if (!onApplyHunk) return;
    const singlePatch = buildPatchFromChunk(effectivePath, internalComputedDiff, patch, chunkIndex);
    if (singlePatch) {
      void onApplyHunk(singlePatch, mode);
    }
  };

  const highlightClasses = { match: styles.searchMatch, active: styles.searchMatchActive };
  const setActiveMatchEl = (el: HTMLElement | null) => {
    if (el) activeMatchElRef.current = el;
  };

  const renderCellCode = (
    cell: DiffSideCell,
    hit: { matches: TextMatchRange[]; offset: number } | undefined,
    side: 'left' | 'right' | 'unified'
  ) => {
    if (hit && hit.matches.length > 0) {
      return renderHighlightedText(
        cell.content,
        hit.matches,
        hit.offset,
        clampedMatchIdx,
        highlightClasses,
        setActiveMatchEl
      );
    }
    const wordClass =
      cell.kind === 'modify'
        ? styles.wordModify
        : side === 'left' || cell.kind === 'delete'
          ? styles.wordDelete
          : styles.wordAdd;
    return renderCodeWithSyntaxAndWordSpans(cell.content, syntaxLang, cell.wordSpans, wordClass);
  };

  const renderVirtualRow = (rIdx: number, row: VirtualDiffRow) => {
    if (row.kind === 'folded') {
      return (
        <div
          key={row.id}
          role='button'
          tabIndex={0}
          className={styles.foldedRow}
          data-testid='gitdiff-folded-row'
          onClick={() =>
            setExpandedGaps((prev) => {
              const next = new Set(prev);
              next.add(row.gapIndex);
              return next;
            })
          }
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setExpandedGaps((prev) => new Set(prev).add(row.gapIndex));
            }
          }}
        >
          <ExpandDownOne size='12' />
          <span>{t('gitDiff.diff.foldedLines', { count: row.hiddenCount })}</span>
        </div>
      );
    }

    if (row.kind === 'chunkHeader') {
      const includedCount = row.lineKeys.filter((k) => !excludedLineKeys.has(k)).length;
      const allChunkChecked = row.lineKeys.length > 0 && includedCount === row.lineKeys.length;
      const someChunkChecked = includedCount > 0 && !allChunkChecked;

      return (
        <div
          key={row.id}
          ref={(el) => {
            rowDomRefs.current[rIdx] = el;
          }}
          className={classNames(styles.chunkHeader, row.chunkIndex === activeChunkIdx && styles.chunkActive)}
          data-testid='gitdiff-diff-hunk'
        >
          <div className='flex items-center gap-8px min-w-0'>
            {partialCommitEnabled && row.lineKeys.length > 0 && onToggleLineKeys && (
              <Checkbox
                checked={allChunkChecked}
                indeterminate={someChunkChecked}
                disabled={busy}
                aria-label={t('gitDiff.diff.includeHunk')}
                data-testid={`gitdiff-hunk-checkbox-${row.chunkIndex}`}
                onChange={(checked) => onToggleLineKeys(row.lineKeys, checked)}
              />
            )}
            <span className='truncate font-mono' title={row.header}>
              {row.header}
            </span>
          </div>

          <div className='flex items-center gap-6px shrink-0'>
            {hunkMode === 'unstaged' && canActOnHunk && (
              <Tooltip content={t('gitDiff.diff.stageHunk')} mini>
                <Button
                  size='mini'
                  type='outline'
                  status='success'
                  disabled={busy}
                  icon={<Plus size='12' />}
                  data-testid='gitdiff-stage-hunk'
                  onClick={() => handleTriggerHunkPatch(row.chunkIndex, 'stage')}
                >
                  {t('gitDiff.diff.stageHunk')}
                </Button>
              </Tooltip>
            )}
            {hunkMode === 'staged' && canActOnHunk && (
              <Tooltip content={t('gitDiff.diff.unstageHunk')} mini>
                <Button
                  size='mini'
                  type='outline'
                  status='warning'
                  disabled={busy}
                  icon={<Minus size='12' />}
                  data-testid='gitdiff-unstage-hunk'
                  onClick={() => handleTriggerHunkPatch(row.chunkIndex, 'unstage')}
                >
                  {t('gitDiff.diff.unstageHunk')}
                </Button>
              </Tooltip>
            )}
            {(row.canRollback || (hunkMode === 'unstaged' && canActOnHunk)) && (
              <Tooltip content={t('gitDiff.diff.discardHunk')} mini>
                <Button
                  size='mini'
                  type='text'
                  status='danger'
                  disabled={busy}
                  icon={<Undo size='12' />}
                  data-testid='gitdiff-discard-hunk'
                  onClick={() => handleTriggerHunkPatch(row.chunkIndex, 'discard')}
                >
                  {t('gitDiff.diff.discardHunk')}
                </Button>
              </Tooltip>
            )}
          </div>
        </div>
      );
    }

    if (row.kind === 'unifiedLine') {
      const hit = searchIndex.byRow.get(`${rIdx}:U`);
      const lineKey = row.cell.lineKey;
      const isExcluded = Boolean(lineKey && excludedLineKeys.has(lineKey));
      const rowBg =
        row.cell.kind === 'add' ? styles.cellAdd : row.cell.kind === 'delete' ? styles.cellDelete : undefined;

      return (
        <div
          key={row.id}
          ref={(el) => {
            if (row.chunkIndex !== null && rowDomRefs.current[rIdx] === undefined) {
              rowDomRefs.current[rIdx] = el;
            }
          }}
          className={classNames(styles.unifiedRow, rowBg, isExcluded && styles.cellExcluded)}
        >
          {partialCommitEnabled && (
            <span className={styles.gutterCheck}>
              {lineKey && onToggleLineKeys ? (
                <Checkbox
                  checked={!isExcluded}
                  disabled={busy}
                  aria-label={t('gitDiff.diff.includeLine')}
                  data-testid={`gitdiff-line-checkbox-${lineKey}`}
                  onChange={(checked) => onToggleLineKeys([lineKey], checked)}
                />
              ) : null}
            </span>
          )}
          <span className={styles.lineNum}>{row.oldLineNumber ?? ''}</span>
          <span className={styles.lineNum}>{row.newLineNumber ?? ''}</span>
          <span className={styles.prefix}>{row.prefix}</span>
          <span className={styles.codeCell}>{renderCellCode(row.cell, hit, 'unified')}</span>
        </div>
      );
    }

    // Side-by-side split row
    const leftHit = searchIndex.byRow.get(`${rIdx}:L`);
    const rightHit = searchIndex.byRow.get(`${rIdx}:R`);
    const rowKeys = row.rowLineKeys;
    const hasLineKeys = partialCommitEnabled && rowKeys.length > 0 && Boolean(onToggleLineKeys);
    const includedInRow = rowKeys.filter((k) => !excludedLineKeys.has(k)).length;
    const rowChecked = rowKeys.length > 0 && includedInRow === rowKeys.length;
    const rowIndeterminate = includedInRow > 0 && !rowChecked;
    const rowExcluded = rowKeys.length > 0 && includedInRow === 0;

    const leftBg = !row.left
      ? styles.emptySlot
      : row.left.kind === 'modify'
        ? styles.cellModifyLeft
        : row.left.kind === 'delete'
          ? styles.cellDelete
          : undefined;
    const rightBg = !row.right
      ? styles.emptySlot
      : row.right.kind === 'modify'
        ? styles.cellModifyRight
        : row.right.kind === 'add'
          ? styles.cellAdd
          : undefined;

    return (
      <div
        key={row.id}
        ref={(el) => {
          if (row.chunkIndex !== null && rowDomRefs.current[rIdx] === undefined) {
            rowDomRefs.current[rIdx] = el;
          }
        }}
        className={classNames(styles.splitRow, rowExcluded && styles.cellExcluded)}
      >
        <div className={classNames(styles.splitPaneLeft, leftBg)} style={{ width: `${splitRatio * 100}%` }}>
          <span className={styles.lineNum}>{row.left?.lineNumber || ''}</span>
          <span className={styles.codeCell}>{row.left ? renderCellCode(row.left, leftHit, 'left') : ''}</span>
        </div>
        <div className={classNames(styles.splitPaneRight, rightBg)}>
          {partialCommitEnabled && (
            <span className={styles.gutterCheck}>
              {hasLineKeys ? (
                <Checkbox
                  checked={rowChecked}
                  indeterminate={rowIndeterminate}
                  disabled={busy}
                  aria-label={t('gitDiff.diff.includeLine')}
                  data-testid={`gitdiff-row-checkbox-${rowKeys.join('_')}`}
                  onChange={(checked) => onToggleLineKeys!(rowKeys, checked)}
                />
              ) : null}
            </span>
          )}
          <span className={styles.lineNum}>{row.right?.lineNumber || ''}</span>
          <span className={styles.codeCell}>{row.right ? renderCellCode(row.right, rightHit, 'right') : ''}</span>
        </div>
      </div>
    );
  };

  const additions = internalComputedDiff?.additions;
  const deletions = internalComputedDiff?.deletions;
  const hasNoTextChanges =
    !isBinary &&
    !isImage &&
    ((internalComputedDiff && internalComputedDiff.chunks.length === 0) ||
      (!internalComputedDiff && (parsedPatch?.hunks.length ?? 0) === 0));

  return (
    <div className={styles.container} data-testid='gitdiff-canvas'>
      <div className={styles.header}>
        <div className={styles.fileMeta}>
          <span className={styles.filePath} title={effectivePath}>
            {effectivePath || t('gitDiff.diff.selectFile')}
          </span>
          {additions !== undefined && additions > 0 && <span className={styles.statAdd}>+{additions}</span>}
          {deletions !== undefined && deletions > 0 && <span className={styles.statDel}>-{deletions}</span>}
          {editDirty && (
            <Tag size='small' color='orange'>
              {t('gitDiff.diff.unsaved')}
            </Tag>
          )}
        </div>

        <div className='flex items-center gap-4px shrink-0 flex-wrap'>
          {totalChunks > 0 && !editing && (
            <div className='flex items-center gap-2px me-2px'>
              <Tooltip content={t('gitDiff.diff.prevChange')} mini>
                <Button
                  size='mini'
                  type='text'
                  icon={<ArrowUp size='12' />}
                  aria-label={t('gitDiff.diff.prevChange')}
                  data-testid='gitdiff-prev-change'
                  onClick={() => stepChange(-1)}
                />
              </Tooltip>
              <span className='text-11px text-t-tertiary font-mono px-2px' data-testid='gitdiff-change-counter'>
                {Math.min(activeChunkIdx + 1, totalChunks)}/{totalChunks}
              </span>
              <Tooltip content={t('gitDiff.diff.nextChange')} mini>
                <Button
                  size='mini'
                  type='text'
                  icon={<ArrowDown size='12' />}
                  aria-label={t('gitDiff.diff.nextChange')}
                  data-testid='gitdiff-next-change'
                  onClick={() => stepChange(1)}
                />
              </Tooltip>
            </div>
          )}

          {internalComputedDiff && !editing && (
            <>
              <Tooltip
                content={t(collapseUnchanged ? 'gitDiff.diff.expandAllLines' : 'gitDiff.diff.collapseUnchanged')}
                mini
              >
                <Button
                  size='mini'
                  type={collapseUnchanged ? 'secondary' : 'text'}
                  icon={collapseUnchanged ? <FoldUpOne size='12' /> : <ExpandDownOne size='12' />}
                  aria-label={t('gitDiff.diff.collapseUnchanged')}
                  data-testid='gitdiff-toggle-collapse'
                  onClick={() => {
                    setExpandedGaps(new Set());
                    setCollapseUnchanged((prev) => !prev);
                  }}
                />
              </Tooltip>
              {!showAllWhitespace && (
                <Tooltip content={t('gitDiff.diff.ignoreWhitespace')} mini>
                  <Button
                    size='mini'
                    type={ignoreWhitespace ? 'primary' : 'text'}
                    className='!px-6px font-mono text-11px'
                    aria-label={t('gitDiff.diff.ignoreWhitespace')}
                    data-testid='gitdiff-toggle-whitespace'
                    onClick={() => setIgnoreWhitespace((prev) => !prev)}
                  >
                    ␣
                  </Button>
                </Tooltip>
              )}
            </>
          )}

          {!isSearchControlled && effectivePath && !isBinary && !editing && (
            <Tooltip content={t('gitDiff.diff.findInDiff')} mini>
              <Button
                size='mini'
                type={internalSearchOpen ? 'primary' : 'text'}
                icon={<Search size='12' />}
                aria-label={t('gitDiff.diff.findInDiff')}
                data-testid='gitdiff-toggle-search'
                onClick={() => setInternalSearchOpen((prev) => !prev)}
              />
            </Tooltip>
          )}

          {canEditable && (
            <Button
              size='mini'
              type={editing ? 'primary' : 'outline'}
              icon={<Edit size='12' />}
              data-testid='gitdiff-toggle-edit'
              onClick={() => {
                if (editing && editDirty) {
                  void flush().then((saved) => {
                    if (saved) setEditing(false);
                  });
                  return;
                }
                setEditing((prev) => !prev);
              }}
            >
              {t(editing ? 'gitDiff.diff.doneEditing' : 'gitDiff.diff.editInPlace')}
            </Button>
          )}

          {headerExtra}

          {!editing && !isImage && (
            <Radio.Group
              type='button'
              size='mini'
              value={layout}
              onChange={(value) => setLayout(value as 'split' | 'unified')}
            >
              <Radio value='split'>{t('gitDiff.diff.split')}</Radio>
              <Radio value='unified'>{t('gitDiff.diff.unified')}</Radio>
            </Radio.Group>
          )}
        </div>
      </div>

      {!isSearchControlled && internalSearchOpen && !editing && (
        <div className={styles.searchBar} data-testid='gitdiff-inline-search'>
          <Input
            size='mini'
            allowClear
            className='max-w-260px'
            prefix={<Search size='12' />}
            value={internalQuery}
            placeholder={t('gitDiff.diff.findPlaceholder')}
            onChange={(val) => {
              setInternalQuery(val);
              setInternalMatchIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && searchIndex.total > 0) {
                setInternalMatchIdx((prev) => prev + (e.shiftKey ? -1 : 1));
              } else if (e.key === 'Escape') {
                setInternalSearchOpen(false);
              }
            }}
          />
          {internalQuery && (
            <span className='text-11px text-t-secondary font-mono'>
              {searchIndex.total > 0
                ? `${clampedMatchIdx + 1}/${searchIndex.total}`
                : t('gitDiff.inspector.noSearchMatches')}
            </span>
          )}
          <Button
            size='mini'
            type='text'
            disabled={searchIndex.total === 0}
            icon={<Up size='12' />}
            onClick={() => setInternalMatchIdx((prev) => prev - 1)}
          />
          <Button
            size='mini'
            type='text'
            disabled={searchIndex.total === 0}
            icon={<Down size='12' />}
            onClick={() => setInternalMatchIdx((prev) => prev + 1)}
          />
          <Button
            size='mini'
            type={internalCase ? 'primary' : 'text'}
            className='!px-6px font-mono text-11px'
            onClick={() => setInternalCase((prev) => !prev)}
          >
            Aa
          </Button>
          <Button size='mini' type='text' icon={<Close size='12' />} onClick={() => setInternalSearchOpen(false)} />
        </div>
      )}

      {isTruncated && (
        <Alert type='warning' banner content={t('gitDiff.diff.truncated')} className='shrink-0 text-12px' />
      )}

      {error ? (
        <div className='p-12px'>
          <Alert type='error' content={error} />
        </div>
      ) : loading && !editing ? (
        <div className={styles.stateBox}>
          <Spin />
        </div>
      ) : !effectivePath ? (
        <div className={styles.stateBox}>
          <Empty description={t('gitDiff.diff.selectFile')} />
        </div>
      ) : editing && canEditable ? (
        <div className={styles.editorPane} data-testid='gitdiff-inplace-editor'>
          <div className='flex items-center justify-between text-11px text-t-secondary'>
            <span>{t('gitDiff.diff.editingHint')}</span>
            <Button
              size='mini'
              type='primary'
              loading={savingEdit}
              disabled={!editDirty}
              icon={<Save size='12' />}
              data-testid='gitdiff-save-edit'
              onClick={() => void flush()}
            >
              {t('common.save')}
            </Button>
          </div>
          <Input.TextArea
            className={styles.editorTextarea}
            value={draftText}
            data-testid='gitdiff-editor-textarea'
            onChange={changeDraft}
          />
        </div>
      ) : isImage && fileDoc ? (
        <div className={styles.imageCompare} data-testid='gitdiff-image-compare'>
          <div className={styles.imageCard}>
            <span className='text-12px font-500 text-t-secondary'>{t('gitDiff.diff.imageBefore')}</span>
            {fileDoc.oldImageDataUrl ? (
              <img src={fileDoc.oldImageDataUrl} alt={effectivePath} className={styles.imagePreview} />
            ) : (
              <Empty description={t('gitDiff.diff.imageNotPresent')} />
            )}
          </div>
          <div className={styles.imageCard}>
            <span className='text-12px font-500 text-t-secondary'>{t('gitDiff.diff.imageAfter')}</span>
            {fileDoc.newImageDataUrl ? (
              <img src={fileDoc.newImageDataUrl} alt={effectivePath} className={styles.imagePreview} />
            ) : (
              <Empty description={t('gitDiff.diff.imageNotPresent')} />
            )}
          </div>
        </div>
      ) : isBinary ? (
        <div className={styles.stateBox}>
          <Empty description={t('gitDiff.diff.binary')} />
        </div>
      ) : hasNoTextChanges && collapseUnchanged ? (
        <div className={styles.stateBox}>
          <div className='flex flex-col items-center gap-8px'>
            <Empty description={t('gitDiff.diff.empty')} />
            {internalComputedDiff && internalComputedDiff.newLines.length > 0 && (
              <Button size='mini' type='outline' onClick={() => setCollapseUnchanged(false)}>
                {t('gitDiff.diff.expandAllLines')}
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div ref={canvasWrapRef} className={styles.canvasWrap}>
          {layout === 'split' && (
            <div
              role='separator'
              aria-orientation='vertical'
              data-testid='gitdiff-split-divider'
              className={classNames(styles.splitterOverlay, draggingSplit && styles.splitterActive)}
              style={{ left: `calc(${splitRatio * 100}% - ${overviewMarkers.length > 0 ? 6 * splitRatio : 0}px)` }}
              onMouseDown={(e) => {
                e.preventDefault();
                setDraggingSplit(true);
              }}
              onDoubleClick={() => setSplitRatio(0.5)}
            />
          )}

          {rows.length > VIRTUALIZE_THRESHOLD ? (
            <Virtuoso
              ref={virtuosoRef}
              className={styles.scrollArea}
              totalCount={rows.length}
              itemContent={(idx) => renderVirtualRow(idx, rows[idx])}
            />
          ) : (
            <div ref={scrollContainerRef} className={styles.scrollArea}>
              {rows.map((row, idx) => renderVirtualRow(idx, row))}
            </div>
          )}

          {overviewMarkers.length > 0 && (
            <div className={styles.overviewRuler} data-testid='gitdiff-overview-ruler'>
              {overviewMarkers.map((marker) => (
                <div
                  key={marker.chunkIndex}
                  role='button'
                  tabIndex={0}
                  aria-label={t('gitDiff.diff.jumpToChange', { index: marker.chunkIndex + 1 })}
                  className={classNames(
                    styles.overviewTick,
                    marker.kind === 'add'
                      ? styles.overviewAdd
                      : marker.kind === 'delete'
                        ? styles.overviewDelete
                        : styles.overviewModify
                  )}
                  style={{
                    top: `${marker.topRatio * 100}%`,
                    height: `${marker.heightRatio * 100}%`,
                  }}
                  onClick={() => scrollToChunk(marker.chunkIndex)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') scrollToChunk(marker.chunkIndex);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
