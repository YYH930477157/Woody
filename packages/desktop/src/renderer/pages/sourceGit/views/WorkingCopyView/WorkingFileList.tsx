/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useRef } from 'react';
import { Button, Checkbox, Dropdown, Empty, Menu, Modal, Tooltip } from '@arco-design/web-react';
import { Caution, Minus, Plus, Undo } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { GitWorkingFile } from '@/common/types/sourceControl/workingTreeTypes';
import styles from './WorkingCopyView.module.css';

export type WorkingSelection = {
  section: 'conflicted' | 'unstaged' | 'staged';
  file: GitWorkingFile;
};

export type WorkingFileListProps = {
  conflicted: GitWorkingFile[];
  unstaged: GitWorkingFile[];
  staged: GitWorkingFile[];
  selected: WorkingSelection | null;
  checkedUnstaged: ReadonlySet<string>;
  checkedStaged: ReadonlySet<string>;
  busy: boolean;
  onSelect: (selection: WorkingSelection) => void;
  onChangeCheckedUnstaged: (next: Set<string>) => void;
  onChangeCheckedStaged: (next: Set<string>) => void;
  onStage: (paths: string[]) => void;
  onUnstage: (paths: string[]) => void;
  onDiscard: (files: GitWorkingFile[]) => void;
  onInspectFile: (filePath: string, mode: 'fileLog' | 'fileBlame') => void;
};

const statusColor = (code: string): string => {
  if (code === 'A' || code === '?') return 'text-success';
  if (code === 'D') return 'text-danger';
  if (code === 'U') return 'text-danger';
  if (code === 'R') return 'text-primary';
  return 'text-warning';
};

/**
 * SourceGit-style Working Copy split list:
 * Conflicted (when present), Unstaged Changes, and Staged Changes.
 * Supports multi-file checkbox selection (including Shift-range), single-file and bulk
 * Stage / Unstage / Discard, plus right-click File Log & Blame.
 */
