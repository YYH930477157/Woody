/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Alert, Button, Dropdown, Menu, Progress, Select, Tag, Tooltip } from '@arco-design/web-react';
import {
  Archive,
  BranchTwo,
  Close,
  Download,
  ExpandLeft,
  ExpandRight,
  GitMerge,
  Refresh,
  Search,
  TagIcon,
  Undo,
  Upload,
} from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import type {
  GitOperationOutcome,
  GitOperationProgress,
  GitPullStrategy,
  GitRemote,
} from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type { GitWorkingTreeStatus } from '@/common/types/sourceControl/workingTreeTypes';
import type { ScmRepository } from '@renderer/pages/conversation/SourceControl/scmModel';
import { TeamWorktreeBar } from '@renderer/pages/conversation/SourceControl/Workbench/Operations/TeamWorktreeBar';
import { outcomeText } from '@renderer/pages/conversation/SourceControl/Workbench/operationOutcome';

export type RepoToolbarProps = {
  repositories: ScmRepository[];
  selectedRepoId: string | null;
  onSelectRepo: (repoId: string) => void;
  scope?: GitWorkbenchScope;
  workingTree: GitWorkingTreeStatus | null;
  remotes: GitRemote[];
  stashCount: number;
  busy: boolean;
  progress: GitOperationProgress | null;
  lastOutcome: GitOperationOutcome | null;
  searchActive: boolean;
  sidebarCollapsed: boolean;
  revision: number;
  onToggleSidebar: () => void;
  onFetch: (remote: string) => void;
  onPull: (remote: string, strategy: GitPullStrategy) => void;
  onPush: (remote: string) => void;
  onCancelOperation: () => void;
  onOpenSaveStash: () => void;
  onPopLatestStash: () => void;
  onOpenCreateBranch: () => void;
  onOpenCreateTag: () => void;
  onToggleSearch: () => void;
  onRefresh: () => void;
  onContinueOperation: () => void;
  onAbortOperation: () => void;
  onOpenConflicts: () => void;
  onClearOutcome: () => void;
};

/**
 * Top action toolbar of the embedded SourceGit workbench.
 * Provides repository switcher, Fetch/Pull/Push with progress & cancel, Stash/Pop, Branch, Tag,
 * Search toggle, Refresh, plus contextual TeamWorktreeBar and conflict continuation banners.
 */
