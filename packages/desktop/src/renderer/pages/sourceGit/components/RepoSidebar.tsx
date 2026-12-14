/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Badge, Button, Dropdown, Menu, Tag, Tooltip } from '@arco-design/web-react';
import {
  Archive,
  BranchTwo,
  Down,
  FileDiff,
  FolderClose,
  FolderOpen,
  GitCommit,
  LinkCloud,
  MoreOne,
  Right,
  TagIcon,
  TreeList,
} from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { GitWorktree } from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';
import type { SourceGitViewKind } from '../store';

export type RepoSidebarProps = {
  activeView: SourceGitViewKind;
  onSelectView: (view: Exclude<SourceGitViewKind, 'fileInspector'>) => void;
  activeRefFilter?: string;
  onSelectRefFilter: (refName?: string) => void;
  refs: GitWorkbenchRef[];
  worktrees: GitWorktree[];
  changesCount: number;
  conflictCount: number;
  stashCount: number;
  hasRemote: boolean;
  busy: boolean;
  onCheckoutBranch: (branchName: string) => void;
  onCheckoutRemote: (ref: GitWorkbenchRef) => void;
  onMergeBranch: (ref: GitWorkbenchRef) => void;
  onRebaseOnto: (ref: GitWorkbenchRef) => void;
  onSetUpstream: (ref: GitWorkbenchRef) => void;
  onRenameBranch: (ref: GitWorkbenchRef) => void;
  onDeleteBranch: (ref: GitWorkbenchRef, force: boolean) => void;
  onCreateBranchFrom: (startPoint: string) => void;
  onPushTag: (ref: GitWorkbenchRef) => void;
  onDeleteTag: (ref: GitWorkbenchRef) => void;
};

type BranchGroup = {
  prefix: string;
  branches: GitWorkbenchRef[];
};

/**
 * Arco renders a `long` Button as a centered block, and gives app icons (`span.i-icon`) no gap.
 * Sidebar buttons are left-aligned flex rows instead, matching the branch rows: icon, label,
 * then any count pushed to the end.
 */
const ROW_BUTTON_CLASS = '!flex !items-center !gap-6px !px-8px !text-left';

function groupBranchesByPrefix(branches: GitWorkbenchRef[]): { flat: GitWorkbenchRef[]; groups: BranchGroup[] } {
  const flat: GitWorkbenchRef[] = [];
  const map = new Map<string, GitWorkbenchRef[]>();

  for (const branch of branches) {
    const slashIdx = branch.name.indexOf('/');
    if (slashIdx <= 0) {
      flat.push(branch);
    } else {
      const prefix = branch.name.slice(0, slashIdx);
      const list = map.get(prefix) ?? [];
      list.push(branch);
      map.set(prefix, list);
    }
  }

  const groups: BranchGroup[] = [...map.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([prefix, list]) => ({ prefix, branches: list }));

  return { flat, groups };
}

/**
 * SourceGit-style left navigation sidebar:
 * Workspace views (Commits, Local Changes, Stashes & Local History) +
 * Ref trees (folder-grouped Local Branches with double-click checkout & context menu,
 * Remotes, Tags, Worktrees).
 */
