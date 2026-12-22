/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Input,
  Message,
  Modal,
  Select,
  Spin,
  Tag,
  Tooltip,
} from '@arco-design/web-react';
import {
  BranchTwo,
  Caution,
  Download,
  FullScreen,
  History,
  LinkOut,
  Refresh,
  ShieldCheck,
  Undo,
  Upload,
} from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import type { GitWorkingFile } from '@/common/types/sourceControl/workingTreeTypes';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { usePreviewContext } from '@renderer/pages/conversation/Preview';
import { openScmProject, setSelectedRepo, useScm } from '@renderer/pages/conversation/SourceControl/scmStore';
import { initScmRuntime } from '@renderer/pages/conversation/SourceControl/scmTransport';
import { setScmSelectedRepo, useScmUi } from '@renderer/pages/conversation/SourceControl/scmUiStore';
import { PanelNotice } from '@renderer/pages/conversation/SourceControl/ScmNotices';
import { mergeDirectWorkingChanges } from '../components/ChangesTree/treeModel';
import { requestGitDiffNavigation, useGitDiffRepo } from '../store';
import { defaultRemoteName, defaultTarget } from './remoteTarget';

const EMPTY_WORKING_FILES: GitWorkingFile[] = [];

export type CompactGitPanelProps = {
  projectId: string;
  repoPaths?: Record<string, string>;
  conversationId?: string | null;
};

/**
 * DiffCode-style compact sidebar panel inside standalone single-conversation pages (`/conversation/:id`).
 * Supports non-locking tick-to-commit (`GIT_INDEX_FILE`), `+add/-del` numstat badges, 1-click Undo,
 * 1-click "Full Diff View" maximized Preview tab, and 1-click "Open in DiffCode".
 */
