/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Dropdown, Input, Menu, Tag, Tooltip } from '@arco-design/web-react';
import {
  BranchTwo,
  Down,
  FolderClose,
  FolderOpen,
  LinkCloud,
  MoreOne,
  Plus,
  Right,
  Search,
  TagIcon,
  TreeList,
} from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { GitWorktree } from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';

export type GitGraphPopoverProps = {
  refs: GitWorkbenchRef[];
  worktrees: GitWorktree[];
  activeRefFilter?: string;
  compareBaseRef?: string | null;
  hasRemote: boolean;
  busy: boolean;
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
  onClose?: () => void;
};

type BranchGroup = {
  prefix: string;
  branches: GitWorkbenchRef[];
};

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
 * DiffCode-style on-demand Branches, Tags, Remotes & Worktrees popover panel (`Alt+B`).
 * Replaces the permanent 248px sidebar column so the full horizontal width goes to side-by-side diffs.
 */
export const GitGraphPopover: React.FC<GitGraphPopoverProps> = ({
  refs,
  worktrees,
  activeRefFilter,
  compareBaseRef,
  hasRemote,
  busy,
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
  onClose,
}) => {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    local: true,
    remotes: true,
    tags: false,
    worktrees: false,
  });
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({});

  const lowerQuery = query.trim().toLowerCase();
  const filteredRefs = useMemo(
    () => (lowerQuery ? refs.filter((r) => r.name.toLowerCase().includes(lowerQuery)) : refs),
    [refs, lowerQuery]
  );

  const localBranches = useMemo(() => filteredRefs.filter((r) => r.type === 'local'), [filteredRefs]);
  const remoteBranches = useMemo(() => filteredRefs.filter((r) => r.type === 'remote'), [filteredRefs]);
  const tags = useMemo(() => filteredRefs.filter((r) => r.type === 'tag'), [filteredRefs]);
  const groupedLocal = useMemo(() => groupBranchesByPrefix(localBranches), [localBranches]);
  const groupedRemotes = useMemo(() => groupBranchesByPrefix(remoteBranches), [remoteBranches]);

  const toggleSection = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleFolder = (key: string) => {
    setOpenFolders((prev) => ({ ...prev, [key]: prev[key] === false }));
  };

  const renderBranchRow = (ref: GitWorkbenchRef, displayName: string, isRemote = false) => {
    const selected = activeRefFilter === ref.fullName;
    const isComparing = compareBaseRef === ref.name;
    const menu = (
      <Menu
        onClickMenuItem={(key, event) => {
          event?.stopPropagation?.();
          if (key === 'checkoutRemote') {
            onCheckoutRemote(ref);
            onClose?.();
          } else if (key === 'checkout') {
            onCheckoutBranch(ref.name);
            onClose?.();
          } else if (key === 'compare') {
            onSelectCompareBase(isComparing ? null : ref.name);
            onClose?.();
          } else if (key === 'filter') {
            onSelectRefFilter(ref.fullName);
            onClose?.();
          } else if (key === 'merge') {
            onMergeBranch(ref);
            onClose?.();
          } else if (key === 'rebase') {
            onRebaseOnto(ref);
            onClose?.();
          } else if (key === 'newBranch') {
            onCreateBranchFrom(ref.fullName);
            onClose?.();
          } else if (key === 'setUpstream') {
            onSetUpstream(ref);
            onClose?.();
          } else if (key === 'rename') {
            onRenameBranch(ref);
            onClose?.();
          } else if (key === 'delete') {
            onDeleteBranch(ref, false);
            onClose?.();
          } else if (key === 'forceDelete') {
            onDeleteBranch(ref, true);
            onClose?.();
          }
        }}
      >
        {isRemote && <Menu.Item key='checkoutRemote'>{t('gitDiff.sidebar.checkoutRemoteBranch')}</Menu.Item>}
        {!isRemote && !ref.current && <Menu.Item key='checkout'>{t('gitDiff.sidebar.checkoutBranch')}</Menu.Item>}
        {!ref.current && (
          <Menu.Item key='compare'>
            {isComparing ? t('gitDiff.compare.exit') : t('gitDiff.compare.compareWithBranch')}
          </Menu.Item>
        )}
        <Menu.Item key='filter'>{t('gitDiff.sidebar.filterCommits')}</Menu.Item>
        <Menu.Item key='newBranch'>{t('gitDiff.sidebar.newBranchFrom')}</Menu.Item>
        {!ref.current && <Menu.Item key='merge'>{t('gitDiff.sidebar.mergeIntoCurrent')}</Menu.Item>}
        {!ref.current && <Menu.Item key='rebase'>{t('gitDiff.sidebar.rebaseOnto')}</Menu.Item>}
        {!isRemote && remoteBranches.length > 0 && (
          <Menu.Item key='setUpstream'>{t('gitDiff.sidebar.setUpstream')}</Menu.Item>
        )}
        {!isRemote && <Menu.Item key='rename'>{t('gitDiff.sidebar.renameBranch')}</Menu.Item>}
        {!isRemote && !ref.current && <Menu.Item key='delete'>{t('gitDiff.sidebar.deleteBranch')}</Menu.Item>}
        {!isRemote && !ref.current && (
          <Menu.Item key='forceDelete' className='text-danger'>
            {t('gitDiff.sidebar.forceDeleteBranch')}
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
            'group flex items-center gap-6px px-8px py-5px rd-6px text-12px cursor-pointer select-none',
            selected ? 'bg-aou-2 text-t-primary font-500' : 'text-t-secondary hover:bg-fill-1 hover:text-t-primary'
          )}
          data-testid={`gitdiff-ref-${ref.name}`}
          onClick={() => {
            onSelectRefFilter(selected ? undefined : ref.fullName);
            onClose?.();
          }}
          onDoubleClick={() => {
            if (busy) return;
            if (isRemote) {
              onCheckoutRemote(ref);
            } else if (!ref.current) {
              onCheckoutBranch(ref.name);
            }
            onClose?.();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              onSelectRefFilter(selected ? undefined : ref.fullName);
              onClose?.();
            }
          }}
        >
          <BranchTwo size='13' className={classNames('shrink-0', ref.current ? 'text-primary' : 'opacity-70')} />
          <span
            className={classNames('flex-1 min-w-0 truncate', ref.current && 'font-600 text-t-primary')}
            title={!isRemote && ref.upstream ? `${ref.name} → ${ref.upstream}` : ref.name}
          >
            {displayName}
          </span>
          {ref.current && (
            <Tag size='small' color='arcoblue' className='!px-5px !h-16px !leading-16px text-10px shrink-0'>
              HEAD
            </Tag>
          )}
          {isComparing && (
            <Tag size='small' color='green' className='!px-5px !h-16px !leading-16px text-10px shrink-0'>
              vs
            </Tag>
          )}
          {(ref.ahead > 0 || ref.behind > 0) && (
            <span className='text-10px text-t-tertiary shrink-0 font-mono'>
              {ref.ahead > 0 ? `↑${ref.ahead}` : ''}
              {ref.behind > 0 ? `↓${ref.behind}` : ''}
            </span>
          )}
          <span onClick={(e) => e.stopPropagation()}>
            <Dropdown trigger='click' position='br' droplist={menu}>
              <Button
                size='mini'
                type='text'
                className='!w-18px !h-18px !p-0 opacity-0 group-hover:opacity-100'
                icon={<MoreOne size='13' />}
                aria-label={t('gitDiff.sidebar.moreActions')}
              />
            </Dropdown>
          </span>
        </div>
      </Dropdown>
    );
  };

  return (
    <div
      className='w-310px max-h-460px flex flex-col bg-2 border border-solid border-[var(--border-base)] rd-8px shadow-lg overflow-hidden'
      data-testid='gitdiff-branches-popover'
    >
      <div className='p-8px border-b border-solid border-[var(--border-base)] flex items-center gap-6px'>
        <Input
          size='mini'
          allowClear
          className='flex-1'
          prefix={<Search size='12' />}
          value={query}
          onChange={setQuery}
          placeholder={t('gitDiff.sidebar.searchRefs')}
        />
        <Tooltip content={t('gitDiff.toolbar.newBranch')} mini>
          <Button
            size='mini'
            type='outline'
            icon={<Plus size='12' />}
            aria-label={t('gitDiff.toolbar.newBranch')}
            data-testid='gitdiff-popover-new-branch'
            onClick={() => {
              onOpenCreateBranch();
              onClose?.();
            }}
          />
        </Tooltip>
        <Tooltip content={t('gitDiff.toolbar.newTag')} mini>
          <Button
            size='mini'
            type='text'
            icon={<TagIcon size='12' />}
            aria-label={t('gitDiff.toolbar.newTag')}
            data-testid='gitdiff-popover-new-tag'
            onClick={() => {
              onOpenCreateTag();
              onClose?.();
            }}
          />
        </Tooltip>
      </div>

      <div className='flex-1 min-h-0 overflow-y-auto p-6px flex flex-col gap-8px'>
        {/* Local Branches */}
        <div className='flex flex-col gap-1px'>
          <Button
            type='text'
            long
            size='small'
            className={classNames(ROW_BUTTON_CLASS, '!h-28px !text-12px !font-600 !text-t-secondary')}
            icon={openSections.local ? <Down size='13' /> : <Right size='13' />}
            onClick={() => toggleSection('local')}
          >
            <span className='min-w-0 truncate'>
              {t('gitDiff.sidebar.localBranches')} ({localBranches.length})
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
                      className={classNames(ROW_BUTTON_CLASS, '!h-26px !text-12px !text-t-secondary')}
                      icon={expanded ? <FolderOpen size='13' /> : <FolderClose size='13' />}
                      onClick={() => toggleFolder(`local:${group.prefix}`)}
                    >
                      <span className='min-w-0 truncate'>{group.prefix}</span>
                      <span className='ms-auto shrink-0 text-10px text-t-tertiary'>{group.branches.length}</span>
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
        <div className='flex flex-col gap-1px'>
          <Button
            type='text'
            long
            size='small'
            className={classNames(ROW_BUTTON_CLASS, '!h-28px !text-12px !font-600 !text-t-secondary')}
            icon={openSections.remotes ? <Down size='13' /> : <Right size='13' />}
            onClick={() => toggleSection('remotes')}
          >
            <span className='min-w-0 truncate'>
              {t('gitDiff.sidebar.remotes')} ({remoteBranches.length})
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
                      className={classNames(ROW_BUTTON_CLASS, '!h-26px !text-12px !text-t-secondary')}
                      icon={<LinkCloud size='13' />}
                      onClick={() => toggleFolder(`remote:${group.prefix}`)}
                    >
                      <span className='min-w-0 truncate'>{group.prefix}</span>
                      <span className='ms-auto shrink-0 text-10px text-t-tertiary'>{group.branches.length}</span>
                    </Button>
                    {expanded && (
                      <div className='ps-12px flex flex-col gap-1px'>
                        {group.branches.map((ref) =>
                          renderBranchRow(ref, ref.name.slice(group.prefix.length + 1), true)
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Tags */}
        {tags.length > 0 && (
          <div className='flex flex-col gap-1px'>
            <Button
              type='text'
              long
              size='small'
              className={classNames(ROW_BUTTON_CLASS, '!h-28px !text-12px !font-600 !text-t-secondary')}
              icon={openSections.tags ? <Down size='13' /> : <Right size='13' />}
              onClick={() => toggleSection('tags')}
            >
              <span className='min-w-0 truncate'>
                {t('gitDiff.sidebar.tags')} ({tags.length})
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
                          onClose?.();
                        } else if (key === 'push') {
                          onPushTag(tag);
                          onClose?.();
                        } else if (key === 'delete') {
                          onDeleteTag(tag);
                          onClose?.();
                        }
                      }}
                    >
                      <Menu.Item key='filter'>{t('gitDiff.sidebar.filterCommits')}</Menu.Item>
                      {hasRemote && <Menu.Item key='push'>{t('gitDiff.sidebar.pushTag')}</Menu.Item>}
                      <Menu.Item key='delete' className='text-danger'>
                        {t('gitDiff.sidebar.deleteTag')}
                      </Menu.Item>
                    </Menu>
                  );
                  return (
                    <Dropdown key={tag.fullName} trigger='contextMenu' droplist={tagMenu}>
                      <div
                        role='button'
                        tabIndex={0}
                        className='flex items-center gap-6px px-8px py-4px rd-6px text-12px text-t-secondary hover:bg-fill-1 cursor-pointer'
                        onClick={() => {
                          onSelectRefFilter(tag.fullName);
                          onClose?.();
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            onSelectRefFilter(tag.fullName);
                            onClose?.();
                          }
                        }}
                      >
                        <TagIcon size='13' className='shrink-0 text-warning' />
                        <span className='flex-1 min-w-0 truncate'>{tag.name}</span>
                      </div>
                    </Dropdown>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Worktrees */}
        {worktrees.length > 0 && (
          <div className='flex flex-col gap-1px'>
            <Button
              type='text'
              long
              size='small'
              className={classNames(ROW_BUTTON_CLASS, '!h-28px !text-12px !font-600 !text-t-secondary')}
              icon={openSections.worktrees ? <Down size='13' /> : <Right size='13' />}
              onClick={() => toggleSection('worktrees')}
            >
              <span className='min-w-0 truncate'>
                {t('gitDiff.sidebar.worktrees')} ({worktrees.length})
              </span>
            </Button>
            {openSections.worktrees && (
              <div className='flex flex-col gap-2px px-6px'>
                {worktrees.map((wt) => (
                  <Tooltip key={wt.path} content={wt.path} mini position='right'>
                    <div className='flex items-center gap-6px px-6px py-4px text-12px text-t-secondary'>
                      <TreeList size='13' className='shrink-0 opacity-70' />
                      <span className='flex-1 min-w-0 truncate'>{wt.branch || wt.head?.slice(0, 7) || wt.path}</span>
                      {wt.main && (
                        <Tag size='small' className='!px-4px !h-16px !leading-16px text-10px'>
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
      </div>
    </div>
  );
};
