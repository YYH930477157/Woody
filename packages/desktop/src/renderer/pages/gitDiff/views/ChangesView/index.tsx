/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Message } from '@arco-design/web-react';
import { History, User } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type { GitCommitDiff, GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type {
  GitBranchCompareResult,
  GitFileDocument,
  GitSelectiveCommitFile,
  GitPartialFile,
  GitWorkingFile,
  GitWorkingTreeStatus,
  GitWriteWorkingFileRequest,
  GitWriteWorkingFileResult,
} from '@/common/types/sourceControl/workingTreeTypes';
import { ConflictEditor } from '@renderer/pages/conversation/SourceControl/Workbench/Merge/ConflictEditor';
import { ChangesTree, type CommitTakeStrategy, type WorkingSelection } from '../../components/ChangesTree';
import { mergeDirectWorkingChanges } from '../../components/ChangesTree/treeModel';
import { DiffCanvas, type HunkActionMode } from '../../components/DiffCanvas';
import { computeFullFileDiff, resolvePartialCommitContent } from '../../components/DiffCanvas/diffModel';
import { WoodyCommitBox } from '../../shared/WoodyCommitBox';
import styles from './ChangesView.module.css';

const EMPTY_WORKING_FILES: GitWorkingFile[] = [];

export type ChangesViewProps = {
  scope: GitWorkbenchScope;
  repoId: string;
  repoPath?: string;
  conversationId?: string | null;
  workingTree: GitWorkingTreeStatus | null;
  compareBaseRef: string | null;
  revision: number;
  busy: boolean;
  initialFilePath?: string;
  initialCommitMode?: 'standard' | 'woody';
  commitModeNonce?: number;
  focusCommitNonce?: number;
  onStage: (paths: string[]) => Promise<void>;
  onUnstage: (paths: string[]) => Promise<void>;
  onDiscard: (paths: string[], untrackedPaths?: string[]) => Promise<void>;
  onApplyHunk: (file: string, patch: string, mode: HunkActionMode) => Promise<void>;
  onDirectSelectiveCommit: (
    message: string,
    files: GitSelectiveCommitFile[],
    amend: boolean,
    pushAfter: boolean
  ) => Promise<void>;
  onStandardCommit: (message: string, amend: boolean, pushAfter: boolean) => Promise<void>;
  onWriteWorkingFile: (request: GitWriteWorkingFileRequest) => Promise<GitWriteWorkingFileResult>;
  onRefresh: () => Promise<void>;
  onInspectFile: (filePath: string, mode: 'fileLog' | 'fileBlame') => void;
};

const isNestedRepo = (file: GitWorkingFile): boolean => Boolean(file.untracked && file.path.endsWith('/'));

/**
 * Primary DiffCode-style Changes & Code Review workspace:
 * - Resizable left column: Folder/Flat ChangesTree + Quick/Woody Commit Box
 * - Right column: Full-context DiffCanvas (word diff, syntax colors, folding, partial line ticks, in-place editing)
 *   or 3-way ConflictEditor when a conflicted file is selected.
 */
export const ChangesView: React.FC<ChangesViewProps> = ({
  scope,
  repoId,
  repoPath,
  conversationId,
  workingTree,
  compareBaseRef,
  revision,
  busy,
  initialFilePath,
  initialCommitMode,
  commitModeNonce,
  focusCommitNonce,
  onStage,
  onUnstage,
  onDiscard,
  onApplyHunk,
  onDirectSelectiveCommit,
  onStandardCommit,
  onWriteWorkingFile,
  onRefresh,
  onInspectFile,
}) => {
  const { t } = useTranslation();
  const [commitStrategy, setCommitStrategy] = useState<CommitTakeStrategy>('direct');
  const [leftWidth, setLeftWidth] = useState(310);
  const [resizingLeft, setResizingLeft] = useState(false);

  const [selected, setSelected] = useState<WorkingSelection | null>(null);
  const [checkedDirect, setCheckedDirect] = useState<Set<string>>(() => new Set());
  const manuallyUntickedRef = useRef<Set<string>>(new Set());
  const [excludedLinesByFile, setExcludedLinesByFile] = useState<Record<string, Set<string>>>({});
  const [partials, setPartials] = useState<Record<string, GitPartialFile>>({});

  const [checkedUnstaged, setCheckedUnstaged] = useState<Set<string>>(() => new Set());
  const [checkedStaged, setCheckedStaged] = useState<Set<string>>(() => new Set());

  const [fileDoc, setFileDoc] = useState<GitFileDocument | null>(null);
  const [fallbackDiff, setFallbackDiff] = useState<GitCommitDiff | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [diffError, setDiffError] = useState<string>();
  const [mergeBusy, setMergeBusy] = useState(false);

  const [compareResult, setCompareResult] = useState<GitBranchCompareResult | null>(null);

  const scopeKey = `${scope.projectId}:${scope.peId}:${scope.relativePath}`;
  const conflicted = workingTree?.conflicted ?? EMPTY_WORKING_FILES;
  const unstaged = workingTree?.unstaged ?? EMPTY_WORKING_FILES;
  const staged = workingTree?.staged ?? EMPTY_WORKING_FILES;
  const directEntries = useMemo(() => mergeDirectWorkingChanges(staged, unstaged), [staged, unstaged]);

  useEffect(() => {
    manuallyUntickedRef.current.clear();
    setPartials({});
    setExcludedLinesByFile({});
  }, [scopeKey]);

  // Draggable left column resizer
  useEffect(() => {
    if (!resizingLeft) return;
    const onMove = (e: MouseEvent) => {
      setLeftWidth((prev) => Math.min(520, Math.max(220, prev + e.movementX)));
    };
    const onUp = () => setResizingLeft(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [resizingLeft]);

  // Load Branch Comparison whenever compareBaseRef is active
  useEffect(() => {
    if (!compareBaseRef || !gitWorkbench.workingTreeCompareBranch) {
      setCompareResult(null);
      return;
    }
    let cancelled = false;
    void gitWorkbench.workingTreeCompareBranch
      .invoke({ scope, request: { baseRef: compareBaseRef } })
      .then((res) => {
        if (!cancelled) setCompareResult(res);
      })
      .catch((err) => {
        if (!cancelled) {
          Message.error(err instanceof Error ? err.message : String(err));
          setCompareResult(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [scopeKey, compareBaseRef, revision]);

  // Auto-tick newly changed files in Direct mode unless the user explicitly unticked them.
  useEffect(() => {
    const activePaths = new Set(directEntries.map((e) => e.path));
    for (const p of manuallyUntickedRef.current) {
      if (!activePaths.has(p)) {
        manuallyUntickedRef.current.delete(p);
      }
    }
    setCheckedDirect((prev) => {
      const next = new Set<string>();
      for (const p of activePaths) {
        if (prev.has(p) || !manuallyUntickedRef.current.has(p)) {
          next.add(p);
        }
      }
      if (next.size === prev.size && [...next].every((p) => prev.has(p))) {
        return prev;
      }
      return next;
    });
    setPartials((prev) => Object.fromEntries(Object.entries(prev).filter(([path]) => activePaths.has(path))));
    setExcludedLinesByFile((prev) => {
      const keys = Object.keys(prev);
      if (keys.every((k) => activePaths.has(k))) return prev;
      const next: Record<string, Set<string>> = {};
      for (const k of keys) {
        if (activePaths.has(k)) next[k] = prev[k];
      }
      return next;
    });
  }, [directEntries]);

  const handleUpdateCheckedDirect = useCallback(
    (next: Set<string>) => {
      for (const entry of directEntries) {
        if (next.has(entry.path)) {
          manuallyUntickedRef.current.delete(entry.path);
        } else {
          manuallyUntickedRef.current.add(entry.path);
        }
      }
      // Clear partial line exclusions only for files whose checkbox membership changed
      // (unchecked completely, or freshly checked after being unchecked).
      setExcludedLinesByFile((prev) => {
        let mutated = false;
        const copy = { ...prev };
        for (const p of Object.keys(copy)) {
          if (!next.has(p) || !checkedDirect.has(p)) {
            delete copy[p];
            mutated = true;
          }
        }
        return mutated ? copy : prev;
      });
      setPartials((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([path]) => next.has(path) && checkedDirect.has(path)))
      );
      setCheckedDirect(next);
    },
    [directEntries, checkedDirect]
  );

  // Prune staging-mode checkboxes when underlying lists change.
  useEffect(() => {
    const unstagedSet = new Set(unstaged.map((f) => f.path));
    setCheckedUnstaged((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((p) => unstagedSet.has(p)));
      return next.size === prev.size ? prev : next;
    });
  }, [unstaged]);

  useEffect(() => {
    const stagedSet = new Set(staged.map((f) => f.path));
    setCheckedStaged((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter((p) => stagedSet.has(p)));
      return next.size === prev.size ? prev : next;
    });
  }, [staged]);

  // Keep active file selection valid across refreshes, mode switches, and incoming Explorer jumps.
  useEffect(() => {
    if (compareResult) {
      const firstCompare = compareResult.files[0];
      setSelected((prev) => {
        if (prev?.section === 'compare') {
          const match = compareResult.files.find((f) => f.path === prev.file.path);
          if (match) {
            return {
              section: 'compare',
              file: {
                path: match.path,
                oldPath: match.oldPath,
                xy: match.untracked ? '??' : ` ${match.status}`,
                indexStatus: '',
                worktreeStatus: match.status,
                conflicted: false,
                untracked: match.untracked,
              },
            };
          }
        }
        if (!firstCompare) return null;
        return {
          section: 'compare',
          file: {
            path: firstCompare.path,
            oldPath: firstCompare.oldPath,
            xy: firstCompare.untracked ? '??' : ` ${firstCompare.status}`,
            indexStatus: '',
            worktreeStatus: firstCompare.status,
            conflicted: false,
            untracked: firstCompare.untracked,
          },
        };
      });
      return;
    }

    if (initialFilePath) {
      const inConflicted = conflicted.find((f) => f.path === initialFilePath);
      if (inConflicted) {
        setSelected({ section: 'conflicted', file: inConflicted });
        return;
      }
      if (commitStrategy === 'direct') {
        const inDirect = directEntries.find((e) => e.path === initialFilePath);
        if (inDirect) {
          setSelected({ section: 'direct', file: inDirect.rawFile });
          return;
        }
      } else {
        const inUnstaged = unstaged.find((f) => f.path === initialFilePath);
        if (inUnstaged) {
          setSelected({ section: 'unstaged', file: inUnstaged });
          return;
        }
        const inStaged = staged.find((f) => f.path === initialFilePath);
        if (inStaged) {
          setSelected({ section: 'staged', file: inStaged });
          return;
        }
      }
    }

    setSelected((prev) => {
      const pick = (section: WorkingSelection['section'], file: GitWorkingFile): WorkingSelection =>
        prev && prev.section === section && prev.file === file ? prev : { section, file };
      if (prev) {
        if (prev.section === 'conflicted') {
          const hit = conflicted.find((f) => f.path === prev.file.path);
          if (hit) return pick('conflicted', hit);
        } else if (commitStrategy === 'direct') {
          const hit = directEntries.find((e) => e.path === prev.file.path);
          if (hit) return pick('direct', hit.rawFile);
        } else if (prev.section === 'staged') {
          const hit = staged.find((f) => f.path === prev.file.path);
          if (hit) return pick('staged', hit);
        } else if (prev.section === 'unstaged') {
          const hit = unstaged.find((f) => f.path === prev.file.path);
          if (hit) return pick('unstaged', hit);
        }
      }
      if (conflicted[0]) return pick('conflicted', conflicted[0]);
      if (commitStrategy === 'direct') {
        return directEntries[0] ? pick('direct', directEntries[0].rawFile) : null;
      }
      if (unstaged[0]) return pick('unstaged', unstaged[0]);
      if (staged[0]) return pick('staged', staged[0]);
      return null;
    });
  }, [initialFilePath, conflicted, unstaged, staged, directEntries, commitStrategy, compareResult]);

  // Load full-context document (with graceful fallback to workingTreeDiff when mocked in unit tests)
  useEffect(() => {
    if (!selected || selected.section === 'conflicted') {
      setFileDoc(null);
      setFallbackDiff(null);
      setDiffError(undefined);
      return;
    }

    let cancelled = false;
    setLoadingDiff(true);
    setFileDoc((prev) => (prev?.file === selected.file.path ? prev : null));
    setDiffError(undefined);

    const loadDoc = gitWorkbench.workingTreeDocument?.invoke;
    if (loadDoc) {
      const source =
        selected.section === 'compare'
          ? ('compare' as const)
          : selected.section === 'staged'
            ? ('staged' as const)
            : ('worktree' as const);
      void loadDoc({
        scope,
        request: {
          file: selected.file.path,
          ...(selected.file.oldPath ? { oldPath: selected.file.oldPath } : {}),
          source,
          ...(selected.section === 'direct' ? { againstHead: true } : {}),
          ...(selected.section === 'compare' && compareBaseRef ? { baseRef: compareBaseRef } : {}),
          untracked: selected.file.untracked,
        },
      })
        .then((doc) => {
          if (cancelled || !doc) return;
          setFileDoc(doc);
          setFallbackDiff(null);
        })
        .catch((error) => {
          if (!cancelled) setDiffError(error instanceof Error ? error.message : String(error));
        })
        .finally(() => {
          if (!cancelled) setLoadingDiff(false);
        });
    } else {
      setFileDoc(null);
      void gitWorkbench.workingTreeDiff
        .invoke({
          scope,
          request: {
            file: selected.file.path,
            staged: selected.section === 'staged',
            untracked: selected.file.untracked,
          },
        })
        .then((res) => {
          if (!cancelled) setFallbackDiff(res);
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
  }, [
    scopeKey,
    selected?.section,
    selected?.file.path,
    selected?.file.oldPath,
    selected?.file.untracked,
    compareBaseRef,
    revision,
  ]);

  const activeComputedDiff = useMemo(() => {
    if (!fileDoc || fileDoc.binary || fileDoc.isImage) return null;
    return computeFullFileDiff(fileDoc.oldContent, fileDoc.newContent);
  }, [fileDoc]);

  const partialDirectPaths = useMemo(() => new Set(Object.keys(partials)), [partials]);
  const selectionHead = useRef(workingTree?.head);
  useEffect(() => {
    const headChanged = selectionHead.current !== workingTree?.head;
    selectionHead.current = workingTree?.head;
    const stale = Object.values(partials).filter(
      (item) =>
        headChanged ||
        (selected?.section === 'direct' &&
          item.path === fileDoc?.file &&
          (fileDoc.newSha256 ?? null) !== item.expectedSha256)
    );
    if (!stale.length) return;
    const checked = new Set(checkedDirect);
    for (const item of stale) checked.delete(item.path);
    handleUpdateCheckedDirect(checked);
    Message.warning(t('gitDiff.commitBox.selectionChanged'));
  }, [workingTree?.head, partials, fileDoc, selected?.section, checkedDirect, handleUpdateCheckedDirect, t]);
  const handleToggleLineKeys = useCallback(
    (lineKeys: string[], include: boolean) => {
      if (!fileDoc || fileDoc.truncated || !activeComputedDiff || selected?.section !== 'direct') return;
      const path = fileDoc.file;
      const excluded = new Set(excludedLinesByFile[path] ?? []);
      for (const key of lineKeys) {
        if (include) excluded.delete(key);
        else excluded.add(key);
      }
      const resolved = resolvePartialCommitContent(activeComputedDiff, excluded);
      const checked = new Set(checkedDirect);
      if (resolved.noneIncluded) {
        checked.delete(path);
        manuallyUntickedRef.current.add(path);
      } else {
        checked.add(path);
        manuallyUntickedRef.current.delete(path);
      }
      setCheckedDirect(checked);
      setExcludedLinesByFile((prev) => ({ ...prev, [path]: excluded }));
      setPartials((prev) => {
        const next = { ...prev };
        if (resolved.noneIncluded || resolved.allIncluded) delete next[path];
        else
          next[path] = { path, expectedSha256: fileDoc.newSha256 ?? null, resolvedContent: resolved.resolvedContent };
        return next;
      });
    },
    [selected, activeComputedDiff, fileDoc, checkedDirect, excludedLinesByFile]
  );

  const handleDirectCommit = useCallback(
    async (message: string, amend: boolean, pushAfter: boolean) => {
      const selectedEntries = directEntries.filter((e) => checkedDirect.has(e.path));
      if (selectedEntries.length === 0 && !amend) return;

      const files: GitSelectiveCommitFile[] = selectedEntries.map((entry) => {
        const partial = partials[entry.path];
        if (partial) return entry.oldPath ? Object.assign({ oldPath: entry.oldPath }, partial) : partial;
        if (entry.status === 'D') {
          return Object.assign({ path: entry.path }, entry.oldPath ? { oldPath: entry.oldPath } : {}, {
            deleted: true,
          });
        }
        return Object.assign({ path: entry.path }, entry.oldPath ? { oldPath: entry.oldPath } : {});
      });

      await onDirectSelectiveCommit(message, files, amend, pushAfter);
      setExcludedLinesByFile({});
      setPartials({});
    },
    [directEntries, checkedDirect, partials, onDirectSelectiveCommit]
  );

  // Each editing session retains its original file and advances its hash only after a successful write.
  const handleSaveInPlace = useMemo(() => {
    if (!fileDoc?.editable || fileDoc.truncated || !fileDoc.newSha256) return undefined;
    const { file, lineEnding } = fileDoc;
    let expectedSha256 = fileDoc.newSha256;
    return async (content: string, discardHunk = false) => {
      const saved = await onWriteWorkingFile({
        file,
        content,
        expectedSha256,
        lineEnding,
        ...(discardHunk ? { discardHunk } : {}),
      });
      const previous = expectedSha256;
      expectedSha256 = saved.sha256;
      setFileDoc((prev) =>
        prev?.file === file && prev.newSha256 === previous
          ? { ...prev, newContent: content, newSha256: saved.sha256 }
          : prev
      );
    };
  }, [fileDoc, onWriteWorkingFile]);

  const handleStepAdjacentFile = useCallback(
    (direction: -1 | 1) => {
      if (!selected) return;
      const list: WorkingSelection[] = compareResult
        ? compareResult.files.map((f) => ({
            section: 'compare',
            file: {
              path: f.path,
              oldPath: f.oldPath,
              xy: f.untracked ? '??' : ` ${f.status}`,
              indexStatus: '',
              worktreeStatus: f.status,
              conflicted: false,
              untracked: f.untracked,
            },
          }))
        : commitStrategy === 'direct'
          ? directEntries.map((e) => ({ section: 'direct', file: e.rawFile }))
          : [
              ...unstaged.map((f) => ({ section: 'unstaged' as const, file: f })),
              ...staged.map((f) => ({ section: 'staged' as const, file: f })),
            ];
      if (list.length <= 1) return;
      const curIdx = list.findIndex(
        (item) => item.section === selected.section && item.file.path === selected.file.path
      );
      if (curIdx < 0) return;
      const nextIdx = (curIdx + direction + list.length) % list.length;
      setSelected(list[nextIdx]);
    },
    [selected, compareResult, commitStrategy, directEntries, unstaged, staged]
  );

  const handleStage = (paths: string[]) => {
    setCheckedUnstaged((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(prev);
      for (const p of paths) next.delete(p);
      return next;
    });
    void onStage(paths);
  };

  const handleUnstage = (paths: string[]) => {
    setCheckedStaged((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(prev);
      for (const p of paths) next.delete(p);
      return next;
    });
    void onUnstage(paths);
  };

  const handleDiscard = (files: GitWorkingFile[]) => {
    const skippedCount = files.filter(isNestedRepo).length;
    const discardable = files.filter((file) => !isNestedRepo(file));
    if (skippedCount > 0) {
      Message.warning(t('gitDiff.workingCopy.nestedRepoSkipped', { count: skippedCount }));
    }
    if (discardable.length === 0) return;
    const tracked = discardable.filter((f) => !f.untracked).map((f) => f.path);
    const untrackedPaths = discardable.filter((f) => f.untracked).map((f) => f.path);
    setCheckedUnstaged((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(prev);
      for (const f of discardable) next.delete(f.path);
      return next;
    });
    void onDiscard(tracked, untrackedPaths);
  };

  const stagedPaths = useMemo(() => staged.map((f) => f.path), [staged]);
  const directSelectedPaths = useMemo(
    () => directEntries.filter((e) => checkedDirect.has(e.path)).map((e) => e.path),
    [directEntries, checkedDirect]
  );
  const checkedUnstagedPaths = useMemo(
    () => unstaged.filter((f) => checkedUnstaged.has(f.path)).map((f) => f.path),
    [unstaged, checkedUnstaged]
  );
  const allChangedPaths = useMemo(() => directEntries.map((e) => e.path), [directEntries]);

  const activeExcludedLines = selected ? excludedLinesByFile[selected.file.path] : undefined;
  const isDirectEditableSelection = selected?.section === 'direct' && !!fileDoc && !fileDoc.truncated;
  const partialFiles = directSelectedPaths.flatMap((path) => (partials[path] ? [partials[path]] : []));

  return (
    <div className={styles.root} data-testid='gitdiff-working-copy-view'>
      <div className={styles.leftColumn} style={{ width: `${leftWidth}px` }}>
        <ChangesTree
          commitStrategy={commitStrategy}
          onChangeCommitStrategy={setCommitStrategy}
          conflicted={conflicted}
          unstaged={unstaged}
          staged={staged}
          compareResult={compareResult}
          selected={selected}
          checkedDirect={checkedDirect}
          partialDirectPaths={partialDirectPaths}
          checkedUnstaged={checkedUnstaged}
          checkedStaged={checkedStaged}
          busy={busy || mergeBusy}
          onSelect={setSelected}
          onChangeCheckedDirect={handleUpdateCheckedDirect}
          onChangeCheckedUnstaged={setCheckedUnstaged}
          onChangeCheckedStaged={setCheckedStaged}
          onStage={handleStage}
          onUnstage={handleUnstage}
          onDiscard={handleDiscard}
          onInspectFile={onInspectFile}
        />

        {!compareResult && (
          <WoodyCommitBox
            scope={scope}
            repoPath={repoPath}
            branch={workingTree?.branch ?? null}
            head={workingTree?.head ?? null}
            commitStrategy={commitStrategy}
            directSelectedPaths={directSelectedPaths}
            partialFiles={partialFiles}
            operationBlocked={!!workingTree?.operation || conflicted.length > 0}
            stagedPaths={stagedPaths}
            checkedUnstagedPaths={checkedUnstagedPaths}
            allChangedPaths={allChangedPaths}
            conversationId={conversationId}
            busy={busy || mergeBusy}
            initialCommitMode={initialCommitMode}
            commitModeNonce={commitModeNonce}
            focusMessageNonce={focusCommitNonce}
            onDirectCommit={handleDirectCommit}
            onStandardCommit={onStandardCommit}
            onWorkflowCommitted={async () => {
              setPartials({});
              setExcludedLinesByFile({});
              await onRefresh();
            }}
          />
        )}
      </div>

      <div
        role='separator'
        aria-orientation='vertical'
        className={classNames(styles.resizer, resizingLeft && styles.resizerActive)}
        onMouseDown={(e) => {
          e.preventDefault();
          setResizingLeft(true);
        }}
        onDoubleClick={() => setLeftWidth(310)}
      />

      <div className={styles.rightColumn}>
        {selected?.section === 'conflicted' ? (
          <div className='flex-1 min-h-0 overflow-auto p-12px' data-testid='gitdiff-conflict-editor-wrap'>
            <ConflictEditor
              key={selected.file.path}
              scope={scope}
              repoId={repoId}
              file={selected.file.path}
              onFinished={() => void onRefresh()}
              onBusyChange={setMergeBusy}
            />
          </div>
        ) : (
          <DiffCanvas
            key={`${scopeKey}:${selected?.section}:${selected?.file.path}`}
            filePath={selected?.file.path}
            document={selected?.file.path === fileDoc?.file ? fileDoc : null}
            computedDiff={activeComputedDiff}
            patch={fallbackDiff?.patch}
            binary={fallbackDiff?.binary}
            truncated={fallbackDiff?.truncated}
            loading={loadingDiff}
            error={diffError}
            partialCommitEnabled={isDirectEditableSelection && !fileDoc?.binary}
            excludedLineKeys={activeExcludedLines}
            onToggleLineKeys={isDirectEditableSelection ? handleToggleLineKeys : undefined}
            hunkMode={
              selected && selected.section !== 'compare' && !selected.file.untracked && commitStrategy === 'staging'
                ? selected.section === 'staged'
                  ? 'staged'
                  : 'unstaged'
                : 'readonly'
            }
            busy={busy}
            onApplyHunk={selected ? (hunkPatch, mode) => onApplyHunk(selected.file.path, hunkPatch, mode) : undefined}
            onRollbackChunkContent={
              selected && (selected.section === 'direct' || selected.section === 'unstaged') && handleSaveInPlace
                ? (content) =>
                    handleSaveInPlace(content, true).catch((error: unknown) => {
                      Message.error(error instanceof Error ? error.message : String(error));
                    })
                : undefined
            }
            onSaveWorkingContent={fileDoc?.editable ? handleSaveInPlace : undefined}
            onStepAdjacentFile={handleStepAdjacentFile}
            headerExtra={
              selected && !selected.file.untracked ? (
                <div className='flex items-center gap-4px'>
                  <Button
                    size='mini'
                    type='text'
                    icon={<History size='12' />}
                    onClick={() => onInspectFile(selected.file.path, 'fileLog')}
                  >
                    {t('gitDiff.inspector.fileLog')}
                  </Button>
                  <Button
                    size='mini'
                    type='text'
                    icon={<User size='12' />}
                    onClick={() => onInspectFile(selected.file.path, 'fileBlame')}
                  >
                    {t('gitDiff.inspector.blame')}
                  </Button>
                </div>
              ) : null
            }
          />
        )}
      </div>
    </div>
  );
};