export const WorkingFileList: React.FC<WorkingFileListProps> = ({
  conflicted,
  unstaged,
  staged,
  selected,
  checkedUnstaged,
  checkedStaged,
  busy,
  onSelect,
  onChangeCheckedUnstaged,
  onChangeCheckedStaged,
  onStage,
  onUnstage,
  onDiscard,
  onInspectFile,
}) => {
  const { t } = useTranslation();
  const lastClickedIdxRef = useRef<{ unstaged: number | null; staged: number | null }>({
    unstaged: null,
    staged: null,
  });

  const checkedUnstagedFiles = unstaged.filter((file) => checkedUnstaged.has(file.path));
  const checkedStagedFiles = staged.filter((file) => checkedStaged.has(file.path));
  const allUnstagedChecked = unstaged.length > 0 && checkedUnstagedFiles.length === unstaged.length;
  const someUnstagedChecked = checkedUnstagedFiles.length > 0 && !allUnstagedChecked;
  const allStagedChecked = staged.length > 0 && checkedStagedFiles.length === staged.length;
  const someStagedChecked = checkedStagedFiles.length > 0 && !allStagedChecked;

  const toggleItemChecked = (
    section: 'unstaged' | 'staged',
    list: GitWorkingFile[],
    index: number,
    checked: boolean,
    shiftKey: boolean
  ) => {
    const current = section === 'unstaged' ? checkedUnstaged : checkedStaged;
    const onChange = section === 'unstaged' ? onChangeCheckedUnstaged : onChangeCheckedStaged;
    const next = new Set(current);
    const anchor = lastClickedIdxRef.current[section];
    if (shiftKey && anchor !== null && anchor >= 0 && anchor < list.length) {
      const start = Math.min(anchor, index);
      const end = Math.max(anchor, index);
      for (let i = start; i <= end; i += 1) {
        if (checked) next.add(list[i].path);
        else next.delete(list[i].path);
      }
    } else {
      const path = list[index]?.path;
      if (path) {
        if (checked) next.add(path);
        else next.delete(path);
      }
    }
    lastClickedIdxRef.current[section] = index;
    onChange(next);
  };

  const confirmDiscard = (files: GitWorkingFile[]) => {
    if (files.length === 0) return;
    Modal.confirm({
      title: t('sourceGit.workingCopy.discardConfirmTitle'),
      content:
        files.length === 1
          ? t('sourceGit.workingCopy.discardConfirmSingle', { file: files[0].path })
          : t('sourceGit.workingCopy.discardConfirmMany', { count: files.length }),
      okText: t('sourceGit.workingCopy.discard'),
      cancelText: t('common.cancel'),
      okButtonProps: { status: 'danger' },
      onOk: () => onDiscard(files),
    });
  };

  const renderFileRow = (file: GitWorkingFile, section: WorkingSelection['section'], index: number) => {
    const isSelected = selected?.section === section && selected.file.path === file.path;
    const isChecked =
      section === 'unstaged'
        ? checkedUnstaged.has(file.path)
        : section === 'staged'
          ? checkedStaged.has(file.path)
          : false;
    const bulkUnstagedActive = section === 'unstaged' && isChecked && checkedUnstagedFiles.length > 1;
    const bulkStagedActive = section === 'staged' && isChecked && checkedStagedFiles.length > 1;
    const isNestedRepo = Boolean(file.untracked && file.path.endsWith('/'));
    const badge = section === 'conflicted' ? 'U' : section === 'staged' ? file.indexStatus : file.worktreeStatus;
    const menu = (
      <Menu
        onClickMenuItem={(key, event) => {
          event?.stopPropagation?.();
          if (key === 'stage') onStage([file.path]);
          else if (key === 'stageSelected') onStage(checkedUnstagedFiles.map((f) => f.path));
          else if (key === 'unstage') onUnstage([file.path]);
          else if (key === 'unstageSelected') onUnstage(checkedStagedFiles.map((f) => f.path));
          else if (key === 'discard') confirmDiscard([file]);
          else if (key === 'discardSelected') confirmDiscard(checkedUnstagedFiles);
          else if (key === 'fileLog') onInspectFile(file.path, 'fileLog');
          else if (key === 'fileBlame') onInspectFile(file.path, 'fileBlame');
        }}
      >
        {section === 'unstaged' && <Menu.Item key='stage'>{t('sourceGit.workingCopy.stageFile')}</Menu.Item>}
        {bulkUnstagedActive && (
          <Menu.Item key='stageSelected'>
            {t('sourceGit.workingCopy.stageSelected', { count: checkedUnstagedFiles.length })}
          </Menu.Item>
        )}
        {section === 'staged' && <Menu.Item key='unstage'>{t('sourceGit.workingCopy.unstageFile')}</Menu.Item>}
        {bulkStagedActive && (
          <Menu.Item key='unstageSelected'>
            {t('sourceGit.workingCopy.unstageSelected', { count: checkedStagedFiles.length })}
          </Menu.Item>
        )}
        {section === 'unstaged' && !isNestedRepo && (
          <Menu.Item key='discard' className='text-danger'>
            {t('sourceGit.workingCopy.discardFile')}
          </Menu.Item>
        )}
        {bulkUnstagedActive && (
          <Menu.Item key='discardSelected' className='text-danger'>
            {t('sourceGit.workingCopy.discardSelected', { count: checkedUnstagedFiles.length })}
          </Menu.Item>
        )}
        {!file.untracked && <Menu.Item key='fileLog'>{t('sourceGit.inspector.fileLog')}</Menu.Item>}
        {!file.untracked && <Menu.Item key='fileBlame'>{t('sourceGit.inspector.blame')}</Menu.Item>}
      </Menu>
    );

    return (
      <Dropdown key={`${section}:${file.path}`} trigger='contextMenu' droplist={menu}>
        <div
          role='button'
          tabIndex={0}
          className={classNames(
            'group',
            styles.fileRow,
            isSelected && styles.fileRowSelected,
            isChecked && styles.fileRowChecked
          )}
          data-testid={`sourcegit-${section}-file`}
          title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
          onClick={() => onSelect({ section, file })}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onSelect({ section, file });
          }}
        >
          {section !== 'conflicted' && (
            <span className='inline-flex items-center shrink-0' onClick={(event) => event.stopPropagation()}>
              <Checkbox
                checked={isChecked}
                disabled={busy}
                aria-label={t('sourceGit.workingCopy.selectFile', { file: file.path })}
                data-testid={`sourcegit-${section}-checkbox-${index}`}
                onChange={(checked, event) =>
                  toggleItemChecked(
                    section,
                    section === 'unstaged' ? unstaged : staged,
                    index,
                    checked,
                    Boolean((event as unknown as { shiftKey?: boolean } | undefined)?.shiftKey)
                  )
                }
              />
            </span>
          )}
          <span className={classNames(styles.statusBadge, statusColor(badge))}>{badge}</span>
          <span className='flex-1 min-w-0 truncate'>{file.path}</span>
          <div className='flex items-center gap-2px shrink-0 opacity-0 group-hover:opacity-100'>
            {section === 'unstaged' && (
              <>
                <Tooltip content={t('sourceGit.workingCopy.stageFile')} mini>
                  <Button
                    size='mini'
                    type='text'
                    disabled={busy}
                    className='!w-20px !h-20px !p-0'
                    icon={<Plus size='12' />}
                    aria-label={t('sourceGit.workingCopy.stageFile')}
                    onClick={(event) => {
                      event.stopPropagation();
                      onStage([file.path]);
                    }}
                  />
                </Tooltip>
                {!isNestedRepo && (
                  <Tooltip content={t('sourceGit.workingCopy.discardFile')} mini>
                    <Button
                      size='mini'
                      type='text'
                      status='danger'
                      disabled={busy}
                      className='!w-20px !h-20px !p-0'
                      icon={<Undo size='12' />}
                      aria-label={t('sourceGit.workingCopy.discardFile')}
                      onClick={(event) => {
                        event.stopPropagation();
                        confirmDiscard([file]);
                      }}
                    />
                  </Tooltip>
                )}
              </>
            )}
            {section === 'staged' && (
              <Tooltip content={t('sourceGit.workingCopy.unstageFile')} mini>
                <Button
                  size='mini'
                  type='text'
                  disabled={busy}
                  className='!w-20px !h-20px !p-0'
                  icon={<Minus size='12' />}
                  aria-label={t('sourceGit.workingCopy.unstageFile')}
                  onClick={(event) => {
                    event.stopPropagation();
                    onUnstage([file.path]);
                  }}
                />
              </Tooltip>
            )}
          </div>
        </div>
      </Dropdown>
    );
  };

  return (
    <div className={styles.listsPane}>
      {conflicted.length > 0 && (
        <section className='shrink-0 max-h-180px flex flex-col border-b border-solid border-[var(--border-base)]'>
          <div className={styles.sectionHeader}>
            <span className='flex items-center gap-4px text-danger'>
              <Caution size='12' />
              {t('sourceGit.workingCopy.conflicted')} ({conflicted.length})
            </span>
          </div>
          <div className={styles.sectionList}>
            {conflicted.map((file, idx) => renderFileRow(file, 'conflicted', idx))}
          </div>
        </section>
      )}

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <span className='flex items-center gap-6px min-w-0'>
            <Checkbox
              checked={allUnstagedChecked}
              indeterminate={someUnstagedChecked}
              disabled={busy || unstaged.length === 0}
              aria-label={t('sourceGit.workingCopy.selectAllUnstaged')}
              data-testid='sourcegit-select-all-unstaged'
              onChange={(checked) =>
                onChangeCheckedUnstaged(checked ? new Set(unstaged.map((f) => f.path)) : new Set())
              }
            />
            <span className='truncate'>
              {t('sourceGit.workingCopy.unstaged')} (
              {checkedUnstagedFiles.length > 0 ? `${checkedUnstagedFiles.length}/${unstaged.length}` : unstaged.length})
            </span>
          </span>
          <div className='flex items-center gap-2px shrink-0'>
            {checkedUnstagedFiles.length > 0 ? (
              <>
                <Tooltip
                  content={t('sourceGit.workingCopy.stageSelected', { count: checkedUnstagedFiles.length })}
                  mini
                >
                  <Button
                    size='mini'
                    type='primary'
                    disabled={busy}
                    icon={<Plus size='12' />}
                    data-testid='sourcegit-stage-selected'
                    onClick={() => onStage(checkedUnstagedFiles.map((f) => f.path))}
                  >
                    {t('sourceGit.workingCopy.stageSelected', { count: checkedUnstagedFiles.length })}
                  </Button>
                </Tooltip>
                <Tooltip
                  content={t('sourceGit.workingCopy.discardSelected', { count: checkedUnstagedFiles.length })}
                  mini
                >
                  <Button
                    size='mini'
                    type='text'
                    status='danger'
                    disabled={busy}
                    icon={<Undo size='12' />}
                    aria-label={t('sourceGit.workingCopy.discardSelected', { count: checkedUnstagedFiles.length })}
                    data-testid='sourcegit-discard-selected'
                    onClick={() => confirmDiscard(checkedUnstagedFiles)}
                  />
                </Tooltip>
              </>
            ) : (
              <>
                <Tooltip content={t('sourceGit.workingCopy.stageAll')} mini>
                  <Button
                    size='mini'
                    type='text'
                    disabled={busy || unstaged.length === 0}
                    icon={<Plus size='12' />}
                    data-testid='sourcegit-stage-all'
                    onClick={() => onStage(unstaged.map((f) => f.path))}
                  >
                    {t('sourceGit.workingCopy.stageAll')}
                  </Button>
                </Tooltip>
                <Tooltip content={t('sourceGit.workingCopy.discardAll')} mini>
                  <Button
                    size='mini'
                    type='text'
                    status='danger'
                    disabled={busy || unstaged.length === 0}
                    icon={<Undo size='12' />}
                    aria-label={t('sourceGit.workingCopy.discardAll')}
                    onClick={() => confirmDiscard(unstaged)}
                  />
                </Tooltip>
              </>
            )}
          </div>
        </div>
        <div className={styles.sectionList}>
          {unstaged.length === 0 ? (
            <Empty className='py-12px' description={t('sourceGit.workingCopy.noUnstaged')} />
          ) : (
            unstaged.map((file, idx) => renderFileRow(file, 'unstaged', idx))
          )}
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <span className='flex items-center gap-6px min-w-0'>
            <Checkbox
              checked={allStagedChecked}
              indeterminate={someStagedChecked}
              disabled={busy || staged.length === 0}
              aria-label={t('sourceGit.workingCopy.selectAllStaged')}
              data-testid='sourcegit-select-all-staged'
              onChange={(checked) => onChangeCheckedStaged(checked ? new Set(staged.map((f) => f.path)) : new Set())}
            />
            <span className='truncate'>
              {t('sourceGit.workingCopy.staged')} (
              {checkedStagedFiles.length > 0 ? `${checkedStagedFiles.length}/${staged.length}` : staged.length})
            </span>
          </span>
          {checkedStagedFiles.length > 0 ? (
            <Tooltip content={t('sourceGit.workingCopy.unstageSelected', { count: checkedStagedFiles.length })} mini>
              <Button
                size='mini'
                type='outline'
                disabled={busy}
                icon={<Minus size='12' />}
                data-testid='sourcegit-unstage-selected'
                onClick={() => onUnstage(checkedStagedFiles.map((f) => f.path))}
              >
                {t('sourceGit.workingCopy.unstageSelected', { count: checkedStagedFiles.length })}
              </Button>
            </Tooltip>
          ) : (
            <Tooltip content={t('sourceGit.workingCopy.unstageAll')} mini>
              <Button
                size='mini'
                type='text'
                disabled={busy || staged.length === 0}
                icon={<Minus size='12' />}
                data-testid='sourcegit-unstage-all'
                onClick={() => onUnstage(staged.map((f) => f.path))}
              >
                {t('sourceGit.workingCopy.unstageAll')}
              </Button>
            </Tooltip>
          )}
        </div>
        <div className={styles.sectionList}>
          {staged.length === 0 ? (
            <Empty className='py-12px' description={t('sourceGit.workingCopy.noStaged')} />
          ) : (
            staged.map((file, idx) => renderFileRow(file, 'staged', idx))
          )}
        </div>
      </section>
    </div>
  );
};
