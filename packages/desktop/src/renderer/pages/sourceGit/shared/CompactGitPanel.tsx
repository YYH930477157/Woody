/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Empty, Input, Message, Select, Spin, Tag, Tooltip } from '@arco-design/web-react';
import {
  BranchTwo,
  Caution,
  Download,
  FullScreen,
  History,
  Minus,
  Plus,
  Refresh,
  ShieldCheck,
  Upload,
} from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { usePreviewContext } from '@renderer/pages/conversation/Preview';
import { openScmProject, setSelectedRepo, useScm } from '@renderer/pages/conversation/SourceControl/scmStore';
import { initScmRuntime } from '@renderer/pages/conversation/SourceControl/scmTransport';
import { setScmSelectedRepo, useScmUi } from '@renderer/pages/conversation/SourceControl/scmUiStore';
import { PanelNotice } from '@renderer/pages/conversation/SourceControl/ScmNotices';
import { requestSourceGitNavigation, useSourceGitRepo } from '../store';
import { defaultRemoteName, defaultTarget } from './remoteTarget';

export type CompactGitPanelProps = {
  projectId: string;
  repoPaths?: Record<string, string>;
  conversationId?: string | null;
};

/**
 * Compact SourceGit sidebar panel used inside standalone single-conversation pages (`/conversation/:id`).
 * Provides branch switching, Fetch/Pull/Push, Unstaged/Staged staging, quick commit,
 * and a 1-click "Expand Full SourceGit" button that opens the full SourceGitWorkbench in a maximized Preview tab.
 */