export const RepoToolbar: React.FC<RepoToolbarProps> = ({
  repositories,
  selectedRepoId,
  onSelectRepo,
  scope,
  workingTree,
  remotes,
  stashCount,
  busy,
  progress,
  lastOutcome,
  searchActive,
  sidebarCollapsed,
  revision,
  onToggleSidebar,
  onFetch,
  onPull,
  onPush,
  onCancelOperation,
  onOpenSaveStash,
  onPopLatestStash,
  onOpenCreateBranch,
  onOpenCreateTag,
  onToggleSearch,
  onRefresh,
  onContinueOperation,
  onAbortOperation,
  onOpenConflicts,
  onClearOutcome,
}) => {
  const { t } = useTranslation();
  const defaultRemote = remotes.find((r) => r.name === 'origin')?.name ?? remotes[0]?.name ?? '';
  const hasRemote = Boolean(defaultRemote);
  const canPullPush = hasRemote && Boolean(workingTree?.branch) && Boolean(workingTree?.head);
  const activeOp = workingTree?.operation;
  const conflictCount = workingTree?.conflicted.length ?? 0;
  const recoverable =
    activeOp === 'merge' || activeOp === 'rebase' || activeOp === 'cherry-pick' || activeOp === 'revert';

  const pullMenu = (
    <Menu
      onClickMenuItem={(key) => {
        if (!defaultRemote) return;
        onPull(defaultRemote, key as GitPullStrategy);
      }}
    >
      <Menu.Item key='ff-only'>{t('sourceGit.toolbar.pullFfOnly')}</Menu.Item>
      <Menu.Item key='rebase'>{t('sourceGit.toolbar.pullRebase')}</Menu.Item>
      <Menu.Item key='merge'>{t('sourceGit.toolbar.pullMerge')}</Menu.Item>
    </Menu>
  );

  return (
    <div className='shrink-0 flex flex-col border-b border-solid border-[var(--border-base)] bg-2'>
      <div className='flex items-center flex-wrap gap-6px px-10px py-6px' data-testid='sourcegit-toolbar'>
        <Tooltip content={t(sidebarCollapsed ? 'sourceGit.toolbar.showSidebar' : 'sourceGit.toolbar.hideSidebar')} mini>
          <Button
            size='mini'
            type='text'
            icon={sidebarCollapsed ? <ExpandLeft size='14' /> : <ExpandRight size='14' />}
            aria-label={t(sidebarCollapsed ? 'sourceGit.toolbar.showSidebar' : 'sourceGit.toolbar.hideSidebar')}
            data-testid='sourcegit-btn-toggle-sidebar'
            onClick={onToggleSidebar}
          />
        </Tooltip>

        {repositories.length > 1 && (
          <Select
            size='mini'
            className='w-180px shrink-0'
            aria-label={t('sourceGit.toolbar.repository')}
            value={selectedRepoId ?? undefined}
            disabled={busy}
            onChange={onSelectRepo}
            options={repositories.map((repo) => ({
              label: repo.pe_name || repo.label,
              value: repo.repo_id,
            }))}
          />
        )}

        {workingTree?.branch && (
          <Tag size='small' color='arcoblue' className='shrink-0 flex items-center gap-4px'>
            <BranchTwo size='12' />
            <span>{workingTree.branch}</span>
            {(workingTree.ahead > 0 || workingTree.behind > 0) && (
              <span className='ms-4px text-11px opacity-85'>
                {workingTree.ahead > 0 ? `↑${workingTree.ahead}` : ''}
                {workingTree.behind > 0 ? ` ↓${workingTree.behind}` : ''}
              </span>
            )}
          </Tag>
        )}

        {workingTree?.detached && (
          <Tag size='small' color='orange' className='shrink-0'>
            {t('sourceGit.toolbar.detachedHead', { sha: workingTree.head?.slice(0, 7) ?? '' })}
          </Tag>
        )}

        <div className='flex items-center gap-4px flex-wrap'>
          <Tooltip content={t('sourceGit.toolbar.fetchTip')} mini>
            <Button
              size='mini'
              type='secondary'
              disabled={busy || !hasRemote}
              icon={<Download size='13' />}
              data-testid='sourcegit-btn-fetch'
              onClick={() => defaultRemote && onFetch(defaultRemote)}
            >
              {t('sourceGit.toolbar.fetch')}
            </Button>
          </Tooltip>

          <Dropdown droplist={pullMenu} trigger='click' disabled={busy || !canPullPush}>
            <Button
              size='mini'
              type='secondary'
              disabled={busy || !canPullPush}
              icon={<Download size='13' />}
              data-testid='sourcegit-btn-pull'
            >
              {t('sourceGit.toolbar.pull')}
              {workingTree && workingTree.behind > 0 ? ` (${workingTree.behind})` : ''}
            </Button>
          </Dropdown>

          <Tooltip content={t('sourceGit.toolbar.pushTip')} mini>
            <Button
              size='mini'
              type='secondary'
              disabled={busy || !canPullPush}
              icon={<Upload size='13' />}
              data-testid='sourcegit-btn-push'
              onClick={() => defaultRemote && onPush(defaultRemote)}
            >
              {t('sourceGit.toolbar.push')}
              {workingTree && workingTree.ahead > 0 ? ` (${workingTree.ahead})` : ''}
            </Button>
          </Tooltip>

          <span className='w-1px h-14px bg-[var(--border-base)] mx-2px' aria-hidden='true' />

          <Button
            size='mini'
            type='text'
            disabled={busy || !workingTree?.head}
            icon={<Archive size='13' />}
            data-testid='sourcegit-btn-stash'
            onClick={onOpenSaveStash}
          >
            {t('sourceGit.toolbar.stash')}
          </Button>
          <Button
            size='mini'
            type='text'
            disabled={busy || stashCount === 0}
            icon={<Undo size='13' />}
            data-testid='sourcegit-btn-pop'
            onClick={onPopLatestStash}
          >
            {t('sourceGit.toolbar.pop')}
          </Button>

          <span className='w-1px h-14px bg-[var(--border-base)] mx-2px' aria-hidden='true' />

          <Button
            size='mini'
            type='text'
            disabled={busy || !workingTree?.head}
            icon={<BranchTwo size='13' />}
            data-testid='sourcegit-btn-branch'
            onClick={onOpenCreateBranch}
          >
            {t('sourceGit.toolbar.newBranch')}
          </Button>
          <Button
            size='mini'
            type='text'
            disabled={busy || !workingTree?.head}
            icon={<TagIcon size='13' />}
            data-testid='sourcegit-btn-tag'
            onClick={onOpenCreateTag}
          >
            {t('sourceGit.toolbar.newTag')}
          </Button>
        </div>

        <span className='flex-1' />

        <div className='flex items-center gap-4px shrink-0'>
          <Tooltip content={t('sourceGit.toolbar.search')} mini>
            <Button
              size='mini'
              type={searchActive ? 'primary' : 'text'}
              icon={<Search size='14' />}
              aria-label={t('sourceGit.toolbar.search')}
              data-testid='sourcegit-btn-search'
              onClick={onToggleSearch}
            />
          </Tooltip>
          <Tooltip content={t('common.refresh')} mini>
            <Button
              size='mini'
              type='text'
              loading={busy && !progress}
              icon={<Refresh size='14' />}
              aria-label={t('common.refresh')}
              data-testid='sourcegit-btn-refresh'
              onClick={onRefresh}
            />
          </Tooltip>
        </div>
      </div>

      {progress && (
        <div className='flex items-center gap-10px px-12px py-4px border-t border-solid border-[var(--border-base)] bg-1'>
          <span className='text-12px text-t-secondary shrink-0'>
            {t(`sourceGit.progress.${progress.phase}`, { defaultValue: progress.phase })}
          </span>
          <Progress percent={progress.percent} size='small' className='flex-1 max-w-260px' />
          <Button size='mini' type='text' status='danger' icon={<Close size='12' />} onClick={onCancelOperation}>
            {t('common.cancel')}
          </Button>
        </div>
      )}

      {scope && <TeamWorktreeBar scope={scope} revision={revision} />}

      {(recoverable || conflictCount > 0) && (
        <div
          className='flex items-center justify-between gap-8px px-12px py-6px border-t border-solid border-[var(--border-base)] bg-1'
          data-testid='sourcegit-conflict-banner'
        >
          <div className='flex items-center gap-8px text-12px text-t-primary'>
            <GitMerge size='14' className='text-warning shrink-0' />
            <span>
              {activeOp
                ? t('sourceGit.conflict.inProgress', { operation: activeOp, count: conflictCount })
                : t('sourceGit.conflict.unresolvedOnly', { count: conflictCount })}
            </span>
          </div>
          <div className='flex items-center gap-6px'>
            {conflictCount > 0 && (
              <Button size='mini' type='outline' status='warning' onClick={onOpenConflicts}>
                {t('sourceGit.conflict.resolveNow')}
              </Button>
            )}
            {recoverable && (
              <>
                <Button size='mini' type='primary' disabled={busy || conflictCount > 0} onClick={onContinueOperation}>
                  {t('sourceGit.conflict.continue')}
                </Button>
                <Button size='mini' status='danger' disabled={busy} onClick={onAbortOperation}>
                  {t('sourceGit.conflict.abort')}
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {lastOutcome && lastOutcome.state !== 'complete' && (
        <Alert
          type={lastOutcome.state === 'cancelled' ? 'info' : lastOutcome.state === 'conflict' ? 'warning' : 'error'}
          banner
          closable
          onClose={onClearOutcome}
          data-testid='sourcegit-operation-outcome'
          content={
            <div className='text-12px whitespace-pre-wrap break-words select-text max-h-160px overflow-y-auto'>
              {outcomeText(lastOutcome, t)}
            </div>
          }
        />
      )}
    </div>
  );
};
