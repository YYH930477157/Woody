/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Badge, Button, Popover, Progress, Radio, Select, Tag, Tooltip } from '@arco-design/web-react';
import {
  Archive,
  BranchTwo,
  Close,
  Down,
  Download,
  FileDiff,
  GitCommit,
  GitMerge,
  Keyboard,
  LinkOut,
  Refresh,
  Search,
  Switch,
  Undo,
  Upload,
} from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import type {
  GitOperationOutcome,
  GitOperationProgress,
  GitRemote,
  GitWorktree,
} from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef, GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import type { GitExternalDiffCodeStatus, GitWorkingTreeStatus } from '@/common/types/sourceControl/workingTreeTypes';
import type { ScmRepository } from '@renderer/pages/conversation/SourceControl/scmModel';
import { TeamWorktreeBar } from '@renderer/pages/conversation/SourceControl/Workbench/Operations/TeamWorktreeBar';
import { outcomeText } from '@renderer/pages/conversation/SourceControl/Workbench/operationOutcome';
import { defaultRemoteName } from '../shared/remoteTarget';
import type { GitDiffViewKind } from '../store';
import { GitGraphPopover } from './GitGraphPopover';

export type TopBarProps = {
  repositories: ScmRepository[];
  selectedRepoId: string | null;
  onSelectRepo: (repoId: string) => void;
  scope?: GitWorkbenchScope;
  activeView: GitDiffViewKind;
  onSelectView: (view: Exclude<GitDiffViewKind, 'fileInspector'>) => void;
  workingTree: GitWorkingTreeStatus | null;
  refs: GitWorkbenchRef[];
  remotes: GitRemote[];
  worktrees: GitWorktree[];
  changesCount: number;
  conflictCount: number;
  stashCount: number;
  activeRefFilter?: string;
  compareBaseRef: string | null;
  externalDiffCode: GitExternalDiffCodeStatus;
  busy: boolean;
  progress: GitOperationProgress | null;
  lastOutcome: GitOperationOutcome | null;
  searchActive: boolean;
  revision: number;
  onSelectRefFilter: (refFullName?: string) => void;
  onSelectCompareBase: (baseRef: string | null) => void;
  onCheckoutBranch: (branchName: string) => void;
  onCheckoutRemote: (ref: GitWorkbenchRef) => void;
  onMergeBranch: (ref: GitWorkbenchRef) => void;
  onRebaseOnto: (ref: GitWorkbenchRef) => void;
  onSetUpstream: (ref: GitWorkbenchRef) => void;
  onRenameBranch: (ref: GitWorkbenchRef) => void;
  onDeleteBranch: (ref: GitWorkbenchRef, force: boolean) => void;
  onCreateBranchFrom: (startPoint: string) => void;
  onOpenCreateBranch: () => void;
  onOpenCreateTag: () => void;
  onPushTag: (ref: GitWorkbenchRef) => void;
  onDeleteTag: (ref: GitWorkbenchRef) => void;
  onOpenFetch: () => void;
  onOpenPull: () => void;
  onOpenPush: () => void;
  onCancelOperation: () => void;
  onOpenSaveStash: () => void;
  onPopLatestStash: () => void;
  onUndoLastAction: () => void;
  onOpenExternalDiffCode: () => void;
  onOpenShortcuts: () => void;
  onToggleSearch: () => void;
  onRefresh: () => void;
  onContinueOperation: () => void;
  onAbortOperation: () => void;
  onOpenConflicts: () => void;
  onClearOutcome: () => void;
};

/**
 * DiffCode-style unified top toolbar:
 * - Branch pill opens the compact Branches/Tags/Remotes popover (`Alt+B`)
 * - Segmented view switcher (`Changes`, `Log`, `Stashes`)
 * - 1-click Compare with Branch selector for reviewing multi-commit Agent work
 * - Fetch / Pull / Push, Stash / Pop, Undo (`Ctrl+Z`), Open in native DiffCode, and Shortcuts (`Ctrl+/`)
 */
