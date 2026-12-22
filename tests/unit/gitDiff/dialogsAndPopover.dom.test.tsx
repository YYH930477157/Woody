/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import '@arco-design/web-react/lib/_util/react-19-adapter';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitRemote } from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';
import { ActionDialogs, type ActionDialogsProps } from '@/renderer/pages/gitDiff/components/ActionDialogs';
import { GitGraphPopover, type GitGraphPopoverProps } from '@/renderer/pages/gitDiff/components/GitGraphPopover';
import { RemoteSyncDialog } from '@/renderer/pages/gitDiff/components/RemoteSyncDialog';
import { ShortcutModal } from '@/renderer/pages/gitDiff/components/ShortcutModal';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const REMOTES: GitRemote[] = [
  { name: 'origin', fetchUrl: 'https://example.test/origin.git', pushUrl: 'https://example.test/origin.git' },
  { name: 'upstream', fetchUrl: 'https://example.test/upstream.git', pushUrl: 'https://example.test/upstream.git' },
];

const METER_HASH = 'b'.repeat(40);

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

const REMOTE_MAIN: GitWorkbenchRef = {
  fullName: 'refs/remotes/origin/main',
  name: 'origin/main',
  type: 'remote',
  hash: 'a'.repeat(40),
  current: false,
  ahead: 0,
  behind: 0,
};

const REMOTE_FEATURE: GitWorkbenchRef = {
  fullName: 'refs/remotes/origin/feature/meter-v2',
  name: 'origin/feature/meter-v2',
  type: 'remote',
  hash: METER_HASH,
  current: false,
  ahead: 0,
  behind: 0,
};

const REFS: GitWorkbenchRef[] = [LOCAL_MAIN, REMOTE_MAIN, REMOTE_FEATURE];

function buildActionProps(overrides: Partial<ActionDialogsProps> = {}): ActionDialogsProps {
  return {
    dialog: null,
    busy: false,
    remotes: [REMOTES[0]],
    refs: REFS,
    hasLocalChanges: false,
    onClose: vi.fn(),
    onCreateBranch: vi.fn(async () => {}),
    onCheckout: vi.fn(async () => {}),
    onSetUpstream: vi.fn(async () => {}),
    onRenameBranch: vi.fn(async () => {}),
    onCreateTag: vi.fn(async () => {}),
    onPushTag: vi.fn(async () => {}),
    onSaveStash: vi.fn(async () => {}),
    onReset: vi.fn(async () => {}),
    onReword: vi.fn(async () => {}),
    ...overrides,
  };
}

function buildPopoverProps(overrides: Partial<GitGraphPopoverProps> = {}): GitGraphPopoverProps {
  return {
    refs: [LOCAL_MAIN, REMOTE_FEATURE],
    worktrees: [],
    hasRemote: true,
    busy: false,
    onSelectRefFilter: vi.fn(),
    onSelectCompareBase: vi.fn(),
    onCheckoutBranch: vi.fn(),
    onCheckoutRemote: vi.fn(),
    onMergeBranch: vi.fn(),
    onRebaseOnto: vi.fn(),
    onSetUpstream: vi.fn(),
    onRenameBranch: vi.fn(),
    onDeleteBranch: vi.fn(),
    onCreateBranchFrom: vi.fn(),
    onOpenCreateBranch: vi.fn(),
    onOpenCreateTag: vi.fn(),
    onPushTag: vi.fn(),
    onDeleteTag: vi.fn(),
    ...overrides,
  };
}

