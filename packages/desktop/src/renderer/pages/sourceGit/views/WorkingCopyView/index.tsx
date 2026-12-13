/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Button, Message } from '@arco-design/web-react';
import { History, User } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type { GitCommitDiff, GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type { GitWorkingFile, GitWorkingTreeStatus } from '@/common/types/sourceControl/workingTreeTypes';
import { ConflictEditor } from '@renderer/pages/conversation/SourceControl/Workbench/Merge/ConflictEditor';
import { HunkDiffViewer, type HunkActionMode } from '../../shared/HunkDiffViewer';
import { WoodyCommitBox } from '../../shared/WoodyCommitBox';
import { WorkingFileList, type WorkingSelection } from './WorkingFileList';
import styles from './WorkingCopyView.module.css';

export type WorkingCopyViewProps = {
  scope: GitWorkbenchScope;
  repoId: string;
  repoPath?: string;
  conversationId?: string | null;
  workingTree: GitWorkingTreeStatus | null;
  revision: number;
  busy: boolean;
  initialFilePath?: string;
  initialCommitMode?: 'standard' | 'woody';
  commitModeNonce?: number;
  onStage: (paths: string[]) => Promise<void>;
  onUnstage: (paths: string[]) => Promise<void>;
  onDiscard: (paths: string[], untrackedPaths?: string[]) => Promise<void>;
  onApplyHunk: (file: string, patch: string, mode: HunkActionMode) => Promise<void>;
  onStandardCommit: (message: string, amend: boolean, pushAfter: boolean) => Promise<void>;
  onRefresh: () => Promise<void>;
  onInspectFile: (filePath: string, mode: 'fileLog' | 'fileBlame') => void;
};

const isNestedRepo = (file: GitWorkingFile): boolean => Boolean(file.untracked && file.path.endsWith('/'));

/**
 * SourceGit Local Changes view:
 * Left pane: Conflicted / Unstaged / Staged file lists + embedded dual-mode Commit Box.
 * Right pane: Unified/Side-by-Side HunkDiffViewer (with Stage/Unstage/Discard Hunk) or
 * embedded 3-Way ConflictEditor whenever a conflicted file is selected.
 */
export const WorkingCopyView: React.FC<WorkingCopyViewProps> = ({
  scope,
  repoId,
  repoPath,
  conversationId,
  workingTree,
  revision,
  busy,
  initialFilePath,
  initialCommitMode,
  commitModeNonce,
  onStage,
  onUnstage,
  onDiscard,
  onApplyHunk,
  onStandardCommit,
  onRefresh,
  onInspectFile,
}) => {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<WorkingSelection | null>(null);
  const [checkedUnstaged, setCheckedUnstaged] = useState<Set<string>>(() => new Set());
  const [checkedStaged, setCheckedStaged] = useState<Set<string>>(() => new Set());
  const [diff, setDiff] = useState<GitCommitDiff | null>(null);
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [diffError, setDiffError] = useState<string>();
  const [mergeBusy, setMergeBusy] = useState(false);

  const scopeKey = `${scope.projectId}:${scope.peId}:${scope.relativePath}`;
  const conflicted = workingTree?.conflicted ?? [];
  const unstaged = workingTree?.unstaged ?? [];
  const staged = workingTree?.staged ?? [];

  // Keep selection valid after staging/unstaging/refreshing, and honor incoming Explorer jumps.
  useEffect(() => {
    if (initialFilePath) {
      const inConflicted = conflicted.find((f) => f.path === initialFilePath);
      if (inConflicted) {
        setSelected({ section: 'conflicted', file: inConflicted });
        return;
      }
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

    setSelected((prev) => {
      if (prev) {
        const list = prev.section === 'conflicted' ? conflicted : prev.section === 'staged' ? staged : unstaged;
        const stillThere = list.find((f) => f.path === prev.file.path);
        if (stillThere) return { section: prev.section, file: stillThere };
      }
      if (conflicted[0]) return { section: 'conflicted', file: conflicted[0] };
      if (unstaged[0]) return { section: 'unstaged', file: unstaged[0] };
      if (staged[0]) return { section: 'staged', file: staged[0] };
      return null;
    });
  }, [initialFilePath, conflicted, unstaged, staged]);

  useEffect(() => {
    if (!selected || selected.section === 'conflicted') {
      setDiff(null);
      setDiffError(undefined);
      return;
    }
    let cancelled = false;
    setLoadingDiff(true);
    setDiffError(undefined);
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
        if (!cancelled) setDiff(res);
      })
      .catch((error) => {
        if (!cancelled) setDiffError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setLoadingDiff(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scopeKey, selected?.section, selected?.file.path, selected?.file.untracked, revision]);

  // Prune checked paths whenever the underlying unstaged / staged lists change.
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
      Message.warning(t('sourceGit.workingCopy.nestedRepoSkipped', { count: skippedCount }));
    }
    if (discardable.length === 0) return;
    const tracked = discardable.filter((f) => !f.untracked).map((f) => f.path);
    const untracked = discardable.filter((f) => f.untracked).map((f) => f.path);
    setCheckedUnstaged((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(prev);
      for (const f of discardable) next.delete(f.path);
      return next;
    });
    void onDiscard(tracked, untracked);
  };

  const stagedPaths = useMemo(() => staged.map((f) => f.path), [staged]);
  const checkedUnstagedPaths = useMemo(
    () => unstaged.filter((f) => checkedUnstaged.has(f.path)).map((f) => f.path),
    [unstaged, checkedUnstaged]
  );
  const allChangedPaths = useMemo(
    () => [...new Set([...staged.map((f) => f.path), ...unstaged.map((f) => f.path)])],
    [staged, unstaged]
  );

  return (
    <div className={styles.root} data-testid='sourcegit-working-copy-view'>
      <div className={styles.leftColumn}>
        <WorkingFileList
          conflicted={conflicted}
          unstaged={unstaged}
          staged={staged}
          selected={selected}
          checkedUnstaged={checkedUnstaged}
          checkedStaged={checkedStaged}
          busy={busy || mergeBusy}
          onSelect={setSelected}
          onChangeCheckedUnstaged={setCheckedUnstaged}
          onChangeCheckedStaged={setCheckedStaged}
          onStage={handleStage}
          onUnstage={handleUnstage}
          onDiscard={handleDiscard}
          onInspectFile={onInspectFile}
        />

        <WoodyCommitBox
          scope={scope}
          repoPath={repoPath}
          branch={workingTree?.branch ?? null}
          head={workingTree?.head ?? null}
          stagedPaths={stagedPaths}
          checkedUnstagedPaths={checkedUnstagedPaths}
          allChangedPaths={allChangedPaths}
          conversationId={conversationId}
          busy={busy || mergeBusy}
          initialCommitMode={initialCommitMode}
          commitModeNonce={commitModeNonce}
          onStandardCommit={onStandardCommit}
          onWorkflowCommitted={onRefresh}
        />
      </div>

      <div className={styles.rightColumn}>
        {selected?.section === 'conflicted' ? (
          <div className='flex-1 min-h-0 overflow-auto p-12px' data-testid='sourcegit-conflict-editor-wrap'>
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
          <HunkDiffViewer
            filePath={selected?.file.path}
            patch={diff?.patch}
            binary={diff?.binary}
            truncated={diff?.truncated}
            loading={loadingDiff}
            error={diffError}
            hunkMode={
              selected && !selected.file.untracked
                ? selected.section === 'staged'
                  ? 'staged'
                  : 'unstaged'
                : 'readonly'
            }
            busy={busy}
            onApplyHunk={selected ? (hunkPatch, mode) => onApplyHunk(selected.file.path, hunkPatch, mode) : undefined}
            headerExtra={
              selected && !selected.file.untracked ? (
                <div className='flex items-center gap-4px'>
                  <Button
                    size='mini'
                    type='text'
                    icon={<History size='12' />}
                    onClick={() => onInspectFile(selected.file.path, 'fileLog')}
                  >
                    {t('sourceGit.inspector.fileLog')}
                  </Button>
                  <Button
                    size='mini'
                    type='text'
                    icon={<User size='12' />}
                    onClick={() => onInspectFile(selected.file.path, 'fileBlame')}
                  >
                    {t('sourceGit.inspector.blame')}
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
