/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Menu } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { GitHistoryCommit } from '@/common/types/sourceControl/workbenchTypes';

export type CommitContextMenuAction =
  | 'createBranch'
  | 'createTag'
  | 'cherryPick'
  | 'revert'
  | 'reset'
  | 'reword'
  | 'squash'
  | 'fixup'
  | 'drop'
  | 'copySha';

export type CommitContextMenuProps = {
  commit: GitHistoryCommit;
  canRewrite: boolean;
  hasBranch: boolean;
  onAction: (action: CommitContextMenuAction, commit: GitHistoryCommit) => void;
};

/**
 * Context menu for any commit row in the Commit Graph.
 */
export const CommitContextMenu: React.FC<CommitContextMenuProps> = ({ commit, canRewrite, hasBranch, onAction }) => {
  const { t } = useTranslation();

  return (
    <Menu
      onClickMenuItem={(key, event) => {
        event?.stopPropagation?.();
        onAction(key as CommitContextMenuAction, commit);
      }}
    >
      <Menu.Item key='createBranch'>{t('gitDiff.commits.menu.createBranch')}</Menu.Item>
      <Menu.Item key='createTag'>{t('gitDiff.commits.menu.createTag')}</Menu.Item>
      {hasBranch && <Menu.Item key='cherryPick'>{t('gitDiff.commits.menu.cherryPick')}</Menu.Item>}
      {hasBranch && <Menu.Item key='revert'>{t('gitDiff.commits.menu.revert')}</Menu.Item>}
      <Menu.Item key='reset'>{t('gitDiff.commits.menu.resetHere')}</Menu.Item>
      {canRewrite && hasBranch && <Menu.Item key='reword'>{t('gitDiff.commits.menu.reword')}</Menu.Item>}
      {canRewrite && hasBranch && commit.parents.length === 1 && (
        <Menu.Item key='squash'>{t('gitDiff.commits.menu.squashWithParent')}</Menu.Item>
      )}
      {canRewrite && hasBranch && commit.parents.length === 1 && (
        <Menu.Item key='fixup'>{t('gitDiff.commits.menu.fixupWithParent')}</Menu.Item>
      )}
      {canRewrite && hasBranch && (
        <Menu.Item key='drop' className='text-danger'>
          {t('gitDiff.commits.menu.drop')}
        </Menu.Item>
      )}
      <Menu.Item key='copySha'>{t('gitDiff.commits.menu.copySha')}</Menu.Item>
    </Menu>
  );
};