export const CompactGitPanel: React.FC<CompactGitPanelProps> = ({ projectId, repoPaths = {}, conversationId }) => {
  const { t } = useTranslation();
  const desktop = isElectronDesktop();
  const scm = useScm();
  const ui = useScmUi();
  const { openPreview, isMaximized, toggleMaximized } = usePreviewContext();

  const [commitMessage, setCommitMessage] = useState('');
  const [committing, setCommitting] = useState(false);
  const [checkedPaths, setCheckedPaths] = useState<Set<string>>(() => new Set());
  const untickedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    initScmRuntime();
    void openScmProject(projectId);
  }, [projectId]);

  const repositories = useMemo(
    () => (scm.projectId === projectId ? scm.repositories.filter((r) => r.provider_id === 'git') : []),
    [scm.projectId, scm.repositories, projectId]
  );

  const selectedRepoId = scm.selectedRepoId ?? (ui.projectId === projectId ? ui.selectedRepoId : null);
  const repository = repositories.find((r) => r.repo_id === selectedRepoId) ?? repositories[0];

  const scope = useMemo(
    () =>
      repository ? { projectId, peId: repository.root.pe_id, relativePath: repository.root.relative_path } : undefined,
    [projectId, repository?.root.pe_id, repository?.root.relative_path]
  );

  const repo = useGitDiffRepo(
    desktop ? scope : undefined,
    repository?.repo_id,
    repository ? scm.statuses[repository.repo_id]?.seq : undefined
  );

  const wt = repo.workingTree;
  const unstaged = wt?.unstaged ?? EMPTY_WORKING_FILES;
  const staged = wt?.staged ?? EMPTY_WORKING_FILES;
  const conflicted = wt?.conflicted ?? EMPTY_WORKING_FILES;
  const directEntries = useMemo(() => mergeDirectWorkingChanges(staged, unstaged), [staged, unstaged]);

  useEffect(() => {
    const active = new Set(directEntries.map((e) => e.path));
    for (const p of untickedRef.current) {
      if (!active.has(p)) untickedRef.current.delete(p);
    }
    setCheckedPaths((prev) => {
      const next = new Set<string>();
      for (const p of active) {
        if (prev.has(p) || !untickedRef.current.has(p)) next.add(p);
      }
      if (next.size === prev.size && [...next].every((p) => prev.has(p))) {
        return prev;
      }
      return next;
    });
  }, [directEntries]);

  const openMaximizedWorkbench = (
    initialView: 'commits' | 'changes' | 'stashes' = 'changes',
    options?: { filePath?: string; commitMode?: 'standard' | 'woody' }
  ) => {
    if (!repository) return;
    if (options?.filePath) {
      requestGitDiffNavigation({
        projectId,
        repoId: repository.repo_id,
        peId: repository.root.pe_id,
        kind: 'fileDiff',
        filePath: options.filePath,
      });
    } else {
      requestGitDiffNavigation({
        projectId,
        repoId: repository.repo_id,
        kind: 'openView',
        view: initialView,
        commitMode: options?.commitMode,
      });
    }
    const label = repository.pe_name || repository.label;
    openPreview(JSON.stringify({ projectId, repoPaths, conversationId }), 'source-git', {
      title: `Git Diff · ${label}`,
      file_name: `Git Diff · ${label}`,
      sourceGit: { projectId, repoPaths, conversationId, defaultView: initialView },
    });
    if (!isMaximized) toggleMaximized();
  };

  const handleOpenExternal = async () => {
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
  };

  if (scm.loadState === 'loading' && repositories.length === 0) {
    return (
      <div className='h-full flex items-center justify-center'>
        <Spin />
      </div>
    );
  }

  if (scm.loadState === 'error') {
    return (
      <PanelNotice
        text={t('conversation.explorer.scm.loadFailed')}
        details={
          scm.error ? [{ label: t('conversation.explorer.scm.diagnostics.backendReason'), values: [scm.error] }] : []
        }
      />
    );
  }

  if (repositories.length === 0 || !repository) {
    const checked = [...new Set(Object.values(repoPaths).filter(Boolean))];
    return (
      <PanelNotice
        text={t(
          scm.discoveryFailures.length
            ? 'conversation.explorer.scm.openFailed'
            : 'conversation.explorer.scm.notARepository'
        )}
        details={
          checked.length ? [{ label: t('conversation.explorer.scm.diagnostics.checkedFolders'), values: checked }] : []
        }
      />
    );
  }

  const localBranches = repo.refs.filter((r) => r.type === 'local');
  const defaultRemote = defaultRemoteName(repo.remotes);
  const syncTarget = defaultTarget(wt, repo.remotes);
  const syncTargetLabel = syncTarget ? `${syncTarget.remote}/${syncTarget.remoteBranch}` : '';
  const pullTooltip = syncTarget
    ? t('gitDiff.compact.pullTarget', { target: syncTargetLabel })
    : t('gitDiff.toolbar.pull');
  const pushTooltip = syncTarget
    ? t('gitDiff.compact.pushTarget', { target: syncTargetLabel })
    : t('gitDiff.toolbar.push');

  const selectedEntries = directEntries.filter((e) => checkedPaths.has(e.path));

  const handleQuickCommit = async () => {
    if (!commitMessage.trim() || selectedEntries.length === 0 || wt?.operation || conflicted.length) return;
    setCommitting(true);
    try {
      await repo.selectiveCommitWorkingTree(
        commitMessage.trim(),
        selectedEntries.map((entry) => ({
          path: entry.path,
          ...(entry.oldPath ? { oldPath: entry.oldPath } : {}),
          ...(entry.status === 'D' ? { deleted: true } : {}),
        })),
        false
      );
      setCommitMessage('');
      Message.success(t('gitDiff.commitBox.committed'));
    } catch (error) {
      Message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className='h-full flex flex-col min-h-0 bg-1' data-testid='gitdiff-compact-panel'>
      <div className='shrink-0 flex flex-col gap-6px px-10px py-8px border-b border-solid border-[var(--border-base)] bg-2'>
        <div className='flex items-center justify-between gap-6px'>
          {repositories.length > 1 ? (
            <Select
              size='mini'
              className='flex-1 min-w-0'
              value={repository.repo_id}
              onChange={(id) => {
                setScmSelectedRepo(id);
                setSelectedRepo(id);
              }}
              options={repositories.map((r) => ({ label: r.pe_name || r.label, value: r.repo_id }))}
            />
          ) : (
            <span className='text-12px font-600 text-t-primary truncate'>{repository.pe_name || repository.label}</span>
          )}
          {desktop && (
            <div className='flex items-center gap-4px shrink-0'>
              <Tooltip content={t('gitDiff.toolbar.openExternalDiffCodeTip')} mini>
                <Button
                  size='mini'
                  type='text'
                  icon={<LinkOut size='12' />}
                  aria-label={t('gitDiff.toolbar.openExternalDiffCode')}
                  data-testid='gitdiff-compact-open-external'
                  onClick={() => void handleOpenExternal()}
                />
              </Tooltip>
              <Tooltip content={t('gitDiff.compact.expandTip')} mini>
                <Button
                  size='mini'
                  type='primary'
                  icon={<FullScreen size='12' />}
                  data-testid='gitdiff-expand-full'
                  onClick={() => openMaximizedWorkbench('changes')}
                >
                  {t('gitDiff.compact.expandFull')}
                </Button>
              </Tooltip>
            </div>
          )}
        </div>

        {desktop && (
          <div className='flex items-center gap-4px'>
            <Select
              size='mini'
              className='flex-1 min-w-0'
              prefix={<BranchTwo size='12' />}
              value={wt?.branch ?? undefined}
              placeholder={wt?.detached ? wt.head?.slice(0, 7) : t('gitDiff.compact.branch')}
              disabled={repo.busy || localBranches.length === 0}
              onChange={(branchName) => {
                if (!wt?.head || branchName === wt.branch) return;
                void repo.runOperation({ kind: 'branch.switch', name: branchName, expectedHead: wt.head });
              }}
              options={localBranches.map((b) => ({ label: b.name, value: b.name }))}
            />
            <Tooltip content={t('gitDiff.toolbar.fetch')} mini>
              <Button
                size='mini'
                type='text'
                disabled={repo.busy || !defaultRemote}
                icon={<Download size='13' />}
                aria-label={t('gitDiff.toolbar.fetch')}
                onClick={() =>
                  defaultRemote &&
                  void repo.runOperation({ kind: 'fetch', remote: defaultRemote }, { cancellable: true })
                }
              />
            </Tooltip>
            <Tooltip content={pullTooltip} mini>
              <Button
                size='mini'
                type='text'
                disabled={repo.busy || !syncTarget || !wt?.branch || !wt?.head}
                icon={<Refresh size='13' />}
                aria-label={t('gitDiff.toolbar.pull')}
                onClick={() =>
                  syncTarget &&
                  wt?.branch &&
                  wt?.head &&
                  void repo.runOperation(
                    {
                      kind: 'pull',
                      remote: syncTarget.remote,
                      branch: wt.branch,
                      remoteBranch: syncTarget.remoteBranch,
                      expectedHead: wt.head,
                    },
                    { cancellable: true }
                  )
                }
              />
            </Tooltip>
            <Tooltip content={pushTooltip} mini>
              <Button
                size='mini'
                type='text'
                disabled={repo.busy || !syncTarget || !wt?.branch || !wt?.head}
                icon={<Upload size='13' />}
                aria-label={t('gitDiff.toolbar.push')}
                onClick={() =>
                  syncTarget &&
                  wt?.branch &&
                  wt?.head &&
                  void repo.runOperation(
                    {
                      kind: 'push',
                      remote: syncTarget.remote,
                      branch: wt.branch,
                      remoteBranch: syncTarget.remoteBranch,
                      setUpstream: !syncTarget.hasUpstream,
                      expectedHead: wt.head,
                      confirmed: true,
                    },
                    { cancellable: true }
                  )
                }
              />
            </Tooltip>
            {wt?.canUndo && (
              <Tooltip content={t('gitDiff.toolbar.undoTip', { label: wt.canUndo.label })} mini>
                <Button
                  size='mini'
                  type='text'
                  disabled={repo.busy}
                  icon={<Undo size='13' />}
                  aria-label={t('gitDiff.toolbar.undo')}
                  onClick={() =>
                    void repo
                      .undoLastAction()
                      .catch((error: unknown) => Message.error(error instanceof Error ? error.message : String(error)))
                  }
                />
              </Tooltip>
            )}
          </div>
        )}
      </div>

      {!desktop ? (
        <div className='p-12px'>
          <Alert type='info' content={t('gitDiff.desktopOnly')} />
        </div>
      ) : (
        <>
          {conflicted.length > 0 && (
            <div className='px-10px py-6px border-b border-solid border-[var(--border-base)] flex items-center justify-between gap-6px'>
              <span className='text-12px text-danger flex items-center gap-4px'>
                <Caution size='13' />
                {t('gitDiff.conflict.unresolvedOnly', { count: conflicted.length })}
              </span>
              <Button size='mini' status='warning' onClick={() => openMaximizedWorkbench('changes')}>
                {t('gitDiff.conflict.resolveNow')}
              </Button>
            </div>
          )}

          {/* Direct Tick-to-Commit Quick Box */}
          <div className='shrink-0 p-10px border-b border-solid border-[var(--border-base)] flex flex-col gap-6px'>
            <Input.TextArea
              rows={2}
              value={commitMessage}
              disabled={repo.busy || committing}
              placeholder={t('gitDiff.commitBox.messagePlaceholder')}
              onChange={setCommitMessage}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleQuickCommit();
                }
              }}
            />
            <div className='flex items-center justify-between gap-4px flex-wrap'>
              <div className='flex items-center gap-2px'>
                <Tooltip content={t('gitDiff.sidebar.commits')} mini>
                  <Button
                    size='mini'
                    type='text'
                    icon={<History size='12' />}
                    onClick={() => openMaximizedWorkbench('commits')}
                  >
                    {t('gitDiff.sidebar.commits')}
                  </Button>
                </Tooltip>
                <Tooltip content={t('gitDiff.compact.woodyCommitTip')} mini>
                  <Button
                    size='mini'
                    type='text'
                    icon={<ShieldCheck size='12' />}
                    data-testid='gitdiff-compact-woody-commit'
                    onClick={() => openMaximizedWorkbench('changes', { commitMode: 'woody' })}
                  >
                    {t('gitDiff.compact.woodyCommit')}
                  </Button>
                </Tooltip>
              </div>
              <Button
                size='mini'
                type='primary'
                loading={committing}
                disabled={
                  repo.busy ||
                  !!wt?.operation ||
                  conflicted.length > 0 ||
                  !commitMessage.trim() ||
                  selectedEntries.length === 0
                }
                onClick={() => void handleQuickCommit()}
              >
                {t('gitDiff.commitBox.commit')} ({selectedEntries.length})
              </Button>
            </div>
          </div>

          {/* Direct tickable changed files list */}
          <div className='flex-1 min-h-0 overflow-y-auto px-8px py-6px flex flex-col gap-4px'>
            <div className='flex items-center justify-between text-11px font-600 text-t-secondary px-4px'>
              <span className='flex items-center gap-6px'>
                <Checkbox
                  checked={directEntries.length > 0 && selectedEntries.length === directEntries.length}
                  indeterminate={selectedEntries.length > 0 && selectedEntries.length < directEntries.length}
                  disabled={repo.busy || directEntries.length === 0}
                  onChange={(checked) => {
                    if (checked) {
                      untickedRef.current.clear();
                      setCheckedPaths(new Set(directEntries.map((e) => e.path)));
                    } else {
                      for (const e of directEntries) untickedRef.current.add(e.path);
                      setCheckedPaths(new Set());
                    }
                  }}
                />
                <span>
                  {t('gitDiff.workingCopy.changes')} ({selectedEntries.length}/{directEntries.length})
                </span>
              </span>
            </div>

            {directEntries.length === 0 ? (
              <Empty className='py-16px' description={t('gitDiff.compact.cleanTree')} />
            ) : (
              directEntries.map((entry) => {
                const checked = checkedPaths.has(entry.path);
                return (
                  <div
                    key={entry.path}
                    role='button'
                    tabIndex={0}
                    data-testid='gitdiff-compact-changed-file'
                    className='group flex items-center gap-6px px-6px py-3px rd-4px hover:bg-fill-1 text-12px cursor-pointer'
                    onClick={() => openMaximizedWorkbench('changes', { filePath: entry.path })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') openMaximizedWorkbench('changes', { filePath: entry.path });
                    }}
                  >
                    <span className='inline-flex items-center' onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        checked={checked}
                        disabled={repo.busy}
                        onChange={(nextChecked) => {
                          setCheckedPaths((prev) => {
                            const next = new Set(prev);
                            if (nextChecked) {
                              untickedRef.current.delete(entry.path);
                              next.add(entry.path);
                            } else {
                              untickedRef.current.add(entry.path);
                              next.delete(entry.path);
                            }
                            return next;
                          });
                        }}
                      />
                    </span>
                    <Tag
                      size='small'
                      color={
                        entry.status === 'A' || entry.status === '?' ? 'green' : entry.status === 'D' ? 'red' : 'orange'
                      }
                      className='!px-4px !h-16px !leading-16px text-10px font-mono'
                    >
                      {entry.status}
                    </Tag>
                    <span className='flex-1 min-w-0 truncate text-t-primary' title={entry.path}>
                      {entry.path}
                    </span>
                    {entry.additions !== undefined && entry.additions > 0 && (
                      <span className='text-10px font-mono text-success shrink-0'>+{entry.additions}</span>
                    )}
                    {entry.deletions !== undefined && entry.deletions > 0 && (
                      <span className='text-10px font-mono text-danger shrink-0'>-{entry.deletions}</span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
};