export const RepoSidebar: React.FC<RepoSidebarProps> = ({
  activeView,
  onSelectView,
  activeRefFilter,
  onSelectRefFilter,
  refs,
  worktrees,
  changesCount,
  conflictCount,
  stashCount,
  hasRemote,
  busy,
  onCheckoutBranch,
  onCheckoutRemote,
  onMergeBranch,
  onRebaseOnto,
  onSetUpstream,
  onRenameBranch,
  onDeleteBranch,
  onCreateBranchFrom,
  onPushTag,
  onDeleteTag,
}) => {
  const { t } = useTranslation();
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    local: true,
    remotes: false,
    tags: false,
    worktrees: false,
  });
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({});

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleFolder = (key: string) => {
    setOpenFolders((prev) => ({ ...prev, [key]: prev[key] === false }));
  };

  const localBranches = useMemo(() => refs.filter((r) => r.type === 'local'), [refs]);
  const remoteBranches = useMemo(() => refs.filter((r) => r.type === 'remote'), [refs]);
  const tags = useMemo(() => refs.filter((r) => r.type === 'tag'), [refs]);
  const groupedLocal = useMemo(() => groupBranchesByPrefix(localBranches), [localBranches]);
  const groupedRemotes = useMemo(() => groupBranchesByPrefix(remoteBranches), [remoteBranches]);

  const renderBranchRow = (ref: GitWorkbenchRef, displayName: string, isRemote = false) => {
    const selected = activeView === 'commits' && activeRefFilter === ref.fullName;
    const menu = (
      <Menu
        onClickMenuItem={(key, event) => {
          event?.stopPropagation?.();
          if (key === 'checkoutRemote') onCheckoutRemote(ref);
          else if (key === 'checkout') onCheckoutBranch(ref.name);
          else if (key === 'filter') {
            onSelectRefFilter(ref.fullName);
            onSelectView('commits');
          } else if (key === 'merge') onMergeBranch(ref);
          else if (key === 'rebase') onRebaseOnto(ref);
          else if (key === 'newBranch') onCreateBranchFrom(ref.fullName);
          else if (key === 'setUpstream') onSetUpstream(ref);
          else if (key === 'rename') onRenameBranch(ref);
          else if (key === 'delete') onDeleteBranch(ref, false);
          else if (key === 'forceDelete') onDeleteBranch(ref, true);
        }}
      >
        {isRemote && <Menu.Item key='checkoutRemote'>{t('sourceGit.sidebar.checkoutRemoteBranch')}</Menu.Item>}
        {!isRemote && !ref.current && <Menu.Item key='checkout'>{t('sourceGit.sidebar.checkoutBranch')}</Menu.Item>}
        <Menu.Item key='filter'>{t('sourceGit.sidebar.filterCommits')}</Menu.Item>
        <Menu.Item key='newBranch'>{t('sourceGit.sidebar.newBranchFrom')}</Menu.Item>
        {!ref.current && <Menu.Item key='merge'>{t('sourceGit.sidebar.mergeIntoCurrent')}</Menu.Item>}
        {!ref.current && <Menu.Item key='rebase'>{t('sourceGit.sidebar.rebaseOnto')}</Menu.Item>}
        {!isRemote && remoteBranches.length > 0 && (
          <Menu.Item key='setUpstream'>{t('sourceGit.sidebar.setUpstream')}</Menu.Item>
        )}
        {!isRemote && <Menu.Item key='rename'>{t('sourceGit.sidebar.renameBranch')}</Menu.Item>}
        {!isRemote && !ref.current && <Menu.Item key='delete'>{t('sourceGit.sidebar.deleteBranch')}</Menu.Item>}
        {!isRemote && !ref.current && (
          <Menu.Item key='forceDelete' className='text-danger'>
            {t('sourceGit.sidebar.forceDeleteBranch')}
          </Menu.Item>
        )}
      </Menu>
    );

    return (
      <Dropdown key={ref.fullName} trigger='contextMenu' droplist={menu}>
        <div
          role='button'
          tabIndex={0}
          className={classNames(
            'group flex items-center gap-6px px-8px py-6px rd-6px text-13px cursor-pointer select-none',
            selected ? 'bg-aou-2 text-t-primary font-500' : 'text-t-secondary hover:bg-fill-1 hover:text-t-primary'
          )}
          data-testid={`sourcegit-ref-${ref.name}`}
          onClick={() => {
            onSelectRefFilter(selected ? undefined : ref.fullName);
            onSelectView('commits');
          }}
          onDoubleClick={() => {
            if (busy) return;
            if (isRemote) {
              onCheckoutRemote(ref);
            } else if (!ref.current) {
              onCheckoutBranch(ref.name);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              onSelectRefFilter(selected ? undefined : ref.fullName);
              onSelectView('commits');
            }
          }}
        >
          <BranchTwo size='14' className={classNames('shrink-0', ref.current ? 'text-primary' : 'opacity-70')} />
          <span
            className={classNames('flex-1 min-w-0 truncate', ref.current && 'font-600 text-t-primary')}
            title={!isRemote && ref.upstream ? `${ref.name} → ${ref.upstream}` : ref.name}
          >
            {displayName}
          </span>
          {ref.current && (
            <Tag size='small' color='arcoblue' className='!px-5px !h-18px !leading-18px text-11px shrink-0'>
              HEAD
            </Tag>
          )}
          {(ref.ahead > 0 || ref.behind > 0) && (
            <span className='text-11px text-t-tertiary shrink-0'>
              {ref.ahead > 0 ? `↑${ref.ahead}` : ''}
              {ref.behind > 0 ? `↓${ref.behind}` : ''}
            </span>
          )}
          <span onClick={(event) => event.stopPropagation()}>
            <Dropdown trigger='click' position='br' droplist={menu}>
              <Button
                size='mini'
                type='text'
                className='!w-20px !h-20px !p-0 opacity-0 group-hover:opacity-100'
                icon={<MoreOne size='14' />}
                aria-label={t('sourceGit.sidebar.moreActions')}
              />
            </Dropdown>
          </span>
        </div>
      </Dropdown>
    );
  };

  return (
    <aside
      className='w-248px shrink-0 h-full min-h-0 flex flex-col border-r border-solid border-[var(--border-base)] bg-2 overflow-y-auto px-8px py-10px gap-12px'
      data-testid='sourcegit-sidebar'
    >
      {/* Workspace top navigation */}
      <div className='flex flex-col gap-2px'>
        <div className='px-8px pb-2px text-13px font-600 tracking-wide text-t-secondary'>
          {t('sourceGit.sidebar.workspace')}
        </div>

        <Button
          type='text'
          long
          size='small'
          className={classNames(
            ROW_BUTTON_CLASS,
            '!h-34px !text-14px',
            activeView === 'commits' && !activeRefFilter ? '!bg-aou-2 !text-t-primary font-500' : '!text-t-secondary'
          )}
          icon={<GitCommit size='15' />}
          data-testid='sourcegit-nav-commits'
          onClick={() => {
            onSelectRefFilter(undefined);
            onSelectView('commits');
          }}
        >
          <span className='flex-1 min-w-0 truncate'>{t('sourceGit.sidebar.commits')}</span>
        </Button>

        <Button
          type='text'
          long
          size='small'
          className={classNames(
            ROW_BUTTON_CLASS,
            '!h-34px !text-14px',
            activeView === 'changes' ? '!bg-aou-2 !text-t-primary font-500' : '!text-t-secondary'
          )}
          icon={<FileDiff size='15' />}
          data-testid='sourcegit-nav-changes'
          onClick={() => onSelectView('changes')}
        >
          <span className='flex-1 min-w-0 truncate'>{t('sourceGit.sidebar.localChanges')}</span>
          {conflictCount > 0 ? (
            <Badge count={conflictCount} dotStyle={{ background: 'rgb(var(--danger-6))', boxShadow: 'none' }} />
          ) : changesCount > 0 ? (
            <Badge count={changesCount} maxCount={99} dotStyle={{ boxShadow: 'none' }} />
          ) : null}
        </Button>

        <Button
          type='text'
          long
          size='small'
          className={classNames(
            ROW_BUTTON_CLASS,
            '!h-34px !text-14px',
            activeView === 'stashes' ? '!bg-aou-2 !text-t-primary font-500' : '!text-t-secondary'
          )}
          icon={<Archive size='15' />}
          data-testid='sourcegit-nav-stashes'
          onClick={() => onSelectView('stashes')}
        >
          <span className='flex-1 min-w-0 truncate'>{t('sourceGit.sidebar.stashesAndHistory')}</span>
          {stashCount > 0 && <span className='text-12px text-t-tertiary'>{stashCount}</span>}
        </Button>
      </div>

      {/* Local Branches */}
      <div className='flex flex-col gap-2px'>
        <Button
          type='text'
          long
          size='small'
          className={classNames(ROW_BUTTON_CLASS, '!h-32px !text-13px !font-600 !text-t-secondary')}
          icon={openSections.local ? <Down size='14' /> : <Right size='14' />}
          onClick={() => toggleSection('local')}
        >
          <span className='min-w-0 truncate'>
            {t('sourceGit.sidebar.localBranches')} ({localBranches.length})
          </span>
        </Button>
        {openSections.local && (
          <div className='flex flex-col gap-1px'>
            {groupedLocal.flat.map((ref) => renderBranchRow(ref, ref.name, false))}
            {groupedLocal.groups.map((group) => {
              const expanded = openFolders[`local:${group.prefix}`] !== false;
              return (
                <div key={group.prefix} className='flex flex-col gap-1px'>
                  <Button
                    type='text'
                    long
                    size='small'
                    className={classNames(ROW_BUTTON_CLASS, '!h-30px !text-13px !text-t-secondary')}
                    icon={expanded ? <FolderOpen size='14' /> : <FolderClose size='14' />}
                    onClick={() => toggleFolder(`local:${group.prefix}`)}
                  >
                    <span className='min-w-0 truncate'>{group.prefix}</span>
                    <span className='ms-auto shrink-0 text-11px text-t-tertiary'>{group.branches.length}</span>
                  </Button>
                  {expanded && (
                    <div className='ps-12px flex flex-col gap-1px'>
                      {group.branches.map((ref) =>
                        renderBranchRow(ref, ref.name.slice(group.prefix.length + 1), false)
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Remotes */}
      <div className='flex flex-col gap-2px'>
        <Button
          type='text'
          long
          size='small'
          className={classNames(ROW_BUTTON_CLASS, '!h-32px !text-13px !font-600 !text-t-secondary')}
          icon={openSections.remotes ? <Down size='14' /> : <Right size='14' />}
          onClick={() => toggleSection('remotes')}
        >
          <span className='min-w-0 truncate'>
            {t('sourceGit.sidebar.remotes')} ({remoteBranches.length})
          </span>
        </Button>
        {openSections.remotes && (
          <div className='flex flex-col gap-1px'>
            {groupedRemotes.groups.map((group) => {
              const expanded = openFolders[`remote:${group.prefix}`] !== false;
              return (
                <div key={group.prefix} className='flex flex-col gap-1px'>
                  <Button
                    type='text'
                    long
                    size='small'
                    className={classNames(ROW_BUTTON_CLASS, '!h-30px !text-13px !text-t-secondary')}
                    icon={<LinkCloud size='14' />}
                    onClick={() => toggleFolder(`remote:${group.prefix}`)}
                  >
                    <span className='min-w-0 truncate'>{group.prefix}</span>
                    <span className='ms-auto shrink-0 text-11px text-t-tertiary'>{group.branches.length}</span>
                  </Button>
                  {expanded && (
                    <div className='ps-12px flex flex-col gap-1px'>
                      {group.branches.map((ref) => renderBranchRow(ref, ref.name.slice(group.prefix.length + 1), true))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Tags */}
      <div className='flex flex-col gap-2px'>
        <Button
          type='text'
          long
          size='small'
          className={classNames(ROW_BUTTON_CLASS, '!h-32px !text-13px !font-600 !text-t-secondary')}
          icon={openSections.tags ? <Down size='14' /> : <Right size='14' />}
          onClick={() => toggleSection('tags')}
        >
          <span className='min-w-0 truncate'>
            {t('sourceGit.sidebar.tags')} ({tags.length})
          </span>
        </Button>
        {openSections.tags && (
          <div className='flex flex-col gap-1px'>
            {tags.map((tag) => {
              const tagMenu = (
                <Menu
                  onClickMenuItem={(key, event) => {
                    event?.stopPropagation?.();
                    if (key === 'filter') {
                      onSelectRefFilter(tag.fullName);
                      onSelectView('commits');
                    } else if (key === 'push') {
                      onPushTag(tag);
                    } else if (key === 'delete') {
                      onDeleteTag(tag);
                    }
                  }}
                >
                  <Menu.Item key='filter'>{t('sourceGit.sidebar.filterCommits')}</Menu.Item>
                  {hasRemote && <Menu.Item key='push'>{t('sourceGit.sidebar.pushTag')}</Menu.Item>}
                  <Menu.Item key='delete' className='text-danger'>
                    {t('sourceGit.sidebar.deleteTag')}
                  </Menu.Item>
                </Menu>
              );
              const selected = activeView === 'commits' && activeRefFilter === tag.fullName;
              return (
                <Dropdown key={tag.fullName} trigger='contextMenu' droplist={tagMenu}>
                  <div
                    role='button'
                    tabIndex={0}
                    className={classNames(
                      'flex items-center gap-6px px-8px py-6px rd-6px text-13px cursor-pointer select-none',
                      selected ? 'bg-aou-2 text-t-primary font-500' : 'text-t-secondary hover:bg-fill-1'
                    )}
                    onClick={() => {
                      onSelectRefFilter(selected ? undefined : tag.fullName);
                      onSelectView('commits');
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        onSelectRefFilter(selected ? undefined : tag.fullName);
                        onSelectView('commits');
                      }
                    }}
                  >
                    <TagIcon size='14' className='shrink-0 text-warning' />
                    <span className='flex-1 min-w-0 truncate' title={tag.name}>
                      {tag.name}
                    </span>
                  </div>
                </Dropdown>
              );
            })}
          </div>
        )}
      </div>

      {/* Worktrees */}
      {worktrees.length > 0 && (
        <div className='flex flex-col gap-2px'>
          <Button
            type='text'
            long
            size='small'
            className={classNames(ROW_BUTTON_CLASS, '!h-32px !text-13px !font-600 !text-t-secondary')}
            icon={openSections.worktrees ? <Down size='14' /> : <Right size='14' />}
            onClick={() => toggleSection('worktrees')}
          >
            <span className='min-w-0 truncate'>
              {t('sourceGit.sidebar.worktrees')} ({worktrees.length})
            </span>
          </Button>
          {openSections.worktrees && (
            <div className='flex flex-col gap-2px px-6px'>
              {worktrees.map((wt) => (
                <Tooltip key={wt.path} content={wt.path} mini position='right'>
                  <div className='flex items-center gap-6px px-6px py-5px text-13px text-t-secondary'>
                    <TreeList size='14' className='shrink-0 opacity-70' />
                    <span className='flex-1 min-w-0 truncate'>{wt.branch || wt.head?.slice(0, 7) || wt.path}</span>
                    {wt.main && (
                      <Tag size='small' className='!px-5px !h-18px !leading-18px text-11px'>
                        main
                      </Tag>
                    )}
                  </div>
                </Tooltip>
              ))}
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
