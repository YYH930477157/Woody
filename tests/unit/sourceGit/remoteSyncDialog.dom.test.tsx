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

const makeRemoteRef = (name: string): GitWorkbenchRef => ({
  fullName: `refs/remotes/${name}`,
  name,
  type: 'remote',
  hash: 'a'.repeat(40),
  current: false,
  ahead: 0,
  behind: 0,
});

const REFS: GitWorkbenchRef[] = [
  makeRemoteRef('origin/main'),
  makeRemoteRef('origin/feature/meter-v2'),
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

  it('defaults push remote branch to upstream and hides track checkbox when targeting upstream', async () => {
    const onClose = vi.fn();
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='push'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onPull={onPull}
        onPush={onPush}
      />
    );

    expect(screen.getByTestId('sourcegit-sync-local-branch')).toHaveTextContent('dev');
    expect(screen.getByTestId('sourcegit-sync-branch-field')).toHaveTextContent('feature/meter-v2');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sourcegit-sync-new-branch')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.pushTitle' }));
    await waitFor(() => expect(onPush).toHaveBeenCalledWith('origin', 'feature/meter-v2', false));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the new-branch note and unchecked track checkbox when typing a new remote branch name', async () => {
    const onClose = vi.fn();
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='push'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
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
    const trackCheckbox = screen.getByRole('checkbox');
    expect(trackCheckbox).not.toBeChecked();

    fireEvent.click(trackCheckbox);
    expect(trackCheckbox).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.pushTitle' }));
    await waitFor(() => expect(onPush).toHaveBeenCalledWith('origin', 'feature/brand-new', true));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('defaults the track checkbox to checked when the local branch has no upstream', async () => {
    const onClose = vi.fn();
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='push'
        busy={false}
        workingTree={{ branch: 'dev', upstream: null }}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onPull={onPull}
        onPush={onPush}
      />
    );

    expect(screen.getByTestId('sourcegit-sync-branch-field')).toHaveTextContent('dev');
    expect(screen.getByTestId('sourcegit-sync-new-branch')).toHaveTextContent('sourceGit.syncDialog.newRemoteBranch');
    expect(screen.getByRole('checkbox')).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.pushTitle' }));
    await waitFor(() => expect(onPush).toHaveBeenCalledWith('origin', 'dev', true));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onPull with the selected remote, remote branch, and strategy', async () => {
    const onClose = vi.fn();
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='pull'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
        onPull={onPull}
        onPush={onPush}
      />
    );

    expect(screen.getByTestId('sourcegit-sync-into-branch')).toHaveTextContent('dev');
    expect(screen.getByTestId('sourcegit-sync-branch-field')).toHaveTextContent('feature/meter-v2');

    // Switching remote re-applies the default branch selection rule (falls back to first option 'main')
    const remoteField = screen.getByTestId('sourcegit-sync-remote-field');
    fireEvent.click(remoteField.querySelector('.arco-select-view') as HTMLElement);
    await selectDropdownOption('upstream');
    expect(screen.getByTestId('sourcegit-sync-branch-field')).toHaveTextContent('main');

    const branchField = screen.getByTestId('sourcegit-sync-branch-field');
    fireEvent.click(branchField.querySelector('.arco-select-view') as HTMLElement);
    await selectDropdownOption('release/v1');

    fireEvent.click(screen.getByRole('radio', { name: 'sourceGit.syncDialog.rebase' }));
    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.syncDialog.pullTitle' }));

    await waitFor(() => expect(onPull).toHaveBeenCalledWith('upstream', 'release/v1', 'rebase'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables pull OK and shows a fetch hint when the selected remote has no branches', () => {
    const onClose = vi.fn();
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    render(
      <RemoteSyncDialog
        mode='pull'
        busy={false}
        workingTree={{ branch: 'dev', upstream: null }}
        remotes={REMOTES}
        refs={[]}
        onClose={onClose}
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
    const onPull = vi.fn(async () => {});
    const onPush = vi.fn(async () => {});

    const { rerender } = render(
      <RemoteSyncDialog
        mode='pull'
        busy={false}
        workingTree={{ branch: 'dev', upstream: 'origin/feature/meter-v2' }}
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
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
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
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
        remotes={REMOTES}
        refs={REFS}
        onClose={onClose}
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
        remotes={REMOTES}
        refs={REFS}
        onClose={vi.fn()}
        onPull={vi.fn(async () => {})}
        onPush={vi.fn(async () => {})}
      />
    );

    expect(screen.getByRole('button', { name: 'sourceGit.syncDialog.pushTitle' })).toBeDisabled();
  });
});
