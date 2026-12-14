/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';
import { RepoSidebar, type RepoSidebarProps } from '@/renderer/pages/sourceGit/components/RepoSidebar';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const LOCAL_MAIN: GitWorkbenchRef = {
  fullName: 'refs/heads/main',
  name: 'main',
  type: 'local',
  hash: 'a'.repeat(40),
  current: true,
  upstream: 'origin/main',
  ahead: 0,
  behind: 0,
};

const REMOTE_FEATURE: GitWorkbenchRef = {
  fullName: 'refs/remotes/origin/feature/x',
  name: 'origin/feature/x',
  type: 'remote',
  hash: 'b'.repeat(40),
  current: false,
  ahead: 0,
  behind: 0,
};

function buildProps(overrides: Partial<RepoSidebarProps> = {}): RepoSidebarProps {
  return {
    activeView: 'commits',
    onSelectView: vi.fn(),
    onSelectRefFilter: vi.fn(),
    refs: [LOCAL_MAIN, REMOTE_FEATURE],
    worktrees: [],
    changesCount: 0,
    conflictCount: 0,
    stashCount: 0,
    hasRemote: true,
    busy: false,
    onCheckoutBranch: vi.fn(),
    onCheckoutRemote: vi.fn(),
    onMergeBranch: vi.fn(),
    onRebaseOnto: vi.fn(),
    onSetUpstream: vi.fn(),
    onRenameBranch: vi.fn(),
    onDeleteBranch: vi.fn(),
    onCreateBranchFrom: vi.fn(),
    onPushTag: vi.fn(),
    onDeleteTag: vi.fn(),
    ...overrides,
  };
}

describe('RepoSidebar', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('offers checkoutRemote in remote branch menu and calls onCheckoutRemote on double-click', async () => {
    const props = buildProps();
    render(<RepoSidebar {...props} />);

    fireEvent.click(screen.getByRole('button', { name: /sourceGit\.sidebar\.remotes/ }));
    const remoteRow = screen.getByTestId('sourcegit-ref-origin/feature/x');

    fireEvent.doubleClick(remoteRow);
    expect(props.onCheckoutRemote).toHaveBeenCalledWith(REMOTE_FEATURE);

    fireEvent.click(within(remoteRow).getByRole('button', { name: 'sourceGit.sidebar.moreActions' }));
    const menuItem = await screen.findByText('sourceGit.sidebar.checkoutRemoteBranch');
    fireEvent.click(menuItem);
    expect(props.onCheckoutRemote).toHaveBeenCalledTimes(2);
    expect(props.onCheckoutRemote).toHaveBeenLastCalledWith(REMOTE_FEATURE);
  });

  it('shows setUpstream on local branches when remote refs exist and displays upstream in title', async () => {
    const props = buildProps();
    render(<RepoSidebar {...props} />);

    const localRow = screen.getByTestId('sourcegit-ref-main');
    expect(within(localRow).getByText('main')).toHaveAttribute('title', 'main → origin/main');

    fireEvent.click(within(localRow).getByRole('button', { name: 'sourceGit.sidebar.moreActions' }));
    const setUpstreamItem = await screen.findByText('sourceGit.sidebar.setUpstream');
    fireEvent.click(setUpstreamItem);
    expect(props.onSetUpstream).toHaveBeenCalledWith(LOCAL_MAIN);
  });

  it('hides setUpstream on local branches when no remote refs exist', async () => {
    const props = buildProps({ refs: [LOCAL_MAIN], hasRemote: false });
    render(<RepoSidebar {...props} />);

    fireEvent.click(
      within(screen.getByTestId('sourcegit-ref-main')).getByRole('button', { name: 'sourceGit.sidebar.moreActions' })
    );
    await screen.findByText('sourceGit.sidebar.renameBranch');
    expect(screen.queryByText('sourceGit.sidebar.setUpstream')).not.toBeInTheDocument();
  });
});
