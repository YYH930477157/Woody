/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Checkbox, Input, Tag } from '@arco-design/web-react';
import { Close, Filter, Search } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';

export type CommitFilterState = {
  text: string;
  author: string;
  path: string;
  firstParent: boolean;
  noMerges: boolean;
};

export type CommitFilterBarProps = {
  visible: boolean;
  filter: CommitFilterState;
  activeRef?: string;
  onChange: (next: CommitFilterState) => void;
  onClearRef: () => void;
  onResetAll: () => void;
};

/**
 * Filter & search bar for the Commit Graph (message/SHA, author, path, first-parent, no-merges).
 */
export const CommitFilterBar: React.FC<CommitFilterBarProps> = ({
  visible,
  filter,
  activeRef,
  onChange,
  onClearRef,
  onResetAll,
}) => {
  const { t } = useTranslation();
  const hasActiveFilter = Boolean(
    filter.text || filter.author || filter.path || filter.firstParent || filter.noMerges || activeRef
  );

  if (!visible && !hasActiveFilter) return null;

  return (
    <div
      className='shrink-0 flex flex-wrap items-center gap-8px px-10px py-6px border-b border-solid border-[var(--border-base)] bg-2'
      data-testid='sourcegit-commit-filter-bar'
    >
      {visible && (
        <>
          <Input
            size='mini'
            allowClear
            className='w-210px'
            prefix={<Search size='12' />}
            value={filter.text}
            placeholder={t('sourceGit.commits.searchPlaceholder')}
            onChange={(text) => onChange({ ...filter, text })}
          />
          <Input
            size='mini'
            allowClear
            className='w-150px'
            value={filter.author}
            placeholder={t('sourceGit.commits.authorPlaceholder')}
            onChange={(author) => onChange({ ...filter, author })}
          />
          <Input
            size='mini'
            allowClear
            className='w-180px'
            prefix={<Filter size='12' />}
            value={filter.path}
            placeholder={t('sourceGit.commits.pathPlaceholder')}
            onChange={(path) => onChange({ ...filter, path })}
          />
          <Checkbox checked={filter.firstParent} onChange={(firstParent) => onChange({ ...filter, firstParent })}>
            <span className='text-12px'>{t('sourceGit.commits.firstParent')}</span>
          </Checkbox>
          <Checkbox checked={filter.noMerges} onChange={(noMerges) => onChange({ ...filter, noMerges })}>
            <span className='text-12px'>{t('sourceGit.commits.noMerges')}</span>
          </Checkbox>
        </>
      )}

      {activeRef && (
        <Tag size='small' closable color='arcoblue' onClose={onClearRef}>
          {t('sourceGit.commits.refFilter')}: {activeRef.replace(/^refs\/(heads|remotes|tags)\//, '')}
        </Tag>
      )}

      {!visible && filter.path && (
        <Tag size='small' closable color='purple' onClose={() => onChange({ ...filter, path: '' })}>
          {t('sourceGit.commits.pathFilter')}: {filter.path}
        </Tag>
      )}

      {hasActiveFilter && (
        <Button size='mini' type='text' icon={<Close size='12' />} onClick={onResetAll}>
          {t('sourceGit.commits.clearFilters')}
        </Button>
      )}
    </div>
  );
};
