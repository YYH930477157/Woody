/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Dropdown, Empty, Menu, Modal, Tooltip } from '@arco-design/web-react';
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
  busy: boolean;
  onSelect: (selection: WorkingSelection) => void;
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
 * Supports single-file and bulk Stage / Unstage / Discard plus right-click File Log & Blame.
 */
export const WorkingFileList: React.FC<WorkingFileListProps> = ({
  conflicted,
  unstaged,
  staged,
  selected,
  busy,
  onSelect,
  onStage,
  onUnstage,
  onDiscard,
  onInspectFile,
}) => {
  const { t } = useTranslation();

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

  const renderFileRow = (file: GitWorkingFile, section: WorkingSelection['section']) => {
    const isSelected = selected?.section === section && selected.file.path === file.path;
    const badge = section === 'conflicted' ? 'U' : section === 'staged' ? file.indexStatus : file.worktreeStatus;
    const menu = (
      <Menu
        onClickMenuItem={(key, event) => {
          event?.stopPropagation?.();
          if (key === 'stage') onStage([file.path]);
          else if (key === 'unstage') onUnstage([file.path]);
          else if (key === 'discard') confirmDiscard([file]);
          else if (key === 'fileLog') onInspectFile(file.path, 'fileLog');
          else if (key === 'fileBlame') onInspectFile(file.path, 'fileBlame');
        }}
      >
        {section === 'unstaged' && <Menu.Item key='stage'>{t('sourceGit.workingCopy.stageFile')}</Menu.Item>}
        {section === 'staged' && <Menu.Item key='unstage'>{t('sourceGit.workingCopy.unstageFile')}</Menu.Item>}
        {section === 'unstaged' && (
          <Menu.Item key='discard' className='text-danger'>
            {t('sourceGit.workingCopy.discardFile')}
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
          className={classNames('group', styles.fileRow, isSelected && styles.fileRowSelected)}
          data-testid={`sourcegit-${section}-file`}
          title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
          onClick={() => onSelect({ section, file })}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onSelect({ section, file });
          }}
        >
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
          <div className={styles.sectionList}>{conflicted.map((file) => renderFileRow(file, 'conflicted'))}</div>
        </section>
      )}

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <span>
            {t('sourceGit.workingCopy.unstaged')} ({unstaged.length})
          </span>
          <div className='flex items-center gap-2px'>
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
          </div>
        </div>
        <div className={styles.sectionList}>
          {unstaged.length === 0 ? (
            <Empty className='py-12px' description={t('sourceGit.workingCopy.noUnstaged')} />
          ) : (
            unstaged.map((file) => renderFileRow(file, 'unstaged'))
          )}
        </div>
      </section>

      <section className={styles.section}>
        <div className={styles.sectionHeader}>
          <span>
            {t('sourceGit.workingCopy.staged')} ({staged.length})
          </span>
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
        </div>
        <div className={styles.sectionList}>
          {staged.length === 0 ? (
            <Empty className='py-12px' description={t('sourceGit.workingCopy.noStaged')} />
          ) : (
            staged.map((file) => renderFileRow(file, 'staged'))
          )}
        </div>
      </section>
    </div>
  );
};
