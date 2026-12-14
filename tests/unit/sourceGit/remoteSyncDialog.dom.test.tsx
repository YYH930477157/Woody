/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GitRemote } from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';
import { RemoteSyncDialog } from '@/renderer/pages/sourceGit/components/RemoteSyncDialog';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const REMOTES: GitRemote[] = [
  { name: 'origin', fetchUrl: 'https://example.test/origin.git', pushUrl: 'https://example.test/origin.git' },
  { name: 'upstream', fetchUrl: 'https://example.test/upstream.git', pushUrl: 'https://example.test/upstream.git' },
];

const METER_HASH = 'b'.repeat(40);

const makeRemoteRef = (name: string, hash = 'a'.repeat(40)): GitWorkbenchRef => ({
  fullName: `refs/remotes/${name}`,
  name,
  type: 'remote',
  hash,
  current: false,
  ahead: 0,
  behind: 0,
});

const REFS: GitWorkbenchRef[] = [
  makeRemoteRef('origin/main'),
  makeRemoteRef('origin/feature/meter-v2', METER_HASH),
  makeRemoteRef('upstream/main'),
  makeRemoteRef('upstream/release/v1'),
];

async function selectDropdownOption(label: string): Promise<void> {
  const option = await waitFor(() => {
    const match = [...document.querySelectorAll('.arco-select-option')].find((el) => el.textContent?.trim() === label);
    expect(match).toBeDefined();
    return match as HTMLElement;
  });
  fireEvent.click(option);
}