export const TopBar: React.FC<TopBarProps> = ({
  repositories,
  selectedRepoId,
  onSelectRepo,
  scope,
  activeView,
  onSelectView,
  workingTree,
  refs,
  remotes,
  worktrees,
  changesCount,
  conflictCount,
  stashCount,
  activeRefFilter,
  compareBaseRef,
  externalDiffCode,
  busy,
  progress,
  lastOutcome,
  searchActive,
  revision,
  onSelectRefFilter,
  onSelectCompareBase,
  onCheckoutBranch,
  onCheckoutRemote,
  onMergeBranch,
  onRebaseOnto,
  onSetUpstream,
  onRenameBranch,
  onDeleteBranch,
  onCreateBranchFrom,
  onOpenCreateBranch,
  onOpenCreateTag,
  onPushTag,
  onDeleteTag,
  onOpenFetch,
  onOpenPull,
  onOpenPush,
  onCancelOperation,
  onOpenSaveStash,
  onPopLatestStash,
  onUndoLastAction,
  onOpenExternalDiffCode,
  onOpenShortcuts,
  onToggleSearch,
  onRefresh,
  onContinueOperation,
  onAbortOperation,
  onOpenConflicts,
  onClearOutcome,
}) => {
  const { t } = useTranslation();
  const [branchPopoverOpen, setBranchPopoverOpen] = useState(false);

  const hasRemote = Boolean(defaultRemoteName(remotes));
  const canPullPush = hasRemote && Boolean(workingTree?.branch) && Boolean(workingTree?.head);
  const activeOp = workingTree?.operation;
  const recoverable =
    activeOp === 'merge' || activeOp === 'rebase' || activeOp === 'cherry-pick' || activeOp === 'revert';
  const canUndo = workingTree?.canUndo;

  const compareCandidateRefs = refs.filter(
    (r) => (r.type === 'local' || r.type === 'remote') && !r.current && r.name !== workingTree?.branch
  );

  return (
    <div className='shrink-0 flex flex-col border-b border-solid border-[var(--border-base)] bg-2'>
      <div className='flex items-center flex-wrap gap-6px px-10px py-6px' data-testid='gitdiff-toolbar'>
        {repositories.length > 1 && (
          <Select
            size='mini'
            className='w-160px shrink-0'
            aria-label={t('gitDiff.toolbar.repository')}
            value={selectedRepoId ?? undefined}
            disabled={busy}
            onChange={onSelectRepo}
            options={repositories.map((repo) => ({
              label: repo.pe_name || repo.label,
              value: repo.repo_id,
            }))}
          />
        )}

        {/* Branch Pill -> Popover */}
        <Popover
          trigger='click'
          position='bl'
          popupVisible={branchPopoverOpen}
          onVisibleChange={setBranchPopoverOpen}
          content={
            <GitGraphPopover
              refs={refs}
              worktrees={worktrees}
              activeRefFilter={activeRefFilter}
              compareBaseRef={compareBaseRef}
              hasRemote={hasRemote}
              busy={busy}
              onSelectRefFilter={(refName) => {
                onSelectRefFilter(refName);
                if (refName) onSelectView('commits');
              }}
              onSelectCompareBase={(base) => {
                onSelectCompareBase(base);
                if (base) onSelectView('changes');
              }}
              onCheckoutBranch={onCheckoutBranch}
              onCheckoutRemote={onCheckoutRemote}
              onMergeBranch={onMergeBranch}
              onRebaseOnto={onRebaseOnto}
              onSetUpstream={onSetUpstream}
              onRenameBranch={onRenameBranch}
              onDeleteBranch={onDeleteBranch}
              onCreateBranchFrom={onCreateBranchFrom}
              onOpenCreateBranch={onOpenCreateBranch}
              onOpenCreateTag={onOpenCreateTag}
              onPushTag={onPushTag}
              onDeleteTag={onDeleteTag}
              onClose={() => setBranchPopoverOpen(false)}
            />
          }
        >
          <Button
            size='mini'
            type='secondary'
            className='!flex !items-center !gap-5px font-500'
            data-testid='gitdiff-btn-branches'
          >
            <BranchTwo size='13' className='text-primary' />
            <span className='max-w-160px truncate'>
              {workingTree?.detached
                ? t('gitDiff.toolbar.detachedHead', { sha: workingTree.head?.slice(0, 7) ?? '' })
                : workingTree?.branch || 'HEAD'}
            </span>
            {workingTree && (workingTree.ahead > 0 || workingTree.behind > 0) && (
              <span className='text-11px font-mono opacity-85'>
                {workingTree.ahead > 0 ? `↑${workingTree.ahead}` : ''}
                {workingTree.behind > 0 ? `↓${workingTree.behind}` : ''}
              </span>
            )}
            <Down size='11' />
          </Button>
        </Popover>

        {/* Primary View Switcher: Changes (default) / Log / Stashes */}
        <Radio.Group
          type='button'
          size='mini'
          value={activeView === 'fileInspector' ? 'changes' : activeView}
          onChange={(val) => onSelectView(val as Exclude<GitDiffViewKind, 'fileInspector'>)}
        >
          <Radio value='changes'>
            <span className='inline-flex items-center gap-4px' data-testid='gitdiff-nav-changes'>
              <FileDiff size='12' />
              <span>{t('gitDiff.sidebar.localChanges')}</span>
              {conflictCount > 0 ? (
                <Badge count={conflictCount} dotStyle={{ background: 'rgb(var(--danger-6))', boxShadow: 'none' }} />
              ) : changesCount > 0 ? (
                <span className='text-10px font-mono opacity-80'>({changesCount})</span>
              ) : null}
            </span>
          </Radio>
          <Radio value='commits'>
            <span className='inline-flex items-center gap-4px' data-testid='gitdiff-nav-commits'>
              <GitCommit size='12' />
              <span>{t('gitDiff.sidebar.commits')}</span>
            </span>
          </Radio>
          <Radio value='stashes'>
            <span className='inline-flex items-center gap-4px' data-testid='gitdiff-nav-stashes'>
              <Archive size='12' />
              <span>{t('gitDiff.sidebar.stashesAndHistory')}</span>
              {stashCount > 0 && <span className='text-10px font-mono opacity-80'>({stashCount})</span>}
            </span>
          </Radio>
        </Radio.Group>

        {/* Compare with Branch quick selector */}
        {compareCandidateRefs.length > 0 && activeView === 'changes' && (
          <div className='flex items-center gap-2px'>
            <Select
              size='mini'
              allowClear
              showSearch
              className='w-165px'
              prefix={<Switch size='12' />}
              placeholder={t('gitDiff.compare.placeholder')}
              value={compareBaseRef ?? undefined}
              data-testid='gitdiff-compare-select'
              onChange={(val) => onSelectCompareBase(val ? String(val) : null)}
              options={compareCandidateRefs.map((r) => ({ label: r.name, value: r.name }))}
            />
          </div>
        )}

        <span className='w-1px h-14px bg-[var(--border-base)] mx-2px' aria-hidden='true' />

        {/* Sync Actions */}
        <div className='flex items-center gap-4px flex-wrap'>
          <Tooltip content={t('gitDiff.toolbar.fetchTip')} mini>
            <Button
              size='mini'
              type='secondary'
              disabled={busy || !hasRemote}
              icon={<Download size='13' />}
              data-testid='gitdiff-btn-fetch'
              onClick={onOpenFetch}
            >
              {t('gitDiff.toolbar.fetch')}
            </Button>
          </Tooltip>

          <Tooltip content={t('gitDiff.toolbar.pullTip')} mini>
            <Button
              size='mini'
              type='secondary'
              disabled={busy || !canPullPush}
              icon={<Download size='13' />}
              data-testid='gitdiff-btn-pull'
              onClick={onOpenPull}
            >
              {t('gitDiff.toolbar.pull')}
              {workingTree && workingTree.behind > 0 ? ` (${workingTree.behind})` : ''}
            </Button>
          </Tooltip>

          <Tooltip content={t('gitDiff.toolbar.pushTip')} mini>
            <Button
              size='mini'
              type='secondary'
              disabled={busy || !canPullPush}
              icon={<Upload size='13' />}
              data-testid='gitdiff-btn-push'
              onClick={onOpenPush}
            >
              {t('gitDiff.toolbar.push')}
              {workingTree && workingTree.ahead > 0 ? ` (${workingTree.ahead})` : ''}
            </Button>
          </Tooltip>

          <Button
            size='mini'
            type='text'
            disabled={busy || !workingTree?.head}
            icon={<Archive size='13' />}
            data-testid='gitdiff-btn-stash'
            onClick={onOpenSaveStash}
          >
            {t('gitDiff.toolbar.stash')}
          </Button>
          {stashCount > 0 && (
            <Button
              size='mini'
              type='text'
              disabled={busy}
              icon={<Undo size='13' />}
              data-testid='gitdiff-btn-pop'
              onClick={onPopLatestStash}
            >
              {t('gitDiff.toolbar.pop')}
            </Button>
          )}

          {canUndo && (
            <Tooltip content={t('gitDiff.toolbar.undoTip', { label: canUndo.label })} mini>
              <Button
                size='mini'
                type='outline'
                disabled={busy}
                icon={<Undo size='12' />}
                data-testid='gitdiff-btn-undo'
                onClick={onUndoLastAction}
              >
                {t('gitDiff.toolbar.undo')}
              </Button>
            </Tooltip>
          )}
        </div>

        <span className='flex-1' />

        {/* Right Utility Actions */}
        <div className='flex items-center gap-4px shrink-0'>
          <Tooltip
            content={t(
              externalDiffCode.installed
                ? 'gitDiff.toolbar.openExternalDiffCodeTip'
                : 'gitDiff.toolbar.getExternalDiffCodeTip'
            )}
            mini
          >
            <Button
              size='mini'
              type='text'
              icon={<LinkOut size='13' />}
              data-testid='gitdiff-btn-open-external'
              onClick={onOpenExternalDiffCode}
            >
              {t('gitDiff.toolbar.openExternalDiffCode')}
            </Button>
          </Tooltip>

          <Tooltip content={t('gitDiff.toolbar.search')} mini>
            <Button
              size='mini'
              type={searchActive ? 'primary' : 'text'}
              icon={<Search size='14' />}
              aria-label={t('gitDiff.toolbar.search')}
              data-testid='gitdiff-btn-search'
              onClick={onToggleSearch}
            />
          </Tooltip>

          <Tooltip content={t('gitDiff.toolbar.shortcuts')} mini>
            <Button
              size='mini'
              type='text'
              icon={<Keyboard size='14' />}
              aria-label={t('gitDiff.toolbar.shortcuts')}
              data-testid='gitdiff-btn-shortcuts'
              onClick={onOpenShortcuts}
            />
          </Tooltip>

          <Tooltip content={t('common.refresh')} mini>
            <Button
              size='mini'
              type='text'
              loading={busy && !progress}
              icon={<Refresh size='14' />}
              aria-label={t('common.refresh')}
              data-testid='gitdiff-btn-refresh'
              onClick={onRefresh}
            />
          </Tooltip>
        </div>
      </div>

      {progress && (
        <div className='flex items-center gap-10px px-12px py-4px border-t border-solid border-[var(--border-base)] bg-1'>
          <span className='text-12px text-t-secondary shrink-0'>
            {t(`gitDiff.progress.${progress.phase}`, { defaultValue: progress.phase })}
          </span>
          <Progress percent={progress.percent} size='small' className='flex-1 max-w-260px' />
          <Button size='mini' type='text' status='danger' icon={<Close size='12' />} onClick={onCancelOperation}>
            {t('common.cancel')}
          </Button>
        </div>
      )}

      {scope && <TeamWorktreeBar scope={scope} revision={revision} />}

      {compareBaseRef && (
        <div
          className='flex items-center justify-between gap-8px px-12px py-4px border-t border-solid border-[var(--border-base)] bg-1'
          data-testid='gitdiff-compare-banner'
        >
          <span className='text-12px text-t-primary'>{t('gitDiff.compare.banner', { base: compareBaseRef })}</span>
          <Button size='mini' type='text' icon={<Close size='12' />} onClick={() => onSelectCompareBase(null)}>
            {t('gitDiff.compare.exit')}
          </Button>
        </div>
      )}

      {(recoverable || conflictCount > 0) && (
        <div
          className='flex items-center justify-between gap-8px px-12px py-6px border-t border-solid border-[var(--border-base)] bg-1'
          data-testid='gitdiff-conflict-banner'
        >
          <div className='flex items-center gap-8px text-12px text-t-primary'>
            <GitMerge size='14' className='text-warning shrink-0' />
            <span>
              {activeOp
                ? t('gitDiff.conflict.inProgress', { operation: activeOp, count: conflictCount })
                : t('gitDiff.conflict.unresolvedOnly', { count: conflictCount })}
            </span>
          </div>
          <div className='flex items-center gap-6px'>
            {conflictCount > 0 && (
              <Button size='mini' type='outline' status='warning' onClick={onOpenConflicts}>
                {t('gitDiff.conflict.resolveNow')}
              </Button>
            )}
            {recoverable && (
              <>
                <Button size='mini' type='primary' disabled={busy || conflictCount > 0} onClick={onContinueOperation}>
                  {t('gitDiff.conflict.continue')}
                </Button>
                <Button size='mini' status='danger' disabled={busy} onClick={onAbortOperation}>
                  {t('gitDiff.conflict.abort')}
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
          data-testid='gitdiff-operation-outcome'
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
