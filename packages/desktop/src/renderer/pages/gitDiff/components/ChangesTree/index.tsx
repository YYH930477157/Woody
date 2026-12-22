/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Dropdown, Empty, Input, Menu, Modal, Radio, Tooltip } from '@arco-design/web-react';
import {
  Caution,
  CheckOne,
  Filter,
  Search,
  Down,
  FolderClose,
  FolderOpen,
  ListView,
  Minus,
  Plus,
  Right,
  TreeList,
  Undo,
} from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { GitBranchCompareResult, GitWorkingFile } from '@/common/types/sourceControl/workingTreeTypes';
import {
  buildCompactChangesTree,
  mergeDirectWorkingChanges,
  toSectionEntries,
  type ChangeEntryItem,
  type CompactFileNode,
  type CompactFolderNode,
} from './treeModel';
import { useDiffPreference } from '../../store/useDiffPreference';
import styles from './ChangesTree.module.css';

export type CommitTakeStrategy = 'direct' | 'staging';

export type WorkingSelection = {
  section: 'conflicted' | 'direct' | 'unstaged' | 'staged' | 'compare';
  file: GitWorkingFile;
};

export type ChangesTreeProps = {
  commitStrategy: CommitTakeStrategy;
  onChangeCommitStrategy: (strategy: CommitTakeStrategy) => void;
  conflicted: GitWorkingFile[];
  unstaged: GitWorkingFile[];
  staged: GitWorkingFile[];
  compareResult?: GitBranchCompareResult | null;
  selected: WorkingSelection | null;
  /** Paths checked for commit in Direct mode. */
  checkedDirect: ReadonlySet<string>;
  added?: ReadonlySet<string>;
  reviewed?: ReadonlyMap<string, string>;
  /** Files that currently have a partial subset of lines/hunks selected (renders indeterminate checkbox). */
  partialDirectPaths?: ReadonlySet<string>;
  checkedUnstaged: ReadonlySet<string>;
  checkedStaged: ReadonlySet<string>;
  busy: boolean;
  onSelect: (selection: WorkingSelection) => void;
  onChangeCheckedDirect: (next: Set<string>, reset?: readonly string[]) => void;
  onChangeCheckedUnstaged: (next: Set<string>) => void;
  onChangeCheckedStaged: (next: Set<string>) => void;
  onStage: (paths: string[]) => void;
  onUnstage: (paths: string[]) => void;
  onDiscard: (files: GitWorkingFile[]) => void;
  onInspectFile: (filePath: string, mode: 'fileLog' | 'fileBlame') => void;
};

function statusColor(code: string): string {
  if (code === 'A' || code === '?') return 'text-success';
  if (code === 'D' || code === 'U') return 'text-danger';
  if (code === 'R') return 'text-primary';
  return 'text-warning';
}

/**
 * DiffCode-style Local Changes Tree & List:
 * - Supports Folder Tree (with single-child directory compaction) and Flat view
 * - Displays per-file `+add / -del` line counts
 * - Supports Direct Commit mode (tick files/folders without touching `.git/index`) and Staging Area mode
 * - Supports Branch Compare mode (`Compare with Branch`)
 */
