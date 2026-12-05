/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Collapse, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { gitWorkbench } from '@/common/adapter/ipcBridge';
import type { GitCommitDiff, GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import { isElectronDesktop } from '@renderer/utils/platform';
import { openScmProject, useScm } from '@renderer/pages/conversation/SourceControl/scmStore';
import { initScmRuntime } from '@renderer/pages/conversation/SourceControl/scmTransport';
import { useScmUi } from '@renderer/pages/conversation/SourceControl/scmUiStore';

/** The Git scope of the team's project, when it is a desktop project inside a Git repository. */
export function useProjectGitScope(projectId?: string | null): GitWorkbenchScope | undefined {
  const enabled = isElectronDesktop() && Boolean(projectId);
  const view = useScm();
  const ui = useScmUi();

  useEffect(() => {
    if (!enabled || !projectId) return;
    initScmRuntime();
    void openScmProject(projectId);
  }, [enabled, projectId]);

  const repositories = enabled && view.projectId === projectId ? view.repositories : [];
  const selectedRepoId = view.selectedRepoId ?? (ui.projectId === projectId ? ui.selectedRepoId : null);
  const repository = repositories.find((repo) => repo.repo_id === selectedRepoId) ?? repositories[0];
  const peId = repository?.root.pe_id;
  const relativePath = repository?.root.relative_path;
  const isGit = repository?.provider_id === 'git';
  return useMemo(
    () =>
      enabled && isGit && projectId && peId !== undefined && relativePath !== undefined
        ? { projectId, peId, relativePath }
        : undefined,
    [enabled, isGit, peId, projectId, relativePath]
  );
}

type DiffState = { loading: boolean; diff?: GitCommitDiff; failed?: boolean };

/** The file's uncommitted change against the last commit, with added and removed lines marked. */
const FileDiff: React.FC<{ scope: GitWorkbenchScope; file: string }> = ({ scope, file }) => {
  const { t } = useTranslation();
  const [state, setState] = useState<DiffState>({ loading: true });
  useEffect(() => {
    let cancelled = false;
    setState({ loading: true });
    gitWorkbench.compare
      .invoke({ scope, request: { file, from: { kind: 'head' }, to: { kind: 'worktree' } } })
      .then((diff) => {
        if (!cancelled) setState({ loading: false, diff });
      })
      .catch(() => {
        if (!cancelled) setState({ loading: false, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [scope, file]);

  if (state.loading) return <Spin size={16} />;
  if (state.failed) return <div className='text-12px text-danger'>{t('team.overview.detail.diffFailed')}</div>;
  if (state.diff?.binary) return <div className='text-12px text-t-secondary'>{t('team.overview.detail.binary')}</div>;
  const lines = (state.diff?.patch ?? '')
    .split('\n')
    .filter((line: string) => !/^(diff --git|index |--- |\+\+\+ )/.test(line));
  if (lines.every((line) => !line.trim())) {
    return <div className='text-12px text-t-secondary'>{t('team.overview.detail.noDiff')}</div>;
  }
  return (
    <pre className='m-0 max-h-320px overflow-auto rd-6px bg-fill-2 p-8px text-12px leading-18px font-mono'>
      {lines.map((line, index) => (
        <div
          key={index}
          className={
            line.startsWith('+')
              ? 'text-success-7 bg-success-light-1'
              : line.startsWith('-')
                ? 'text-danger-7 bg-danger-light-1'
                : line.startsWith('@@')
                  ? 'text-t-secondary'
                  : 'text-t-primary'
          }
        >
          {line || ' '}
        </div>
      ))}
    </pre>
  );
};

type Props = {
  files: ReadonlyArray<string>;
  scope?: GitWorkbenchScope;
};

/** The files a requirement changed; each opens to its diff when the project is a Git repository. */
const FileDiffList: React.FC<Props> = ({ files, scope }) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string[]>([]);
  if (files.length === 0) {
    return <div className='text-12px text-t-secondary'>{t('team.overview.detail.noFiles')}</div>;
  }
  if (!scope) {
    return (
      <div className='flex flex-col gap-4px'>
        {files.map((file) => (
          <div key={file} className='text-12px font-mono text-t-primary break-all'>
            {file}
          </div>
        ))}
        <div className='text-12px text-t-secondary'>{t('team.overview.detail.noRepo')}</div>
      </div>
    );
  }
  return (
    <Collapse
      bordered={false}
      activeKey={open}
      onChange={(_key, keys) => setOpen(keys)}
      data-testid='overview-file-diffs'
    >
      {files.map((file) => (
        <Collapse.Item key={file} name={file} header={<span className='text-12px font-mono break-all'>{file}</span>}>
          {open.includes(file) ? <FileDiff scope={scope} file={file} /> : null}
        </Collapse.Item>
      ))}
    </Collapse>
  );
};

export default FileDiffList;