describe('ActionDialogs & ShortcutModal', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('prefills defaultName, tracks upstream, and blocks duplicate local branch names', async () => {
    const props = buildActionProps({
      dialog: {
        kind: 'createBranch',
        startPoint: 'refs/remotes/origin/feature/meter-v2',
        defaultName: 'feature/meter-v2',
        upstream: 'refs/remotes/origin/feature/meter-v2',
      },
    });
    const { unmount } = render(<ActionDialogs {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'common.create' }));
    await waitFor(() =>
      expect(props.onCreateBranch).toHaveBeenCalledWith('feature/meter-v2', 'refs/remotes/origin/feature/meter-v2', {
        checkoutAfter: true,
        upstream: 'refs/remotes/origin/feature/meter-v2',
        autoStash: false,
      })
    );
    unmount();

    const dupProps = buildActionProps({
      dialog: {
        kind: 'createBranch',
        startPoint: 'refs/remotes/origin/main',
        defaultName: 'main',
      },
    });
    render(<ActionDialogs {...dupProps} />);
    expect(screen.getByTestId('gitdiff-duplicate-branch')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'common.create' })).toBeDisabled();
  });

  it('renders keyboard shortcuts cheat-sheet when visible', () => {
    render(<ShortcutModal visible onClose={vi.fn()} />);
    expect(screen.getByTestId('gitdiff-shortcuts-modal')).toHaveTextContent('F7 / Shift+F7');
  });
});

describe('RemoteSyncDialog', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('dispatches fetch options and hides force-push on protected main branch while offering force-with-lease on feature branches', async () => {
    const onFetch = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});
    const { unmount } = render(
      <RemoteSyncDialog
        mode='fetch'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={vi.fn()}
        onFetch={onFetch}
        onPull={vi.fn(async () => {})}
        onPush={onPush}
      />
    );

    fireEvent.click(screen.getByRole('checkbox', { name: 'gitDiff.syncDialog.allRemotes' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'gitDiff.syncDialog.prune' }));
    fireEvent.click(screen.getByRole('button', { name: 'gitDiff.toolbar.fetch' }));
    await waitFor(() =>
      expect(onFetch).toHaveBeenCalledWith('origin', { allRemotes: true, noTags: false, prune: true })
    );
    unmount();

    // Protected trunk `main`: forcePush checkbox must never be offered!
    const { unmount: unmountMain } = render(
      <RemoteSyncDialog
        mode='push'
        busy={false}
        workingTree={{ branch: 'main', upstream: 'origin/main' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={vi.fn()}
        onFetch={onFetch}
        onPull={vi.fn(async () => {})}
        onPush={onPush}
      />
    );
    expect(screen.queryByRole('checkbox', { name: 'gitDiff.syncDialog.forcePush' })).not.toBeInTheDocument();
    unmountMain();

    // Feature branch: forcePush requires confirmation and sends forceWithLease!
    render(
      <RemoteSyncDialog
        mode='push'
        busy={false}
        workingTree={{ branch: 'feature/meter-v2', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={vi.fn()}
        onFetch={onFetch}
        onPull={vi.fn(async () => {})}
        onPush={onPush}
      />
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'gitDiff.syncDialog.forcePush' }));
    fireEvent.click(screen.getByRole('button', { name: 'gitDiff.syncDialog.pushTitle' }));
    expect(await screen.findByTestId('gitdiff-sync-force-confirm')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'gitDiff.syncDialog.forcePush' }));
    await waitFor(() =>
      expect(onPush).toHaveBeenCalledWith(
        'origin',
        'feature/meter-v2',
        expect.objectContaining({ forceWithLease: METER_HASH })
      )
    );
  });
});

describe('GitGraphPopover', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('triggers checkoutRemote on double-click and supports Compare with Branch from branch menu', async () => {
    const props = buildPopoverProps();
    render(<GitGraphPopover {...props} />);

    const remoteRow = screen.getByTestId('gitdiff-ref-origin/feature/meter-v2');
    fireEvent.doubleClick(remoteRow);
    expect(props.onCheckoutRemote).toHaveBeenCalledWith(REMOTE_FEATURE);

    fireEvent.click(within(remoteRow).getByRole('button', { name: 'gitDiff.sidebar.moreActions' }));
    fireEvent.click(await screen.findByText('gitDiff.compare.compareWithBranch'));
    expect(props.onSelectCompareBase).toHaveBeenCalledWith('origin/feature/meter-v2');
  });
});
