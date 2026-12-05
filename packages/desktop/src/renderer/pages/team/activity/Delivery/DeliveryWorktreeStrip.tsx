/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo } from 'react';
import type { WorkspaceMode } from '@/common/types/team/teamTypes';
import { isElectronDesktop } from '@renderer/utils/platform';
import { openScmProject, useScm } from '@renderer/pages/conversation/SourceControl/scmStore';
import { initScmRuntime } from '@renderer/pages/conversation/SourceControl/scmTransport';
import { useScmUi } from '@renderer/pages/conversation/SourceControl/scmUiStore';
import { TeamWorktreeBar } from '@renderer/pages/conversation/SourceControl/Workbench/Operations/TeamWorktreeBar';

type Props = {
  workspaceMode: WorkspaceMode;
  projectId?: string | null;
};

/**
 * Surfaces the team's isolated Git worktree merge/status bar directly at the top
 * of the delivery board so users can review status and merge back without leaving
 * the board. Renders nothing for non-isolated or non-desktop teams.
 */
const DeliveryWorktreeStrip: React.FC<Props> = ({ workspaceMode, projectId }) => {
  const desktop = isElectronDesktop();
  const enabled = desktop && workspaceMode === 'isolated' && Boolean(projectId);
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

  const scope = useMemo(
    () =>
      enabled && projectId && peId !== undefined && relativePath !== undefined
        ? { projectId, peId, relativePath }
        : undefined,
    [enabled, peId, projectId, relativePath]
  );

  if (!scope || repository?.provider_id !== 'git') return null;

  return (
    <div className='bg-2' data-testid='delivery-worktree-strip'>
      <TeamWorktreeBar scope={scope} revision={view.statuses[repository.repo_id]} />
    </div>
  );
};

export default DeliveryWorktreeStrip;