describe('RemoteSyncDialog', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('calls onFetch with chosen options and disables remote select while allRemotes is checked', async () => {
    const onClose = vi.fn();
    const onFetch = vi.fn(async () => {});
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='fetch'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onFetch={onFetch}
        onPull={onPull}
        onPush={onPush}
      />
    );

    const remoteField = screen.getByTestId('sourcegit-sync-remote-field');
    const remoteSelect = remoteField.querySelector('.arco-select') as HTMLElement;
    expect(remoteSelect).not.toHaveClass('arco-select-disabled');

    fireEvent.click(screen.getByRole('checkbox', { name: 'sourceGit.syncDialog.allRemotes' }));
    expect(remoteSelect).toHaveClass('arco-select-disabled');

    fireEvent.click(screen.getByRole('checkbox', { name: 'sourceGit.syncDialog.noTags' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'sourceGit.syncDialog.prune' }));
    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.toolbar.fetch' }));

    await waitFor(() =>
      expect(onFetch).toHaveBeenCalledWith('origin', { allRemotes: true, noTags: true, prune: true })
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('hides the allRemotes checkbox in fetch mode when only one remote exists', () => {
    render(
      <RemoteSyncDialog
        mode='fetch'
        busy={false}
        workingTree={{ branch: 'dev', upstream: null }}
        hasLocalChanges={false}
        remotes={[REMOTES[0]]}
        refs={REFS}
        onClose={vi.fn()}
        onFetch={vi.fn(async () => {})}
        onPull={vi.fn(async () => {})}
        onPush={vi.fn(async () => {})}
      />
    );

    expect(screen.queryByRole('checkbox', { name: 'sourceGit.syncDialog.allRemotes' })).not.toBeInTheDocument();
  });

  it('defaults push remote branch to upstream and hides track checkbox when targeting upstream', async () => {
    const onClose = vi.fn();
    const onFetch = vi.fn(async () => {});
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='push'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onFetch={onFetch}
        onPull={onPull}
        onPush={onPush}
      />
    );

    expect(screen.getByTestId('sourcegit-sync-local-branch')).toHaveTextContent('dev');
    expect(screen.getByTestId('sourcegit-sync-branch-field')).toHaveTextContent('feature/meter-v2');
    expect(screen.queryByRole('checkbox', { name: 'sourceGit.syncDialog.setUpstream' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('sourcegit-sync-new-branch')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.pushTitle' }));
    await waitFor(() =>
      expect(onPush).toHaveBeenCalledWith('origin', 'feature/meter-v2', {
        setUpstream: false,
        pushTags: false,
        noVerify: false,
      })
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the new-branch note, hides force push, and shows unchecked track checkbox for a new branch', async () => {
    const onClose = vi.fn();
    const onFetch = vi.fn(async () => {});
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='push'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onFetch={onFetch}
        onPull={onPull}
        onPush={onPush}
      />
    );

    const branchField = screen.getByTestId('sourcegit-sync-branch-field');
    fireEvent.click(branchField.querySelector('.arco-select-view') as HTMLElement);
    const input = branchField.querySelector('input') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '  feature/brand-new  ' } });
    await selectDropdownOption('feature/brand-new');

    expect(screen.getByTestId('sourcegit-sync-new-branch')).toHaveTextContent('sourceGit.syncDialog.newRemoteBranch');
    expect(screen.queryByRole('checkbox', { name: 'sourceGit.syncDialog.forcePush' })).not.toBeInTheDocument();
    const trackCheckbox = screen.getByRole('checkbox', { name: 'sourceGit.syncDialog.setUpstream' });
    expect(trackCheckbox).not.toBeChecked();

    fireEvent.click(trackCheckbox);
    expect(trackCheckbox).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.pushTitle' }));
    await waitFor(() =>
      expect(onPush).toHaveBeenCalledWith('origin', 'feature/brand-new', {
        setUpstream: true,
        pushTags: false,
        noVerify: false,
      })
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('defaults track checkbox to checked and hides force push when branch does not exist on remote', async () => {
    const onClose = vi.fn();
    const onFetch = vi.fn(async () => {});
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='push'
        busy={false}
        workingTree={{ branch: 'dev', upstream: null }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onFetch={onFetch}
        onPull={onPull}
        onPush={onPush}
      />
    );

    expect(screen.getByTestId('sourcegit-sync-branch-field')).toHaveTextContent('dev');
    expect(screen.getByTestId('sourcegit-sync-new-branch')).toHaveTextContent('sourceGit.syncDialog.newRemoteBranch');
    expect(screen.getByRole('checkbox', { name: 'sourceGit.syncDialog.setUpstream' })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'sourceGit.syncDialog.forcePush' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.pushTitle' }));
    await waitFor(() =>
      expect(onPush).toHaveBeenCalledWith('origin', 'dev', {
        setUpstream: true,
        pushTags: false,
        noVerify: false,
      })
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('requires confirmation before force pushing and sends the remote ref hash as forceWithLease', async () => {
    const onClose = vi.fn();
    const onFetch = vi.fn(async () => {});
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='push'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onFetch={onFetch}
        onPull={onPull}
        onPush={onPush}
      />
    );

    fireEvent.click(screen.getByRole('checkbox', { name: 'sourceGit.syncDialog.forcePush' }));
    expect(screen.getByTestId('sourcegit-sync-force-warning')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.pushTitle' }));
    expect(screen.getByTestId('sourcegit-sync-force-confirm')).toBeInTheDocument();
    expect(onPush).not.toHaveBeenCalled();

    const cancelButtons = screen.getAllByRole('button', { name: 'common.cancel' });
    expect(cancelButtons).toHaveLength(2);
    fireEvent.click(cancelButtons[1]);
    expect(screen.queryByTestId('sourcegit-sync-force-confirm')).not.toBeInTheDocument();
    expect(screen.getByTestId('sourcegit-sync-dialog')).toBeInTheDocument();
    expect(onPush).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.pushTitle' }));
    expect(screen.getByTestId('sourcegit-sync-force-confirm')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.forcePush' }));
    await waitFor(() =>
      expect(onPush).toHaveBeenCalledWith('origin', 'feature/meter-v2', {
        setUpstream: false,
        pushTags: false,
        noVerify: false,
        forceWithLease: METER_HASH,
      })
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onPull with the selected remote, remote branch, strategy, and autoStash=false when clean', async () => {
    const onClose = vi.fn();
    const onFetch = vi.fn(async () => {});
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='pull'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onFetch={onFetch}
        onPull={onPull}
        onPush={onPush}
      />
    );

    expect(screen.getByTestId('sourcegit-sync-into-branch')).toHaveTextContent('dev');
    expect(screen.getByTestId('sourcegit-sync-branch-field')).toHaveTextContent('feature/meter-v2');
    expect(screen.queryByTestId('sourcegit-sync-local-changes')).not.toBeInTheDocument();

    const remoteField = screen.getByTestId('sourcegit-sync-remote-field');
    fireEvent.click(remoteField.querySelector('.arco-select-view') as HTMLElement);
    await selectDropdownOption('upstream');
    expect(screen.getByTestId('sourcegit-sync-branch-field')).toHaveTextContent('main');

    const branchField = screen.getByTestId('sourcegit-sync-branch-field');
    fireEvent.click(branchField.querySelector('.arco-select-view') as HTMLElement);
    await selectDropdownOption('release/v1');

    fireEvent.click(screen.getByRole('radio', { name: 'sourceGit.syncDialog.rebase' }));
    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.pullTitle' }));

    await waitFor(() => expect(onPull).toHaveBeenCalledWith('upstream', 'release/v1', 'rebase', false));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows local-changes choice in pull mode when dirty and defaults to autoStash=true', async () => {
    const onClose = vi.fn();
    const onFetch = vi.fn(async () => {});
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='pull'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onFetch={onFetch}
        onPull={onPull}
        onPush={onPush}
      />
    );

    expect(screen.getByTestId('sourcegit-sync-local-changes')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'sourceGit.syncDialog.localChangesStash' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.pullTitle' }));
    await waitFor(() => expect(onPull).toHaveBeenCalledWith('origin', 'feature/meter-v2', 'ff-only', true));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables pull OK and shows a fetch hint when the selected remote has no branches', () => {
    const onClose = vi.fn();
    const onFetch = vi.fn(async () => {});
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='pull'
        busy={false}
        workingTree={{ branch: 'dev', upstream: null }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={[]}
        onClose={onClose}
        onFetch={onFetch}
        onPull={onPull}
        onPush={onPush}
      />
    );

    expect(screen.getByTestId('sourcegit-sync-no-branches')).toHaveTextContent('sourceGit.syncDialog.noRemoteBranches');
    const okButton = screen.getByRole('button', { name: 'sourceGit.syncDialog.pullTitle' });
    expect(okButton).toBeDisabled();
    fireEvent.click(okButton);
    expect(onPull).not.toHaveBeenCalled();
  });

  it('resets dialog fields when closed and reopened', () => {
    const onClose = vi.fn();
    const onFetch = vi.fn(async () => {});
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    const { rerender } = render(
      <RemoteSyncDialog
        mode='pull'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onFetch={onFetch}
        onPull={onPull}
        onPush={onPush}
      />
    );

    const mergeRadio = screen.getByRole('radio', { name: 'sourceGit.syncDialog.merge' });
    fireEvent.click(mergeRadio);
    expect(mergeRadio).toBeChecked();

    rerender(
      <RemoteSyncDialog
        mode={null}
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onFetch={onFetch}
        onPull={onPull}
        onPush={onPush}
      />
    );
    expect(screen.queryByTestId('sourcegit-sync-dialog')).not.toBeInTheDocument();

    rerender(
      <RemoteSyncDialog
        mode='pull'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onFetch={onFetch}
        onPull={onPull}
        onPush={onPush}
      />
    );
    expect(screen.getByRole('radio', { name: 'sourceGit.syncDialog.ffOnly' })).toBeChecked();
  });

  it('disables OK while busy', () => {
    render(
      <RemoteSyncDialog
        mode='push'
        busy
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        hasLocalChanges={false}
        remotes={REMOTES}
        refs={REFS}
        onClose={vi.fn()}
        onFetch={vi.fn(async () => {})}
        onPull={vi.fn(async () => {})}
        onPush={vi.fn(async () => {})}
      />
    );

    expect(screen.getByRole('button', { name: 'sourceGit.syncDialog.pushTitle' })).toBeDisabled();
  });
});
