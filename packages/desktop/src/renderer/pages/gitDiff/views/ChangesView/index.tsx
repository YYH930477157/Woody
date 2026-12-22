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
  GitWorkingFile,
  GitWorkingTreeStatus,
  GitWriteWorkingFileRequest,
  GitWriteWorkingFileResult,
} from '@/common/types/sourceControl/workingTreeTypes';
import { ConflictEditor } from '@renderer/pages/conversation/SourceControl/Workbench/Merge/ConflictEditor';
import { ChangesTree, type CommitTakeStrategy, type WorkingSelection } from '../../components/ChangesTree';
import { mergeDirectWorkingChanges } from '../../components/ChangesTree/treeModel';
import { DiffCanvas, type HunkActionMode } from '../../components/DiffCanvas';
import {
  computeFullFileDiff,
  resolvePartialCommitContent,
  type ComputedDiffDocument,
} from '../../components/DiffCanvas/diffModel';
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
  const computedDocsRef = useRef<Map<string, ComputedDiffDocument>>(new Map());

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
    computedDocsRef.current.clear();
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
          if (!doc.binary && !doc.isImage) {
            computedDocsRef.current.set(doc.file, computeFullFileDiff(doc.oldContent, doc.newContent));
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
    const computed = computeFullFileDiff(fileDoc.oldContent, fileDoc.newContent);
    computedDocsRef.current.set(fileDoc.file, computed);
    return computed;
  }, [fileDoc]);

  const partialDirectPaths = useMemo(() => {
    const partial = new Set<string>();
    for (const [pathKey, excluded] of Object.entries(excludedLinesByFile)) {
      if (!excluded || excluded.size === 0) continue;
      const doc = computedDocsRef.current.get(pathKey);
      if (!doc) continue;
      const res = resolvePartialCommitContent(doc, excluded);
      if (!res.allIncluded && !res.noneIncluded) {
        partial.add(pathKey);
      }
    }
    return partial;
  }, [excludedLinesByFile]);

  const handleToggleLineKeys = useCallback(
    (lineKeys: string[], include: boolean) => {
      if (!selected) return;
      const targetPath = selected.file.path;
      const doc = activeComputedDiff ?? computedDocsRef.current.get(targetPath);

      setExcludedLinesByFile((prev) => {
        const current = new Set(prev[targetPath] ?? []);
        for (const k of lineKeys) {
          if (include) current.delete(k);
          else current.add(k);
        }
        if (doc) {
          const resolved = resolvePartialCommitContent(doc, current);
          setCheckedDirect((prevChecked) => {
            const nextChecked = new Set(prevChecked);
            if (resolved.noneIncluded) {
              nextChecked.delete(targetPath);
              manuallyUntickedRef.current.add(targetPath);
            } else {
              nextChecked.add(targetPath);
              manuallyUntickedRef.current.delete(targetPath);
            }
            return nextChecked;
          });
        }
        return { ...prev, [targetPath]: current };
      });
    },
    [selected, activeComputedDiff]
  );

  const handleDirectCommit = useCallback(
    async (message: string, amend: boolean, pushAfter: boolean) => {
      const selectedEntries = directEntries.filter((e) => checkedDirect.has(e.path));
      if (selectedEntries.length === 0 && !amend) return;

      const files: GitSelectiveCommitFile[] = selectedEntries.map((entry) => {
        const excluded = excludedLinesByFile[entry.path];
        const doc = computedDocsRef.current.get(entry.path);
        if (excluded && excluded.size > 0 && doc) {
          const resolved = resolvePartialCommitContent(doc, excluded);
          if (!resolved.allIncluded && !resolved.noneIncluded) {
            return Object.assign({ path: entry.path }, entry.oldPath ? { oldPath: entry.oldPath } : {}, {
              resolvedContent: resolved.resolvedContent,
            });
          }
        }
        if (entry.status === 'D') {
          return Object.assign({ path: entry.path }, entry.oldPath ? { oldPath: entry.oldPath } : {}, {
            deleted: true,
          });
        }
        return Object.assign({ path: entry.path }, entry.oldPath ? { oldPath: entry.oldPath } : {});
      });

      await onDirectSelectiveCommit(message, files, amend, pushAfter);
      setExcludedLinesByFile({});
    },
    [directEntries, checkedDirect, excludedLinesByFile, onDirectSelectiveCommit]
  );

  const handleSaveInPlace = useCallback(
    async (nextContent: string) => {
      if (!selected || !fileDoc) return;
      const saved = await onWriteWorkingFile({
        file: selected.file.path,
        content: nextContent,
        expectedSha256: fileDoc.newSha256,
        lineEnding: fileDoc.lineEnding,
      });
      setFileDoc((prev) => (prev ? { ...prev, newContent: nextContent, newSha256: saved.sha256 } : null));
    },
    [selected, fileDoc, onWriteWorkingFile]
  );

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
  const isDirectEditableSelection = selected?.section === 'direct' && Boolean(fileDoc);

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
            onWorkflowCommitted={onRefresh}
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
            filePath={selected?.file.path}
            document={fileDoc}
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
              selected && !selected.file.untracked && commitStrategy === 'staging'
                ? selected.section === 'staged'
                  ? 'staged'
                  : 'unstaged'
                : 'readonly'
            }
            busy={busy}
            onApplyHunk={selected ? (hunkPatch, mode) => onApplyHunk(selected.file.path, hunkPatch, mode) : undefined}
            onRollbackChunkContent={
              selected && (selected.section === 'direct' || selected.section === 'unstaged') && fileDoc?.editable
                ? handleSaveInPlace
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
