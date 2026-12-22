/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Empty, Message, Modal, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type { GitPullStrategy, GitResetMode, GitStash } from '@/common/types/sourceControl/operationTypes';
import type { GitHistoryCommit, GitRuntimeStatus, GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';
import type { GitSelectiveCommitFile } from '@/common/types/sourceControl/workingTreeTypes';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { openScmProject, setSelectedRepo, useScm } from '@renderer/pages/conversation/SourceControl/scmStore';
import { initScmRuntime } from '@renderer/pages/conversation/SourceControl/scmTransport';
import { setScmSelectedRepo, useScmUi } from '@renderer/pages/conversation/SourceControl/scmUiStore';
import { resolveRepositoryPath } from '@renderer/pages/conversation/SourceControl/scmSelectionStore';
import { ActionDialogs, RemoteSyncDialog, ShortcutModal, TopBar, type GitDiffDialogState } from './components';
import { defaultTarget, splitUpstream } from './shared/remoteTarget';
import { consumeGitDiffNavigation, useGitDiffNav, useGitDiffRepo, type GitDiffViewKind } from './store';
import { ChangesView, CommitsView, FileInspectorView, StashesView, type FileInspectorMode } from './views';
import styles from './GitDiffWorkbench.module.css';

export type GitDiffWorkbenchProps = {
  projectId: string;
  repoPaths?: Record<string, string>;
  conversationId?: string | null;
  defaultView?: Exclude<GitDiffViewKind, 'fileInspector'>;
};

/**
 * DiffCode-inspired IDE-grade Git Diff & Commit Workbench.
 * Opens directly into full-width Local Changes + Side-by-Side Diff without a bulky permanent sidebar,
 * while providing 1-click Branch/Graph popover, Compare with Branch, Undo (`Ctrl+Z`), and external DiffCode launch.
 */
export const GitDiffWorkbench: React.FC<GitDiffWorkbenchProps> = ({
  projectId,
  repoPaths: suppliedRepoPaths,
  conversationId,
  defaultView = 'changes',
}) => {
  const { t } = useTranslation();
  const desktop = isElectronDesktop();
  const scm = useScm();
  const ui = useScmUi();
  const nav = useGitDiffNav();

  const [activeView, setActiveView] = useState<GitDiffViewKind>(defaultView);
  const [previousView, setPreviousView] = useState<Exclude<GitDiffViewKind, 'fileInspector'>>(defaultView);
  const [activeRefFilter, setActiveRefFilter] = useState<string | undefined>();
  const [compareBaseRef, setCompareBaseRef] = useState<string | null>(null);
  const [pathFilter, setPathFilter] = useState<string | undefined>();
  const [highlightCommitHash, setHighlightCommitHash] = useState<string | undefined>();
  const [workingFocusFile, setWorkingFocusFile] = useState<string | undefined>();
  const [commitModeTarget, setCommitModeTarget] = useState<{ mode: 'standard' | 'woody'; nonce: number }>();
  const [focusCommitNonce, setFocusCommitNonce] = useState(0);
  const [inspector, setInspector] = useState<{ filePath: string; mode: FileInspectorMode } | null>(null);
  const [searchVisible, setSearchVisible] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [dialog, setDialog] = useState<GitDiffDialogState>(null);
  const [syncMode, setSyncMode] = useState<'fetch' | 'pull' | 'push' | null>(null);
  const [gitRuntime, setGitRuntime] = useState<GitRuntimeStatus>();

  const { data: projectDetail } = useSWR(projectId && !suppliedRepoPaths ? `explorer-project/${projectId}` : null, () =>
    ipcBridge.project.get.invoke({ project_id: projectId })
  );

  const repoPaths = useMemo<Record<string, string>>(() => {
    if (suppliedRepoPaths) return suppliedRepoPaths;
    if (!projectDetail || projectDetail.project_id !== projectId) return {};
    return Object.fromEntries(projectDetail.explorer.entries.map((entry) => [entry.pe_id, entry.display_path]));
  }, [suppliedRepoPaths, projectDetail, projectId]);

  useEffect(() => {
    initScmRuntime();
    void openScmProject(projectId);
    if (desktop) {
      void gitWorkbench.runtime
        .invoke()
        .then(setGitRuntime)
        .catch(() => setGitRuntime({ available: false }));
    }
  }, [desktop, projectId]);

  const repositories = useMemo(
    () => (scm.projectId === projectId ? scm.repositories.filter((r) => r.provider_id === 'git') : []),
    [scm.projectId, scm.repositories, projectId]
  );

  const selectedRepoId = scm.selectedRepoId ?? (ui.projectId === projectId ? ui.selectedRepoId : null);
  const repository = repositories.find((r) => r.repo_id === selectedRepoId) ?? repositories[0];
  const repositoryPath = repository ? resolveRepositoryPath(repository, repoPaths) : undefined;

  const scope = useMemo(
    () =>
      repository ? { projectId, peId: repository.root.pe_id, relativePath: repository.root.relative_path } : undefined,
    [projectId, repository?.root.pe_id, repository?.root.relative_path]
  );

  const statusSeq = repository ? scm.statuses[repository.repo_id]?.seq : undefined;
  const repo = useGitDiffRepo(desktop ? scope : undefined, repository?.repo_id, statusSeq);

  const handleSelectRepo = useCallback((repoId: string) => {
    setScmSelectedRepo(repoId);
    setSelectedRepo(repoId);
    setActiveRefFilter(undefined);
    setCompareBaseRef(null);
    setPathFilter(undefined);
    setHighlightCommitHash(undefined);
    setInspector(null);
    setSyncMode(null);
  }, []);

  // Consume cross-panel navigation requests (Explorer right-click File Log/Blame/Diff/Folder Log, Overview jumps).
  useEffect(() => {
    const req = nav.pendingRequest;
    if (!req || req.projectId !== projectId) return;

    const needsRepoMatch = Boolean(req.repoId || ('peId' in req && req.peId));
    if (needsRepoMatch && repositories.length === 0 && scm.loadState !== 'error') {
      return;
    }

    if (req.repoId && repositories.some((r) => r.repo_id === req.repoId)) {
      setScmSelectedRepo(req.repoId);
      setSelectedRepo(req.repoId);
    } else if ('peId' in req && req.peId) {
      const matched = repositories.find((r) => r.root.pe_id === req.peId);
      if (matched) {
        setScmSelectedRepo(matched.repo_id);
        setSelectedRepo(matched.repo_id);
      }
    }

    if (req.kind === 'fileLog' || req.kind === 'fileBlame') {
      if (activeView !== 'fileInspector') setPreviousView(activeView);
      setInspector({ filePath: req.filePath, mode: req.kind });
      setActiveView('fileInspector');
    } else if (req.kind === 'fileDiff') {
      setCompareBaseRef(null);
      setWorkingFocusFile(req.filePath);
      setActiveView('changes');
    } else if (req.kind === 'folderLog') {
      setPathFilter(req.folderPath);
      setSearchVisible(Boolean(req.folderPath));
      setActiveView('commits');
    } else if (req.kind === 'openView') {
      if (req.commitHash) setHighlightCommitHash(req.commitHash);
      if (req.commitMode) {
        setCommitModeTarget((prev) => ({ mode: req.commitMode!, nonce: (prev?.nonce ?? 0) + 1 }));
      }
      setActiveView(req.view);
    }

    consumeGitDiffNavigation(req.id);
  }, [nav.pendingRequest, projectId, repositories, scm.loadState, activeView]);

  const wt = repo.workingTree;
  const uniqueChangePathsCount = useMemo(() => {
    if (!wt) return 0;
    const paths = new Set<string>();
    for (const f of wt.unstaged) paths.add(f.path);
    for (const f of wt.staged) paths.add(f.path);
    return paths.size;
  }, [wt]);
  const conflictCount = wt?.conflicted.length ?? 0;
  const hasLocalChanges = Boolean(wt && (wt.staged.length > 0 || wt.unstaged.some((f) => !f.untracked)));

  const handleUndo = useCallback(async () => {
    if (!wt?.canUndo || repo.busy) return;
    try {
      const res = await repo.undoLastAction();
      if (res.undone) {
        Message.success(t('gitDiff.toolbar.undoneToast', { label: res.label ?? '' }));
      }
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  }, [wt?.canUndo, repo.busy, repo.undoLastAction, t]);

  const handleOpenExternalDiffCode = useCallback(async () => {
    try {
      const res = await repo.openExternalDiffCode(false);
      if (!res.opened) {
        Modal.confirm({
          title: t('gitDiff.toolbar.openExternalDiffCode'),
          content: t('gitDiff.toolbar.externalNotInstalledPrompt'),
          okText: t('gitDiff.toolbar.downloadDiffCode'),
          cancelText: t('common.cancel'),
          onOk: async () => {
            await repo.openExternalDiffCode(true);
          },
        });
      }
    } catch (err) {
      Message.error(err instanceof Error ? err.message : String(err));
    }
  }, [repo.openExternalDiffCode, t]);

  // Global workbench shortcuts: Ctrl+/ (shortcuts), Ctrl+K (focus commit message), Ctrl+Z (undo rollback/commit)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target instanceof Element && target.closest('.arco-modal')) return;
      const inEditableInput = Boolean(
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      );

      if ((event.ctrlKey || event.metaKey) && event.key === '/') {
        event.preventDefault();
        setShortcutsOpen((prev) => !prev);
      } else if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCompareBaseRef(null);
        setActiveView('changes');
        setFocusCommitNonce((prev) => prev + 1);
      } else if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'z' &&
        !inEditableInput &&
        wt?.canUndo
      ) {
        event.preventDefault();
        void handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [wt?.canUndo, handleUndo]);

  const openFileInspector = useCallback(
    (filePath: string, mode: FileInspectorMode) => {
      if (activeView !== 'fileInspector') setPreviousView(activeView);
      setInspector({ filePath, mode });
      setActiveView('fileInspector');
    },
    [activeView]
  );

  const handleLocateCommit = useCallback((hash: string) => {
    setHighlightCommitHash(hash);
    setActiveRefFilter(undefined);
    setPathFilter('');
    setActiveView('commits');
  }, []);

  const requestCheckout = useCallback(
    (branchName: string) => {
      if (!wt?.head) return;
      if (hasLocalChanges) {
        setDialog({ kind: 'checkout', name: branchName });
        return;
      }
      void repo.runOperation({ kind: 'branch.switch', name: branchName, expectedHead: wt.head });
    },
    [wt?.head, hasLocalChanges, repo.runOperation]
  );

  const handleCheckoutRemote = useCallback(
    (ref: GitWorkbenchRef) => {
      const existing = repo.refs.find((r) => r.type === 'local' && r.upstream === ref.name);
      if (existing) {
        if (!existing.current) requestCheckout(existing.name);
        return;
      }
      const defaultName = splitUpstream(ref.name, repo.remotes)?.branch ?? ref.name;
      setDialog({
        kind: 'createBranch',
        startPoint: ref.fullName,
        defaultName,
        upstream: ref.fullName,
      });
    },
    [repo.refs, repo.remotes, requestCheckout]
  );

  const handleMergeBranch = useCallback(
    (ref: GitWorkbenchRef) => {
      if (!wt?.head || !wt.branch) return;
      Modal.confirm({
        title: t('gitDiff.sidebar.mergeIntoCurrent'),
        content: t('gitDiff.dialog.confirmMerge', { source: ref.name, target: wt.branch }),
        okText: t('common.confirm'),
        cancelText: t('common.cancel'),
        onOk: async () => {
          const outcome = await repo.runOperation({
            kind: 'merge',
            target: ref.hash,
            expectedHead: wt.head!,
            expectedBranch: wt.branch!,
            confirmed: true,
          });
          if (outcome.state === 'conflict') setActiveView('changes');
        },
      });
    },
    [wt?.head, wt?.branch, repo.runOperation, t]
  );

  const handleRebaseOnto = useCallback(
    (ref: GitWorkbenchRef) => {
      if (!wt?.head || !wt.branch) return;
      Modal.confirm({
        title: t('gitDiff.sidebar.rebaseOnto'),
        content: t('gitDiff.dialog.confirmRebase', { source: wt.branch, target: ref.name }),
        okText: t('common.confirm'),
        cancelText: t('common.cancel'),
        onOk: async () => {
          const outcome = await repo.runOperation({
            kind: 'rebase',
            target: ref.hash,
            expectedHead: wt.head!,
            expectedBranch: wt.branch!,
            confirmed: true,
          });
          if (outcome.state === 'conflict') setActiveView('changes');
        },
      });
    },
    [wt?.head, wt?.branch, repo.runOperation, t]
  );

  const handleDeleteBranch = useCallback(
    (ref: GitWorkbenchRef, force: boolean) => {
      if (!wt?.head) return;
      Modal.confirm({
        title: t(force ? 'gitDiff.sidebar.forceDeleteBranch' : 'gitDiff.sidebar.deleteBranch'),
        content: t('gitDiff.dialog.confirmDeleteBranch', { branch: ref.name }),
        okText: t('common.delete'),
        cancelText: t('common.cancel'),
        okButtonProps: { status: 'danger' },
        onOk: async () => {
          await repo.runOperation({
            kind: 'branch.delete',
            name: ref.name,
            expectedRef: ref.hash,
            expectedHead: wt.head!,
            ...(force ? { force: true } : {}),
            confirmed: true,
          });
        },
      });
    },
    [wt?.head, repo.runOperation, t]
  );

  const handleDeleteTag = useCallback(
    (ref: GitWorkbenchRef) => {
      Modal.confirm({
        title: t('gitDiff.sidebar.deleteTag'),
        content: t('gitDiff.dialog.confirmDeleteTag', { tag: ref.name }),
        okText: t('common.delete'),
        cancelText: t('common.cancel'),
        okButtonProps: { status: 'danger' },
        onOk: async () => {
          await repo.runOperation({
            kind: 'tag.delete',
            name: ref.name,
            expectedRef: ref.objectHash ?? ref.hash,
            confirmed: true,
          });
        },
      });
    },
    [repo.runOperation, t]
  );

  const pushAfterCommitIfRequested = useCallback(
    async (pushAfter: boolean, newHead: string) => {
      if (!pushAfter) return;
      const target = defaultTarget(wt, repo.remotes);
      if (!target || !wt?.branch || !scope) {
        Message.warning(t('gitDiff.commitBox.committedOnly'));
        return;
      }
      try {
        if (newHead) {
          const outcome = await repo.runOperation(
            {
              kind: 'push',
              remote: target.remote,
              branch: wt.branch,
              remoteBranch: target.remoteBranch,
              setUpstream: !target.hasUpstream,
              expectedHead: newHead,
              confirmed: true,
            },
            { cancellable: true }
          );
          if (outcome.state === 'complete') {
            Message.success(t('gitDiff.commitBox.pushed', { target: `${target.remote}/${target.remoteBranch}` }));
            return;
          }
        }
      } catch (error) {
        Message.error(error instanceof Error ? error.message : String(error));
      }
      Modal.confirm({
        title: t('gitDiff.commitBox.committedOnly'),
        content: t('gitDiff.commitBox.retryHint'),
        okText: t('conversation.explorer.scm.commit.retryPush'),
        cancelText: t('common.cancel'),
        onOk: () => setSyncMode('push'),
      });
    },
    [wt, repo.remotes, scope, repo.runOperation, t]
  );

  const handleDirectSelectiveCommit = useCallback(
    async (message: string, files: GitSelectiveCommitFile[], amend: boolean, pushAfter: boolean) => {
      const hash = await repo.selectiveCommitWorkingTree(message, files, amend);
      await pushAfterCommitIfRequested(pushAfter, hash);
    },
    [repo.selectiveCommitWorkingTree, pushAfterCommitIfRequested]
  );

  const handleStandardCommit = useCallback(
    async (message: string, amend: boolean, pushAfter: boolean) => {
      const hash = await repo.commitWorkingTree(message, amend);
      await pushAfterCommitIfRequested(pushAfter, hash);
    },
    [repo.commitWorkingTree, pushAfterCommitIfRequested]
  );

  const handlePopLatestStash = useCallback(() => {
    const top = repo.stashes[0];
    if (!top || !wt?.head) return;
    Modal.confirm({
      title: t('gitDiff.stashes.pop'),
      content: `${top.ref} · ${top.subject}`,
      okText: t('common.confirm'),
      cancelText: t('common.cancel'),
      onOk: async () => {
        const outcome = await repo.runOperation({
          kind: 'stash.pop',
          ref: top.ref,
          expectedRef: top.hash,
          expectedHead: wt.head!,
          confirmed: true,
        });
        if (outcome.state === 'conflict') setActiveView('changes');
      },
    });
  }, [repo.stashes, wt?.head, repo.runOperation, t]);

  const handleContinueOrAbort = useCallback(
    (kind: 'history.continue' | 'history.abort') => {
      const op = wt?.operation;
      if (!wt?.head || !op || op === 'bisect') return;
      Modal.confirm({
        title: t(kind === 'history.abort' ? 'gitDiff.conflict.abort' : 'gitDiff.conflict.continue'),
        content: t(kind === 'history.abort' ? 'gitDiff.conflict.confirmAbort' : 'gitDiff.conflict.confirmContinue', {
          operation: op,
        }),
        okText: t('common.confirm'),
        cancelText: t('common.cancel'),
        okButtonProps: kind === 'history.abort' ? { status: 'danger' } : undefined,
        onOk: async () => {
          await repo.runOperation({
            kind,
            operation: op,
            expectedHead: wt.head!,
            expectedBranch: wt.branch,
            confirmed: true,
          });
        },
      });
    },
    [wt?.operation, wt?.head, wt?.branch, repo.runOperation, t]
  );

  if (!desktop) {
    return (
      <div className={styles.emptyState}>
        <Alert type='info' content={t('gitDiff.desktopOnly')} />
      </div>
    );
  }

  if (scm.loadState === 'loading' && repositories.length === 0) {
    return (
      <div className={styles.emptyState}>
        <Spin />
      </div>
    );
  }

  if (!repository || !scope) {
    return (
      <div className={styles.emptyState} data-testid='gitdiff-no-repo'>
        <Empty description={t('conversation.explorer.scm.notARepository')} />
      </div>
    );
  }

  const isDirtyFile = (filePath: string): boolean =>
    Boolean(
      wt?.unstaged.some((f) => f.path === filePath) ||
      wt?.staged.some((f) => f.path === filePath) ||
      wt?.conflicted.some((f) => f.path === filePath)
    );

  return (
    <div className={styles.workbench} data-testid='gitdiff-workbench'>
      <TopBar
        repositories={repositories}
        selectedRepoId={repository.repo_id}
        onSelectRepo={handleSelectRepo}
        scope={scope}
        activeView={activeView}
        onSelectView={(v) => setActiveView(v)}
        workingTree={wt}
        refs={repo.refs}
        remotes={repo.remotes}
        worktrees={repo.worktrees}
        changesCount={uniqueChangePathsCount}
        conflictCount={conflictCount}
        stashCount={repo.stashes.length}
        activeRefFilter={activeRefFilter}
        compareBaseRef={compareBaseRef}
        externalDiffCode={repo.externalDiffCode}
        busy={repo.busy}
        progress={repo.progress}
        lastOutcome={repo.lastOutcome}
        searchActive={searchVisible}
        revision={repo.revision}
        onSelectRefFilter={(refName) => {
          setHighlightCommitHash(undefined);
          setActiveRefFilter(refName);
        }}
        onSelectCompareBase={setCompareBaseRef}
        onCheckoutBranch={requestCheckout}
        onCheckoutRemote={handleCheckoutRemote}
        onMergeBranch={handleMergeBranch}
        onRebaseOnto={handleRebaseOnto}
        onSetUpstream={(ref) => setDialog({ kind: 'setUpstream', ref })}
        onRenameBranch={(ref) => setDialog({ kind: 'renameBranch', ref })}
        onDeleteBranch={handleDeleteBranch}
        onCreateBranchFrom={(startPoint) => setDialog({ kind: 'createBranch', startPoint })}
        onOpenCreateBranch={() => wt?.head && setDialog({ kind: 'createBranch', startPoint: wt.branch ?? wt.head })}
        onOpenCreateTag={() => wt?.head && setDialog({ kind: 'createTag', target: wt.head })}
        onPushTag={(ref) => setDialog({ kind: 'pushTag', ref })}
        onDeleteTag={handleDeleteTag}
        onOpenFetch={() => setSyncMode('fetch')}
        onOpenPull={() => setSyncMode('pull')}
        onOpenPush={() => setSyncMode('push')}
        onCancelOperation={() => void repo.cancelActiveOperation()}
        onOpenSaveStash={() => setDialog({ kind: 'saveStash' })}
        onPopLatestStash={handlePopLatestStash}
        onUndoLastAction={() => void handleUndo()}
        onOpenExternalDiffCode={() => void handleOpenExternalDiffCode()}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onToggleSearch={() => {
          setSearchVisible((v) => !v);
          setActiveView('commits');
        }}
        onRefresh={() => void repo.refresh()}
        onContinueOperation={() => handleContinueOrAbort('history.continue')}
        onAbortOperation={() => handleContinueOrAbort('history.abort')}
        onOpenConflicts={() => setActiveView('changes')}
        onClearOutcome={repo.clearOutcome}
      />

      <div className={styles.body}>
        <main className={styles.main}>
          {activeView === 'changes' && (
            <ChangesView
              key={repository.repo_id}
              canPush={Boolean(defaultTarget(wt, repo.remotes))}
              onJumpConsumed={() => setWorkingFocusFile(undefined)}
              scope={scope}
              repoId={repository.repo_id}
              repoPath={repositoryPath}
              conversationId={conversationId}
              workingTree={wt}
              compareBaseRef={compareBaseRef}
              revision={repo.revision}
              busy={repo.busy}
              initialFilePath={workingFocusFile}
              initialCommitMode={commitModeTarget?.mode}
              commitModeNonce={commitModeTarget?.nonce}
              focusCommitNonce={focusCommitNonce}
              onStage={repo.stageFiles}
              onUnstage={repo.unstageFiles}
              onDiscard={repo.discardFiles}
              onApplyHunk={repo.applyHunk}
              onDirectSelectiveCommit={handleDirectSelectiveCommit}
              onStandardCommit={handleStandardCommit}
              onWriteWorkingFile={repo.writeWorkingFile}
              onRefresh={repo.refresh}
              onInspectFile={openFileInspector}
            />
          )}

          {activeView === 'commits' && (
            <CommitsView
              scope={scope}
              revision={repo.revision}
              head={wt?.head ?? null}
              branch={wt?.branch ?? null}
              workingChangesCount={uniqueChangePathsCount}
              conflictCount={conflictCount}
              canRewrite={gitRuntime?.capabilities?.memoryHistoryEdit ?? true}
              searchVisible={searchVisible}
              activeRef={activeRefFilter}
              initialPathFilter={pathFilter}
              highlightCommitHash={highlightCommitHash}
              onClearRef={() => setActiveRefFilter(undefined)}
              onOpenWorkingCopy={() => setActiveView('changes')}
              onInspectFile={openFileInspector}
              onOpenCreateBranch={(target) => setDialog({ kind: 'createBranch', startPoint: target })}
              onOpenCreateTag={(target) => setDialog({ kind: 'createTag', target })}
              onOpenReset={(commit) => setDialog({ kind: 'reset', target: commit.hash, subject: commit.subject })}
              onOpenReword={(commit) =>
                setDialog({ kind: 'reword', hash: commit.hash, initialMessage: commit.subject })
              }
              onRunCommitOperation={async (kind, commit: GitHistoryCommit) => {
                if (!wt?.head || !wt.branch) return;
                const outcome =
                  kind === 'cherry-pick' || kind === 'revert'
                    ? await repo.runOperation({
                        kind,
                        target: commit.hash,
                        expectedHead: wt.head,
                        expectedBranch: wt.branch,
                        confirmed: true,
                      })
                    : kind === 'history.drop'
                      ? await repo.runOperation({
                          kind,
                          commits: [commit.hash],
                          expectedHead: wt.head,
                          expectedBranch: wt.branch,
                          confirmed: true,
                        })
                      : await repo.runOperation({
                          kind,
                          commits: [commit.hash, commit.parents[0]].filter(Boolean),
                          expectedHead: wt.head,
                          expectedBranch: wt.branch,
                          confirmed: true,
                        });
                if (outcome.state === 'conflict') setActiveView('changes');
              }}
            />
          )}

          {activeView === 'stashes' && (
            <StashesView
              scope={scope}
              stashes={repo.stashes}
              busy={repo.busy}
              onOpenSaveStash={() => setDialog({ kind: 'saveStash' })}
              onApplyStash={async (stash: GitStash) => {
                if (!wt?.head) return;
                const outcome = await repo.runOperation({
                  kind: 'stash.apply',
                  ref: stash.ref,
                  expectedRef: stash.hash,
                  expectedHead: wt.head,
                });
                if (outcome.state === 'conflict') setActiveView('changes');
              }}
              onPopStash={async (stash: GitStash) => {
                if (!wt?.head) return;
                const outcome = await repo.runOperation({
                  kind: 'stash.pop',
                  ref: stash.ref,
                  expectedRef: stash.hash,
                  expectedHead: wt.head,
                  confirmed: true,
                });
                if (outcome.state === 'conflict') setActiveView('changes');
              }}
              onDropStash={async (stash: GitStash) => {
                await repo.runOperation({
                  kind: 'stash.drop',
                  ref: stash.ref,
                  expectedRef: stash.hash,
                  confirmed: true,
                });
              }}
            />
          )}

          {activeView === 'fileInspector' && inspector && (
            <FileInspectorView
              scope={scope}
              filePath={inspector.filePath}
              mode={inspector.mode}
              isDirty={isDirtyFile(inspector.filePath)}
              onModeChange={(mode) => setInspector((prev) => (prev ? { ...prev, mode } : null))}
              onBack={() => setActiveView(previousView)}
              onLocateCommit={handleLocateCommit}
              onOpenWorkingDiff={(filePath) => {
                setCompareBaseRef(null);
                setWorkingFocusFile(filePath);
                setActiveView('changes');
              }}
            />
          )}
        </main>
      </div>

      <RemoteSyncDialog
        mode={syncMode}
        busy={repo.busy}
        workingTree={wt}
        hasLocalChanges={hasLocalChanges}
        remotes={repo.remotes}
        refs={repo.refs}
        onClose={() => setSyncMode(null)}
        onFetch={async (remote, options) => {
          await repo.runOperation(
            {
              kind: 'fetch',
              remote,
              ...(options.allRemotes ? { allRemotes: true } : {}),
              ...(options.noTags ? { noTags: true } : {}),
              ...(options.prune ? { prune: true } : {}),
            },
            { cancellable: true }
          );
        }}
        onPull={async (remote, remoteBranch, strategy: GitPullStrategy, autoStash) => {
          if (!wt?.branch || !wt.head) return;
          const outcome = await repo.runOperation(
            {
              kind: 'pull',
              remote,
              branch: wt.branch,
              remoteBranch,
              expectedHead: wt.head,
              strategy,
              ...(autoStash ? { autoStash: true } : {}),
            },
            { cancellable: true }
          );
          if (outcome.state === 'conflict') setActiveView('changes');
        }}
        onPush={async (remote, remoteBranch, options) => {
          if (!wt?.branch || !wt.head) return;
          await repo.runOperation(
            {
              kind: 'push',
              remote,
              branch: wt.branch,
              remoteBranch,
              ...(options.setUpstream ? { setUpstream: true } : {}),
              ...(options.pushTags ? { pushTags: true } : {}),
              ...(options.noVerify ? { noVerify: true } : {}),
              ...(options.forceWithLease ? { forceWithLease: options.forceWithLease } : {}),
              expectedHead: wt.head,
              confirmed: true,
            },
            { cancellable: true }
          );
        }}
      />

      <ActionDialogs
        dialog={dialog}
        busy={repo.busy}
        remotes={repo.remotes}
        refs={repo.refs}
        hasLocalChanges={hasLocalChanges}
        onClose={() => setDialog(null)}
        onCreateBranch={async (name, startPoint, options) => {
          if (!wt?.head) return;
          const res = await repo.runOperation({
            kind: 'branch.create',
            name,
            startPoint,
            ...(options.upstream ? { upstream: options.upstream } : {}),
            expectedHead: wt.head,
          });
          if (res.state === 'complete' && options.checkoutAfter) {
            const switched = await repo.runOperation({
              kind: 'branch.switch',
              name,
              ...(options.autoStash ? { autoStash: true } : {}),
              expectedHead: wt.head,
            });
            if (switched.state === 'conflict') setActiveView('changes');
          }
        }}
        onCheckout={async (name, autoStash) => {
          if (!wt?.head) return;
          const outcome = await repo.runOperation({
            kind: 'branch.switch',
            name,
            ...(autoStash ? { autoStash: true } : {}),
            expectedHead: wt.head,
          });
          if (outcome.state === 'conflict') setActiveView('changes');
        }}
        onSetUpstream={async (ref, upstream) => {
          await repo.runOperation({
            kind: 'branch.setUpstream',
            name: ref.name,
            upstream,
            expectedRef: ref.hash,
          });
        }}
        onRenameBranch={async (ref, newName) => {
          if (!wt?.head) return;
          await repo.runOperation({
            kind: 'branch.rename',
            name: ref.name,
            newName,
            expectedRef: ref.hash,
            expectedHead: wt.head,
            confirmed: true,
          });
        }}
        onCreateTag={async (name, target, options) => {
          const res = await repo.runOperation({
            kind: 'tag.create',
            name,
            target,
            ...(options.message ? { message: options.message } : {}),
          });
          if (res.state === 'complete' && options.pushTo) {
            const freshRefs = await gitWorkbench.refs.invoke({ scope });
            const created = freshRefs.find((r) => r.type === 'tag' && r.name === name);
            const expectedRef = created?.objectHash ?? created?.hash;
            if (expectedRef) {
              await repo.runOperation(
                { kind: 'tag.push', name, remote: options.pushTo, expectedRef },
                { cancellable: true }
              );
            }
          }
        }}
        onPushTag={async (ref, remote) => {
          await repo.runOperation(
            { kind: 'tag.push', name: ref.name, remote, expectedRef: ref.objectHash ?? ref.hash },
            { cancellable: true }
          );
        }}
        onSaveStash={async (message, includeUntracked) => {
          if (!wt?.head) return;
          const res = await repo.runOperation({
            kind: 'stash.save',
            message,
            includeUntracked,
            expectedHead: wt.head,
          });
          if (res.state === 'complete') Message.success(t('gitDiff.stashes.saved'));
        }}
        onReset={async (target, mode: GitResetMode) => {
          if (!wt?.head) return;
          await repo.runOperation({
            kind: 'reset',
            target,
            mode,
            expectedHead: wt.head,
            expectedBranch: wt.branch,
            confirmed: true,
          });
        }}
        onReword={async (hash, message) => {
          if (!wt?.head || !wt.branch) return;
          await repo.runOperation({
            kind: 'history.reword',
            commit: hash,
            message,
            expectedHead: wt.head,
            expectedBranch: wt.branch,
            confirmed: true,
          });
        }}
      />

      <ShortcutModal visible={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
};