export const ChangesTree: React.FC<ChangesTreeProps> = ({
  commitStrategy,
  onChangeCommitStrategy,
  conflicted,
  unstaged,
  staged,
  compareResult,
  selected,
  checkedDirect,
  added,
  reviewed,
  partialDirectPaths,
  checkedUnstaged,
  checkedStaged,
  busy,
  onSelect,
  onChangeCheckedDirect,
  onChangeCheckedUnstaged,
  onChangeCheckedStaged,
  onStage,
  onUnstage,
  onDiscard,
  onInspectFile,
}) => {
  const { t } = useTranslation();
  const [viewStyle, setViewStyle] = useDiffPreference<'tree' | 'flat'>(
    'tree',
    'tree',
    (v) => v === 'tree' || v === 'flat'
  );
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const lastClickedIdxRef = useRef<Record<string, number | null>>({});

  const [query, setQuery] = useState('');
  const [onlyChecked, setOnlyChecked] = useState(false);
  const directEntries = useMemo(
    () =>
      mergeDirectWorkingChanges(staged, unstaged).filter(
        (entry) =>
          (!onlyChecked || checkedDirect.has(entry.path)) &&
          entry.path.toLowerCase().includes(query.trim().toLowerCase())
      ),
    [staged, unstaged, query, onlyChecked, checkedDirect]
  );
  const unstagedEntries = useMemo(() => toSectionEntries(unstaged, false), [unstaged]);
  const stagedEntries = useMemo(() => toSectionEntries(staged, true), [staged]);
  const compareEntries = useMemo<ChangeEntryItem[]>(() => {
    if (!compareResult) return [];
    return compareResult.files.map((f) => {
      const idx = f.path.lastIndexOf('/');
      const rawFile: GitWorkingFile = {
        path: f.path,
        oldPath: f.oldPath,
        xy: f.untracked ? '??' : ` ${f.status}`,
        indexStatus: '',
        worktreeStatus: f.status,
        conflicted: false,
        untracked: f.untracked,
        additions: f.additions,
        deletions: f.deletions,
        binary: f.binary,
      };
      return {
        path: f.path,
        oldPath: f.oldPath,
        basename: idx >= 0 ? f.path.slice(idx + 1) : f.path,
        dirname: idx >= 0 ? f.path.slice(0, idx) : '',
        status: f.status,
        untracked: f.untracked,
        staged: false,
        unstaged: true,
        additions: f.additions,
        deletions: f.deletions,
        binary: f.binary,
        rawFile,
      };
    });
  }, [compareResult]);

  const confirmDiscard = (files: GitWorkingFile[]) => {
    if (files.length === 0) return;
    Modal.confirm({
      title: t('gitDiff.workingCopy.discardConfirmTitle'),
      content:
        files.length === 1
          ? t('gitDiff.workingCopy.discardConfirmSingle', { file: files[0].path })
          : t('gitDiff.workingCopy.discardConfirmMany', { count: files.length }),
      okText: t('gitDiff.workingCopy.discard'),
      cancelText: t('common.cancel'),
      okButtonProps: { status: 'danger' },
      onOk: () => onDiscard(files),
    });
  };

  const toggleItemChecked = (
    section: 'direct' | 'unstaged' | 'staged',
    entries: readonly ChangeEntryItem[],
    index: number,
    checked: boolean,
    shiftKey: boolean
  ) => {
    const anchor = lastClickedIdxRef.current[section];
    const first = shiftKey && anchor != null && anchor >= 0 && anchor < entries.length ? anchor : index;
    lastClickedIdxRef.current[section] = index;
    togglePaths(
      section,
      entries.slice(Math.min(first, index), Math.max(first, index) + 1).map((item) => item.path),
      checked
    );
  };

  const togglePaths = (section: 'direct' | 'unstaged' | 'staged', paths: readonly string[], checked: boolean) => {
    const next = new Set(
      section === 'direct' ? checkedDirect : section === 'unstaged' ? checkedUnstaged : checkedStaged
    );
    for (const path of paths) {
      if (checked) next.add(path);
      else next.delete(path);
    }
    if (section === 'direct') onChangeCheckedDirect(next, paths);
    else if (section === 'unstaged') onChangeCheckedUnstaged(next);
    else onChangeCheckedStaged(next);
  };

  const renderEntryRow = (
    entry: ChangeEntryItem,
    section: WorkingSelection['section'],
    flatIndex: number,
    allEntries: readonly ChangeEntryItem[],
    depth = 0,
    showDirHint = true
  ) => {
    const isSelected = selected?.section === section && selected.file.path === entry.path;
    const checkedSet =
      section === 'direct'
        ? checkedDirect
        : section === 'unstaged'
          ? checkedUnstaged
          : section === 'staged'
            ? checkedStaged
            : null;
    const isChecked = Boolean(checkedSet?.has(entry.path));
    const isIndeterminate = section === 'direct' && isChecked && Boolean(partialDirectPaths?.has(entry.path));
    const isNestedRepo = Boolean(entry.untracked && entry.path.endsWith('/'));

    const checkedEntriesInSection = checkedSet ? allEntries.filter((e) => checkedSet.has(e.path)) : [];
    const discardable = checkedEntriesInSection.filter((e) => e.unstaged && !e.path.endsWith('/'));
    const bulkActive = isChecked && checkedEntriesInSection.length > 1;

    const menu = (
      <Menu
        onClickMenuItem={(key, event) => {
          event?.stopPropagation?.();
          if (key === 'stage') onStage([entry.path]);
          else if (key === 'stageSelected') onStage(checkedEntriesInSection.map((e) => e.path));
          else if (key === 'unstage') onUnstage([entry.path]);
          else if (key === 'unstageSelected') onUnstage(checkedEntriesInSection.map((e) => e.path));
          else if (key === 'discard') confirmDiscard([entry.rawFile]);
          else if (key === 'discardSelected') confirmDiscard(discardable.map((e) => e.rawFile));
          else if (key === 'fileLog') onInspectFile(entry.path, 'fileLog');
          else if (key === 'fileBlame') onInspectFile(entry.path, 'fileBlame');
        }}
      >
        {section === 'unstaged' && <Menu.Item key='stage'>{t('gitDiff.workingCopy.stageFile')}</Menu.Item>}
        {section === 'unstaged' && bulkActive && (
          <Menu.Item key='stageSelected'>
            {t('gitDiff.workingCopy.stageSelected', { count: checkedEntriesInSection.length })}
          </Menu.Item>
        )}
        {section === 'staged' && <Menu.Item key='unstage'>{t('gitDiff.workingCopy.unstageFile')}</Menu.Item>}
        {section === 'staged' && bulkActive && (
          <Menu.Item key='unstageSelected'>
            {t('gitDiff.workingCopy.unstageSelected', { count: checkedEntriesInSection.length })}
          </Menu.Item>
        )}
        {(section === 'unstaged' || section === 'direct') && !isNestedRepo && entry.unstaged && (
          <Menu.Item key='discard' className='text-danger'>
            {t('gitDiff.workingCopy.discardFile')}
          </Menu.Item>
        )}
        {(section === 'unstaged' || section === 'direct') && bulkActive && discardable.length > 0 && (
          <Menu.Item key='discardSelected' className='text-danger'>
            {t('gitDiff.workingCopy.discardSelected', { count: discardable.length })}
          </Menu.Item>
        )}
        {!entry.untracked && <Menu.Item key='fileLog'>{t('gitDiff.inspector.fileLog')}</Menu.Item>}
        {!entry.untracked && <Menu.Item key='fileBlame'>{t('gitDiff.inspector.blame')}</Menu.Item>}
      </Menu>
    );

    return (
      <Dropdown key={`${section}:${entry.path}`} trigger='contextMenu' droplist={menu}>
        <div
          role='button'
          tabIndex={0}
          style={depth > 0 ? { paddingLeft: `${6 + depth * 14}px` } : undefined}
          className={classNames('group', styles.fileRow, isSelected && styles.fileRowSelected)}
          data-testid={`gitdiff-${section}-file`}
          title={entry.oldPath ? `${entry.oldPath} → ${entry.path}` : entry.path}
          onClick={() => onSelect({ section, file: entry.rawFile })}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === 'Enter') onSelect({ section, file: entry.rawFile });
            if (e.key === ' ' && !busy && (section === 'direct' || section === 'unstaged' || section === 'staged')) {
              e.preventDefault();
              toggleItemChecked(section, allEntries, flatIndex, !isChecked, e.shiftKey);
            }
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              const rows = Array.from(
                e.currentTarget
                  .closest('section')
                  ?.querySelectorAll<HTMLElement>(`[data-testid="gitdiff-${section}-file"]`) ?? []
              );
              const next = rows[rows.indexOf(e.currentTarget) + (e.key === 'ArrowUp' ? -1 : 1)];
              next?.focus();
              next?.click();
            }
          }}
        >
          {(section === 'direct' || section === 'unstaged' || section === 'staged') && (
            <span className='inline-flex items-center shrink-0' onClick={(e) => e.stopPropagation()}>
              <Checkbox
                checked={isChecked}
                indeterminate={isIndeterminate}
                disabled={busy}
                aria-label={t('gitDiff.workingCopy.selectFile', { file: entry.path })}
                data-testid={`gitdiff-${section}-checkbox-${flatIndex}`}
                onChange={(checked, event) =>
                  toggleItemChecked(
                    section,
                    allEntries,
                    flatIndex,
                    checked,
                    Boolean((event as unknown as { shiftKey?: boolean } | undefined)?.shiftKey)
                  )
                }
              />
            </span>
          )}

          <span className={classNames(styles.statusBadge, statusColor(entry.status))}>{entry.status}</span>
          {section === 'direct' && reviewed?.has(entry.path) && (
            <span className='text-success' title={t('gitDiff.workingCopy.reviewed')}>
              <CheckOne size='12' />
            </span>
          )}
          {section === 'direct' && added?.has(entry.path) && (
            <span className='text-11px text-primary'>{t('gitDiff.workingCopy.newChange')}</span>
          )}
          <span className={styles.fileName}>{entry.basename}</span>
          {showDirHint && entry.dirname ? (
            <span className={styles.dirHint}>{entry.dirname}</span>
          ) : (
            <span className='flex-1' />
          )}

          {entry.additions !== undefined && entry.additions > 0 && (
            <span className={styles.numAdd}>+{entry.additions}</span>
          )}
          {entry.deletions !== undefined && entry.deletions > 0 && (
            <span className={styles.numDel}>-{entry.deletions}</span>
          )}

          <div className='flex items-center gap-2px shrink-0 opacity-0 group-hover:opacity-100'>
            {section === 'unstaged' && (
              <Tooltip content={t('gitDiff.workingCopy.stageFile')} mini>
                <Button
                  size='mini'
                  type='text'
                  disabled={busy}
                  className='!w-18px !h-18px !p-0'
                  icon={<Plus size='11' />}
                  aria-label={t('gitDiff.workingCopy.stageFile')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onStage([entry.path]);
                  }}
                />
              </Tooltip>
            )}
            {section === 'staged' && (
              <Tooltip content={t('gitDiff.workingCopy.unstageFile')} mini>
                <Button
                  size='mini'
                  type='text'
                  disabled={busy}
                  className='!w-18px !h-18px !p-0'
                  icon={<Minus size='11' />}
                  aria-label={t('gitDiff.workingCopy.unstageFile')}
                  onClick={(e) => {
                    e.stopPropagation();
                    onUnstage([entry.path]);
                  }}
                />
              </Tooltip>
            )}
            {(section === 'unstaged' || section === 'direct') && !isNestedRepo && entry.unstaged && (
              <Tooltip content={t('gitDiff.workingCopy.discardFile')} mini>
                <Button
                  size='mini'
                  type='text'
                  status='danger'
                  disabled={busy}
                  className='!w-18px !h-18px !p-0'
                  icon={<Undo size='11' />}
                  aria-label={t('gitDiff.workingCopy.discardFile')}
                  onClick={(e) => {
                    e.stopPropagation();
                    confirmDiscard([entry.rawFile]);
                  }}
                />
              </Tooltip>
            )}
          </div>
        </div>
      </Dropdown>
    );
  };

  const renderTreeNodes = (
    nodes: ReadonlyArray<CompactFolderNode | CompactFileNode>,
    section: 'direct' | 'unstaged' | 'staged' | 'compare',
    allEntries: readonly ChangeEntryItem[],
    indexByPath: ReadonlyMap<string, number>,
    depth = 0
  ): React.ReactNode => {
    const checkedSet =
      section === 'direct'
        ? checkedDirect
        : section === 'unstaged'
          ? checkedUnstaged
          : section === 'staged'
            ? checkedStaged
            : null;

    return nodes.map((node) => {
      if (node.kind === 'file') {
        const flatIdx = indexByPath.get(node.item.path) ?? 0;
        return renderEntryRow(node.item, section, flatIdx, allEntries, depth, false);
      }

      const folderKey = `${section}:${node.key}`;
      const collapsed = Boolean(collapsedFolders[folderKey]) && !(section === 'direct' && (query || onlyChecked));
      const checkedInFolder = checkedSet ? node.descendantPaths.filter((p) => checkedSet.has(p)).length : 0;
      const allFolderChecked =
        node.descendantPaths.length > 0 &&
        checkedInFolder === node.descendantPaths.length &&
        !(section === 'direct' && node.descendantPaths.some((path) => partialDirectPaths?.has(path)));
      const someFolderChecked = checkedInFolder > 0 && !allFolderChecked;

      return (
        <div key={folderKey} className='flex flex-col'>
          <div
            role='button'
            tabIndex={0}
            style={depth > 0 ? { paddingLeft: `${6 + depth * 14}px` } : undefined}
            className={styles.folderRow}
            data-testid={`gitdiff-folder-${node.label}`}
            onClick={() => setCollapsedFolders((prev) => ({ ...prev, [folderKey]: !prev[folderKey] }))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') setCollapsedFolders((prev) => ({ ...prev, [folderKey]: !prev[folderKey] }));
            }}
          >
            {section !== 'compare' && (
              <span className='inline-flex items-center shrink-0' onClick={(e) => e.stopPropagation()}>
                <Checkbox
                  checked={allFolderChecked}
                  indeterminate={someFolderChecked}
                  disabled={busy}
                  onChange={(checked) => togglePaths(section, node.descendantPaths, checked)}
                />
              </span>
            )}
            {collapsed ? <Right size='12' /> : <Down size='12' />}
            {collapsed ? <FolderClose size='13' /> : <FolderOpen size='13' />}
            <span className='truncate font-500'>{node.label}</span>
            <span className='ms-auto text-10px text-t-tertiary shrink-0'>{node.descendantPaths.length}</span>
          </div>
          {!collapsed && renderTreeNodes(node.children, section, allEntries, indexByPath, depth + 1)}
        </div>
      );
    });
  };

  const renderSectionBody = (
    entries: readonly ChangeEntryItem[],
    section: 'direct' | 'unstaged' | 'staged' | 'compare',
    emptyText: string
  ) => {
    if (entries.length === 0) {
      return <Empty className='py-16px' description={emptyText} />;
    }
    if (viewStyle === 'flat') {
      return entries.map((entry, idx) => renderEntryRow(entry, section, idx, entries, 0, true));
    }
    const indexByPath = new Map(entries.map((e, i) => [e.path, i]));
    const tree = buildCompactChangesTree(entries);
    return renderTreeNodes(tree, section, entries, indexByPath, 0);
  };

  const checkedUnstagedFiles = unstaged.filter((f) => checkedUnstaged.has(f.path));
  const checkedStagedFiles = staged.filter((f) => checkedStaged.has(f.path));
  const checkedDirectEntries = directEntries.filter((e) => checkedDirect.has(e.path));

  const discardableDirect = checkedDirectEntries.filter((e) => e.unstaged && !e.path.endsWith('/'));
  const hasPartial = checkedDirectEntries.some((e) => partialDirectPaths?.has(e.path));
  return (
    <div className={styles.root} data-testid='gitdiff-changes-tree'>
      <div className={styles.toolbar}>
        {!compareResult ? (
          <Radio.Group
            type='button'
            size='mini'
            value={commitStrategy}
            onChange={(val) => onChangeCommitStrategy(val as CommitTakeStrategy)}
          >
            <Radio value='direct'>{t('gitDiff.workingCopy.directMode')}</Radio>
            <Radio value='staging'>{t('gitDiff.workingCopy.stagingMode')}</Radio>
          </Radio.Group>
        ) : (
          <span className='text-11px font-600 text-primary truncate' data-testid='gitdiff-compare-header'>
            {t('gitDiff.compare.header', { base: compareResult.baseRef, count: compareEntries.length })}
          </span>
        )}

        <div className='flex items-center gap-2px shrink-0'>
          <Tooltip content={t('gitDiff.workingCopy.treeView')} mini>
            <Button
              size='mini'
              type={viewStyle === 'tree' ? 'primary' : 'text'}
              icon={<TreeList size='12' />}
              aria-label={t('gitDiff.workingCopy.treeView')}
              data-testid='gitdiff-view-tree'
              onClick={() => setViewStyle('tree')}
            />
          </Tooltip>
          <Tooltip content={t('gitDiff.workingCopy.flatView')} mini>
            <Button
              size='mini'
              type={viewStyle === 'flat' ? 'primary' : 'text'}
              icon={<ListView size='12' />}
              aria-label={t('gitDiff.workingCopy.flatView')}
              data-testid='gitdiff-view-flat'
              onClick={() => setViewStyle('flat')}
            />
          </Tooltip>
        </div>
      </div>

      {!compareResult && commitStrategy === 'direct' && (
        <div className={styles.toolbar}>
          <Input
            size='mini'
            allowClear
            prefix={<Search size='12' />}
            placeholder={t('gitDiff.workingCopy.filterPath')}
            value={query}
            onChange={(value) => {
              setQuery(value);
              lastClickedIdxRef.current.direct = null;
            }}
          />
          <Tooltip content={t('gitDiff.workingCopy.onlyChecked')} mini>
            <Button
              size='mini'
              type={onlyChecked ? 'primary' : 'text'}
              icon={<Filter size='12' />}
              aria-pressed={onlyChecked}
              aria-label={t('gitDiff.workingCopy.onlyChecked')}
              onClick={() => {
                setOnlyChecked(!onlyChecked);
                lastClickedIdxRef.current.direct = null;
              }}
            />
          </Tooltip>
        </div>
      )}
      <div className={styles.sectionList}>
        {conflicted.length > 0 && !compareResult && (
          <section className={classNames(styles.sectionBlock, 'max-h-160px')}>
            <div className={styles.sectionHeader}>
              <span className='flex items-center gap-4px text-danger'>
                <Caution size='12' />
                {t('gitDiff.workingCopy.conflicted')} ({conflicted.length})
              </span>
            </div>
            <div className={styles.itemsScroll}>
              {toSectionEntries(conflicted, false).map((entry, idx, arr) =>
                renderEntryRow(entry, 'conflicted', idx, arr, 0, true)
              )}
            </div>
          </section>
        )}

        {compareResult ? (
          <section className={styles.sectionBlockGrow}>
            <div className={styles.itemsScroll}>
              {renderSectionBody(compareEntries, 'compare', t('gitDiff.compare.empty'))}
            </div>
          </section>
        ) : commitStrategy === 'direct' ? (
          <section className={styles.sectionBlockGrow}>
            <div className={styles.sectionHeader}>
              <span className='flex items-center gap-6px min-w-0'>
                <Checkbox
                  checked={directEntries.length > 0 && checkedDirectEntries.length === directEntries.length}
                  indeterminate={
                    hasPartial ||
                    (checkedDirectEntries.length > 0 && checkedDirectEntries.length < directEntries.length)
                  }
                  disabled={busy || directEntries.length === 0}
                  aria-label={t('gitDiff.workingCopy.selectAllChanges')}
                  data-testid='gitdiff-select-all-direct'
                  onChange={(checked) =>
                    togglePaths(
                      'direct',
                      directEntries.map((e) => e.path),
                      checked
                    )
                  }
                />
                <span className='truncate'>
                  {t('gitDiff.workingCopy.changes')} ({checkedDirectEntries.length}/{directEntries.length})
                </span>
              </span>
              {discardableDirect.length > 0 && (
                <Tooltip content={t('gitDiff.workingCopy.discardSelected', { count: discardableDirect.length })} mini>
                  <Button
                    size='mini'
                    type='text'
                    status='danger'
                    disabled={busy}
                    icon={<Undo size='12' />}
                    aria-label={t('gitDiff.workingCopy.discardSelected', { count: discardableDirect.length })}
                    data-testid='gitdiff-discard-direct-selected'
                    onClick={() => confirmDiscard(discardableDirect.map((e) => e.rawFile))}
                  />
                </Tooltip>
              )}
            </div>
            <div className={styles.itemsScroll}>
              {renderSectionBody(
                directEntries,
                'direct',
                query || onlyChecked ? t('gitDiff.inspector.noSearchMatches') : t('gitDiff.compact.cleanTree')
              )}
            </div>
          </section>
        ) : (
          <>
            <section className={styles.sectionBlockGrow}>
              <div className={styles.sectionHeader}>
                <span className='flex items-center gap-6px min-w-0'>
                  <Checkbox
                    checked={unstaged.length > 0 && checkedUnstagedFiles.length === unstaged.length}
                    indeterminate={checkedUnstagedFiles.length > 0 && checkedUnstagedFiles.length < unstaged.length}
                    disabled={busy || unstaged.length === 0}
                    aria-label={t('gitDiff.workingCopy.selectAllUnstaged')}
                    data-testid='gitdiff-select-all-unstaged'
                    onChange={(checked) =>
                      onChangeCheckedUnstaged(checked ? new Set(unstaged.map((f) => f.path)) : new Set())
                    }
                  />
                  <span className='truncate'>
                    {t('gitDiff.workingCopy.unstaged')} (
                    {checkedUnstagedFiles.length > 0
                      ? `${checkedUnstagedFiles.length}/${unstaged.length}`
                      : unstaged.length}
                    )
                  </span>
                </span>
                <div className='flex items-center gap-2px shrink-0'>
                  {checkedUnstagedFiles.length > 0 ? (
                    <>
                      <Button
                        size='mini'
                        type='primary'
                        disabled={busy}
                        icon={<Plus size='12' />}
                        data-testid='gitdiff-stage-selected'
                        onClick={() => onStage(checkedUnstagedFiles.map((f) => f.path))}
                      >
                        {t('gitDiff.workingCopy.stageSelected', { count: checkedUnstagedFiles.length })}
                      </Button>
                      <Button
                        size='mini'
                        type='text'
                        status='danger'
                        disabled={busy}
                        icon={<Undo size='12' />}
                        data-testid='gitdiff-discard-selected'
                        onClick={() => confirmDiscard(checkedUnstagedFiles)}
                      />
                    </>
                  ) : (
                    <>
                      <Button
                        size='mini'
                        type='text'
                        disabled={busy || unstaged.length === 0}
                        icon={<Plus size='12' />}
                        data-testid='gitdiff-stage-all'
                        onClick={() => onStage(unstaged.map((f) => f.path))}
                      >
                        {t('gitDiff.workingCopy.stageAll')}
                      </Button>
                      <Button
                        size='mini'
                        type='text'
                        status='danger'
                        disabled={busy || unstaged.length === 0}
                        icon={<Undo size='12' />}
                        onClick={() => confirmDiscard(unstaged)}
                      />
                    </>
                  )}
                </div>
              </div>
              <div className={styles.itemsScroll}>
                {renderSectionBody(unstagedEntries, 'unstaged', t('gitDiff.workingCopy.noUnstaged'))}
              </div>
            </section>

            <section className={styles.sectionBlockGrow}>
              <div className={styles.sectionHeader}>
                <span className='flex items-center gap-6px min-w-0'>
                  <Checkbox
                    checked={staged.length > 0 && checkedStagedFiles.length === staged.length}
                    indeterminate={checkedStagedFiles.length > 0 && checkedStagedFiles.length < staged.length}
                    disabled={busy || staged.length === 0}
                    aria-label={t('gitDiff.workingCopy.selectAllStaged')}
                    data-testid='gitdiff-select-all-staged'
                    onChange={(checked) =>
                      onChangeCheckedStaged(checked ? new Set(staged.map((f) => f.path)) : new Set())
                    }
                  />
                  <span className='truncate'>
                    {t('gitDiff.workingCopy.staged')} (
                    {checkedStagedFiles.length > 0 ? `${checkedStagedFiles.length}/${staged.length}` : staged.length})
                  </span>
                </span>
                {checkedStagedFiles.length > 0 ? (
                  <Button
                    size='mini'
                    type='outline'
                    disabled={busy}
                    icon={<Minus size='12' />}
                    data-testid='gitdiff-unstage-selected'
                    onClick={() => onUnstage(checkedStagedFiles.map((f) => f.path))}
                  >
                    {t('gitDiff.workingCopy.unstageSelected', { count: checkedStagedFiles.length })}
                  </Button>
                ) : (
                  <Button
                    size='mini'
                    type='text'
                    disabled={busy || staged.length === 0}
                    icon={<Minus size='12' />}
                    data-testid='gitdiff-unstage-all'
                    onClick={() => onUnstage(staged.map((f) => f.path))}
                  >
                    {t('gitDiff.workingCopy.unstageAll')}
                  </Button>
                )}
              </div>
              <div className={styles.itemsScroll}>
                {renderSectionBody(stagedEntries, 'staged', t('gitDiff.workingCopy.noStaged'))}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
};