export const CompactGitPanel: React.FC<CompactGitPanelProps> = ({ projectId, repoPaths = {}, conversationId }) => {
  const { t } = useTranslation();
  const desktop = isElectronDesktop();
  const scm = useScm();
  const ui = useScmUi();
  const { openPreview, isMaximized, toggleMaximized } = usePreviewContext();

  const [commitMessage, setCommitMessage] = useState('');
  const [committing, setCommitting] = useState(false);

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

  const repo = useSourceGitRepo(
    desktop ? scope : undefined,
    repository?.repo_id,
    repository ? scm.statuses[repository.repo_id]?.seq : undefined
  );

  const openMaximizedSourceGit = (
    initialView: 'commits' | 'changes' | 'stashes' = 'changes',
    options?: { filePath?: string; commitMode?: 'standard' | 'woody' }
  ) => {
    if (!repository) return;
    if (options?.filePath) {
      requestSourceGitNavigation({
        projectId,
        repoId: repository.repo_id,
        peId: repository.root.pe_id,
        kind: 'fileDiff',
        filePath: options.filePath,
      });
    } else {
      requestSourceGitNavigation({
        projectId,
        repoId: repository.repo_id,
        kind: 'openView',
        view: initialView,
        commitMode: options?.commitMode,
      });
    }
    openPreview(JSON.stringify({ projectId, repoPaths, conversationId }), 'source-git', {
      title: `SourceGit · ${repository.pe_name || repository.label}`,
      file_name: `SourceGit · ${repository.pe_name || repository.label}`,
      sourceGit: { projectId, repoPaths, conversationId, defaultView: initialView },
    });
    if (!isMaximized) toggleMaximized();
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
  const wt = repo.workingTree;
  const syncTarget = defaultTarget(wt, repo.remotes);
  const syncTargetLabel = syncTarget ? `${syncTarget.remote}/${syncTarget.remoteBranch}` : '';
  const pullTooltip = syncTarget
    ? t('sourceGit.compact.pullTarget', { target: syncTargetLabel })
    : t('sourceGit.toolbar.pull');
  const pushTooltip = syncTarget
    ? t('sourceGit.compact.pushTarget', { target: syncTargetLabel })
    : t('sourceGit.toolbar.push');
  const unstaged = wt?.unstaged ?? [];
  const staged = wt?.staged ?? [];
  const conflicted = wt?.conflicted ?? [];

  const handleQuickCommit = async () => {
    if (!commitMessage.trim() || staged.length === 0) return;
    setCommitting(true);
    try {
      await repo.commitWorkingTree(commitMessage.trim(), false);
      setCommitMessage('');
      Message.success(t('sourceGit.commitBox.committed'));
    } catch (error) {
      Message.error(error instanceof Error ? error.message : String(error));
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className='h-full flex flex-col min-h-0 bg-1' data-testid='sourcegit-compact-panel'>
      {/* Header + Expand to Full SourceGit */}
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
            <Tooltip content={t('sourceGit.compact.expandTip')} mini>
              <Button
                size='mini'
                type='primary'
                icon={<FullScreen size='12' />}
                data-testid='sourcegit-expand-full'
                onClick={() => openMaximizedSourceGit('changes')}
              >
                {t('sourceGit.compact.expandFull')}
              </Button>
            </Tooltip>
          )}
        </div>

        {/* Branch switcher + Fetch/Pull/Push */}
        {desktop && (
          <div className='flex items-center gap-4px'>
            <Select
              size='mini'
              className='flex-1 min-w-0'
              prefix={<BranchTwo size='12' />}
              value={wt?.branch ?? undefined}
              placeholder={wt?.detached ? wt.head?.slice(0, 7) : t('sourceGit.compact.branch')}
              disabled={repo.busy || localBranches.length === 0}
              onChange={(branchName) => {
                if (!wt?.head || branchName === wt.branch) return;
                void repo.runOperation({ kind: 'branch.switch', name: branchName, expectedHead: wt.head });
              }}
              options={localBranches.map((b) => ({ label: b.name, value: b.name }))}
            />
            <Tooltip content={t('sourceGit.toolbar.fetch')} mini>
              <Button
                size='mini'
                type='text'
                disabled={repo.busy || !defaultRemote}
                icon={<Download size='13' />}
                aria-label={t('sourceGit.toolbar.fetch')}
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
                aria-label={t('sourceGit.toolbar.pull')}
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
                aria-label={t('sourceGit.toolbar.push')}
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
          </div>
        )}
      </div>

      {!desktop ? (
        <div className='p-12px'>
          <Alert type='info' content={t('sourceGit.desktopOnly')} />
        </div>
      ) : (
        <>
          {conflicted.length > 0 && (
            <div className='px-10px py-6px border-b border-solid border-[var(--border-base)] flex items-center justify-between gap-6px'>
              <span className='text-12px text-danger flex items-center gap-4px'>
                <Caution size='13' />
                {t('sourceGit.conflict.unresolvedOnly', { count: conflicted.length })}
              </span>
              <Button size='mini' status='warning' onClick={() => openMaximizedSourceGit('changes')}>
                {t('sourceGit.conflict.resolveNow')}
              </Button>
            </div>
          )}

          {/* Quick commit input */}
          <div className='shrink-0 p-10px border-b border-solid border-[var(--border-base)] flex flex-col gap-6px'>
            <Input.TextArea
              autoSize={{ minRows: 2, maxRows: 4 }}
              value={commitMessage}
              disabled={repo.busy || committing}
              placeholder={t('sourceGit.commitBox.messagePlaceholder')}
              onChange={setCommitMessage}
            />
            <div className='flex items-center justify-between gap-4px flex-wrap'>
              <div className='flex items-center gap-2px'>
                <Tooltip content={t('sourceGit.sidebar.commits')} mini>
                  <Button
                    size='mini'
                    type='text'
                    icon={<History size='12' />}
                    onClick={() => openMaximizedSourceGit('commits')}
                  >
                    {t('sourceGit.sidebar.commits')}
                  </Button>
                </Tooltip>
                <Tooltip content={t('sourceGit.compact.woodyCommitTip')} mini>
                  <Button
                    size='mini'
                    type='text'
                    icon={<ShieldCheck size='12' />}
                    data-testid='sourcegit-compact-woody-commit'
                    onClick={() => openMaximizedSourceGit('changes', { commitMode: 'woody' })}
                  >
                    {t('sourceGit.compact.woodyCommit')}
                  </Button>
                </Tooltip>
              </div>
              <Button
                size='mini'
                type='primary'
                loading={committing}
                disabled={repo.busy || !commitMessage.trim() || staged.length === 0}
                onClick={() => void handleQuickCommit()}
              >
                {t('sourceGit.commitBox.commit')} ({staged.length})
              </Button>
            </div>
          </div>

          {/* Unstaged & Staged compact lists */}
          <div className='flex-1 min-h-0 overflow-y-auto px-8px py-6px flex flex-col gap-10px'>
            <section className='flex flex-col gap-4px'>
              <div className='flex items-center justify-between text-11px font-600 text-t-secondary px-4px'>
                <span>
                  {t('sourceGit.workingCopy.staged')} ({staged.length})
                </span>
                {staged.length > 0 && (
                  <Button
                    size='mini'
                    type='text'
                    disabled={repo.busy}
                    icon={<Minus size='12' />}
                    onClick={() => void repo.unstageFiles(staged.map((f) => f.path))}
                  />
                )}
              </div>
              {staged.map((file) => (
                <div
                  key={`s:${file.path}`}
                  role='button'
                  tabIndex={0}
                  data-testid='sourcegit-compact-staged-file'
                  className='group flex items-center gap-6px px-6px py-3px rd-4px hover:bg-fill-1 text-12px cursor-pointer'
                  onClick={() => openMaximizedSourceGit('changes', { filePath: file.path })}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') openMaximizedSourceGit('changes', { filePath: file.path });
                  }}
                >
                  <Tag size='small' color='green' className='!px-4px !h-16px !leading-16px text-10px'>
                    {file.indexStatus}
                  </Tag>
                  <span className='flex-1 min-w-0 truncate text-t-primary' title={file.path}>
                    {file.path}
                  </span>
                  <Button
                    size='mini'
                    type='text'
                    disabled={repo.busy}
                    className='!w-18px !h-18px !p-0 opacity-0 group-hover:opacity-100'
                    icon={<Minus size='11' />}
                    aria-label={t('sourceGit.workingCopy.unstageFile')}
                    onClick={(event) => {
                      event.stopPropagation();
                      void repo.unstageFiles([file.path]);
                    }}
                  />
                </div>
              ))}
            </section>

            <section className='flex flex-col gap-4px'>
              <div className='flex items-center justify-between text-11px font-600 text-t-secondary px-4px'>
                <span>
                  {t('sourceGit.workingCopy.unstaged')} ({unstaged.length})
                </span>
                {unstaged.length > 0 && (
                  <Button
                    size='mini'
                    type='text'
                    disabled={repo.busy}
                    icon={<Plus size='12' />}
                    onClick={() => void repo.stageFiles(unstaged.map((f) => f.path))}
                  />
                )}
              </div>
              {unstaged.length === 0 && staged.length === 0 ? (
                <Empty className='py-16px' description={t('sourceGit.compact.cleanTree')} />
              ) : (
                unstaged.map((file) => (
                  <div
                    key={`u:${file.path}`}
                    role='button'
                    tabIndex={0}
                    data-testid='sourcegit-compact-unstaged-file'
                    className='group flex items-center gap-6px px-6px py-3px rd-4px hover:bg-fill-1 text-12px cursor-pointer'
                    onClick={() => openMaximizedSourceGit('changes', { filePath: file.path })}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') openMaximizedSourceGit('changes', { filePath: file.path });
                    }}
                  >
                    <Tag size='small' color='orange' className='!px-4px !h-16px !leading-16px text-10px'>
                      {file.worktreeStatus}
                    </Tag>
                    <span className='flex-1 min-w-0 truncate text-t-primary' title={file.path}>
                      {file.path}
                    </span>
                    <Button
                      size='mini'
                      type='text'
                      disabled={repo.busy}
                      className='!w-18px !h-18px !p-0 opacity-0 group-hover:opacity-100'
                      icon={<Plus size='11' />}
                      aria-label={t('sourceGit.workingCopy.stageFile')}
                      onClick={(event) => {
                        event.stopPropagation();
                        void repo.stageFiles([file.path]);
                      }}
                    />
                  </div>
                ))
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
};
