/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Alert, Button, Empty, Radio, Spin, Tooltip } from '@arco-design/web-react';
import { Minus, Plus, Undo } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import {
  buildHunkPatch,
  buildSplitDiffRows,
  parseUnifiedDiff,
  type DiffHunk,
  type DiffLine,
} from '@/common/git/hunkPatch';
import styles from './HunkDiffViewer.module.css';

export type HunkActionMode = 'stage' | 'unstage' | 'discard';

export type HunkDiffViewerProps = {
  filePath?: string;
  patch?: string;
  binary?: boolean;
  truncated?: boolean;
  loading?: boolean;
  error?: string;
  /** Enables per-hunk Stage / Unstage / Discard buttons when viewing working tree diffs. */
  hunkMode?: 'unstaged' | 'staged' | 'readonly';
  /** Disables hunk actions while a git mutation is in flight. */
  busy?: boolean;
  /** Optional extra controls rendered in the diff header (e.g., File Log / Blame jump buttons). */
  headerExtra?: React.ReactNode;
  onApplyHunk?: (hunkPatch: string, mode: HunkActionMode) => Promise<void> | void;
};

const lineClass = (kind: DiffLine['kind'] | undefined): string | undefined => {
  if (kind === 'add') return styles.lineAdd;
  if (kind === 'delete') return styles.lineDelete;
  if (kind === 'meta') return styles.lineMeta;
  return undefined;
};

/**
 * SourceGit Unified & Side-by-Side Diff Viewer with optional per-hunk Stage, Unstage, and Discard actions.
 */
export const HunkDiffViewer: React.FC<HunkDiffViewerProps> = ({
  filePath,
  patch,
  binary,
  truncated,
  loading,
  error,
  hunkMode = 'readonly',
  busy = false,
  headerExtra,
  onApplyHunk,
}) => {
  const { t } = useTranslation();
  const [layout, setLayout] = useState<'unified' | 'split'>('unified');

  const parsed = useMemo(() => parseUnifiedDiff(patch ?? ''), [patch]);
  const effectivePath = filePath || parsed.newPath || parsed.oldPath || '';

  const triggerHunk = (hunk: DiffHunk, mode: HunkActionMode) => {
    if (!onApplyHunk || !effectivePath) return;
    const hunkPatch = buildHunkPatch(effectivePath, hunk, {
      oldPath: parsed.oldPath,
      isNew: parsed.isNew,
      isDeleted: parsed.isDeleted,
    });
    void onApplyHunk(hunkPatch, mode);
  };

  const canActOnHunk = hunkMode !== 'readonly' && Boolean(onApplyHunk) && !parsed.isNew && !parsed.isDeleted;

  return (
    <div className={styles.container} data-testid='sourcegit-hunk-diff-viewer'>
      <div className={styles.header}>
        <span className={styles.filePath} title={effectivePath}>
          {effectivePath || t('sourceGit.diff.selectFile')}
        </span>
        <div className='flex items-center gap-8px shrink-0'>
          {headerExtra}
          <Radio.Group
            type='button'
            size='mini'
            value={layout}
            onChange={(value) => setLayout(value as 'unified' | 'split')}
          >
            <Radio value='unified'>{t('sourceGit.diff.unified')}</Radio>
            <Radio value='split'>{t('sourceGit.diff.split')}</Radio>
          </Radio.Group>
        </div>
      </div>

      {truncated && (
        <Alert type='warning' banner content={t('sourceGit.diff.truncated')} className='shrink-0 text-12px' />
      )}

      {error ? (
        <div className='p-12px'>
          <Alert type='error' content={error} />
        </div>
      ) : loading ? (
        <div className={styles.stateBox}>
          <Spin />
        </div>
      ) : !effectivePath ? (
        <div className={styles.stateBox}>
          <Empty description={t('sourceGit.diff.selectFile')} />
        </div>
      ) : binary || parsed.isBinary ? (
        <div className={styles.stateBox}>
          <Empty description={t('sourceGit.diff.binary')} />
        </div>
      ) : parsed.hunks.length === 0 ? (
        <div className={styles.stateBox}>
          <Empty description={t('sourceGit.diff.empty')} />
        </div>
      ) : (
        <div className={styles.body}>
          {parsed.hunks.map((hunk) => (
            <section key={`${hunk.index}-${hunk.header}`} className={styles.hunk} data-testid='sourcegit-diff-hunk'>
              <div className={styles.hunkHeader}>
                <span className={styles.hunkRange} title={hunk.header}>
                  {hunk.header}
                </span>
                {canActOnHunk && (
                  <div className={styles.hunkActions}>
                    {hunkMode === 'unstaged' ? (
                      <>
                        <Tooltip content={t('sourceGit.diff.stageHunk')} mini>
                          <Button
                            size='mini'
                            type='outline'
                            status='success'
                            disabled={busy}
                            icon={<Plus size='12' />}
                            data-testid='sourcegit-stage-hunk'
                            onClick={() => triggerHunk(hunk, 'stage')}
                          >
                            {t('sourceGit.diff.stageHunk')}
                          </Button>
                        </Tooltip>
                        <Tooltip content={t('sourceGit.diff.discardHunk')} mini>
                          <Button
                            size='mini'
                            type='text'
                            status='danger'
                            disabled={busy}
                            icon={<Undo size='12' />}
                            data-testid='sourcegit-discard-hunk'
                            onClick={() => triggerHunk(hunk, 'discard')}
                          >
                            {t('sourceGit.diff.discardHunk')}
                          </Button>
                        </Tooltip>
                      </>
                    ) : (
                      <Tooltip content={t('sourceGit.diff.unstageHunk')} mini>
                        <Button
                          size='mini'
                          type='outline'
                          status='warning'
                          disabled={busy}
                          icon={<Minus size='12' />}
                          data-testid='sourcegit-unstage-hunk'
                          onClick={() => triggerHunk(hunk, 'unstage')}
                        >
                          {t('sourceGit.diff.unstageHunk')}
                        </Button>
                      </Tooltip>
                    )}
                  </div>
                )}
              </div>

              {layout === 'unified' ? (
                <div>
                  {hunk.lines.map((line, idx) => (
                    <div key={idx} className={classNames(styles.unifiedRow, lineClass(line.kind))}>
                      <span className={styles.lineNum}>{line.oldLine ?? ''}</span>
                      <span className={styles.lineNum}>{line.newLine ?? ''}</span>
                      <span className={styles.prefix}>
                        {line.kind === 'add' ? '+' : line.kind === 'delete' ? '-' : line.kind === 'meta' ? '\\' : ' '}
                      </span>
                      <span className={styles.code}>{line.content}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div>
                  {buildSplitDiffRows(hunk).map((row, idx) => (
                    <div key={idx} className={styles.splitRow}>
                      <span
                        className={classNames(styles.lineNum, lineClass(row.left?.kind), !row.left && styles.emptySlot)}
                      >
                        {row.left?.oldLine ?? ''}
                      </span>
                      <span
                        className={classNames(
                          styles.code,
                          styles.splitLeftCell,
                          lineClass(row.left?.kind),
                          !row.left && styles.emptySlot
                        )}
                      >
                        {row.left?.content ?? ''}
                      </span>
                      <span
                        className={classNames(
                          styles.lineNum,
                          lineClass(row.right?.kind),
                          !row.right && styles.emptySlot
                        )}
                      >
                        {row.right?.newLine ?? ''}
                      </span>
                      <span
                        className={classNames(styles.code, lineClass(row.right?.kind), !row.right && styles.emptySlot)}
                      >
                        {row.right?.content ?? ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
