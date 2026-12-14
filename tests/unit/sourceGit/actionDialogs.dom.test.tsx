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
import { ActionDialogs, type ActionDialogsProps } from '@/renderer/pages/sourceGit/components/ActionDialogs';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const REMOTES: GitRemote[] = [
  { name: 'origin', fetchUrl: 'https://example.test/origin.git', pushUrl: 'https://example.test/origin.git' },
];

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
  fullName: 'refs/remotes/origin/feature/x',
  name: 'origin/feature/x',
  type: 'remote',
  hash: 'b'.repeat(40),
  current: false,
  ahead: 0,
  behind: 0,
};

const REFS: GitWorkbenchRef[] = [LOCAL_MAIN, REMOTE_MAIN, REMOTE_FEATURE];

function buildProps(overrides: Partial<ActionDialogsProps> = {}): ActionDialogsProps {
  return {
    dialog: null,
    busy: false,
    remotes: REMOTES,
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

async function selectDropdownOption(label: string): Promise<void> {
  const option = await waitFor(() => {
    const match = [...document.querySelectorAll('.arco-select-option')].find((el) => el.textContent?.trim() === label);
    expect(match).toBeDefined();
    return match as HTMLElement;
  });
  fireEvent.click(option);
}

describe('ActionDialogs', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('prefills defaultName, checks track upstream, and passes upstream on createBranch', async () => {
    const props = buildProps({
      dialog: {
        kind: 'createBranch',
        startPoint: 'refs/remotes/origin/feature/x',
        defaultName: 'feature/x',
        upstream: 'refs/remotes/origin/feature/x',
      },
    });
    render(<ActionDialogs {...props} />);

    const input = screen.getByPlaceholderText('sourceGit.dialog.branchNamePlaceholder') as HTMLInputElement;
    expect(input.value).toBe('feature/x');
    expect(screen.getByRole('checkbox', { name: 'sourceGit.dialog.trackRemoteBranch' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'common.create' }));
    await waitFor(() =>
      expect(props.onCreateBranch).toHaveBeenCalledWith('feature/x', 'refs/remotes/origin/feature/x', {
        checkoutAfter: true,
        upstream: 'refs/remotes/origin/feature/x',
        autoStash: false,
      })
    );
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('warns and disables createBranch OK when the entered name matches an existing local branch', () => {
    const props = buildProps({
      dialog: {
        kind: 'createBranch',
        startPoint: 'refs/remotes/origin/main',
        defaultName: 'main',
        upstream: 'refs/remotes/origin/main',
      },
    });
    render(<ActionDialogs {...props} />);

    expect(screen.getByTestId('sourcegit-duplicate-branch')).toHaveTextContent('sourceGit.dialog.duplicateBranchName');
    const createBtn = screen.getByRole('button', { name: 'common.create' });
    expect(createBtn).toBeDisabled();
    fireEvent.click(createBtn);
    expect(props.onCreateBranch).not.toHaveBeenCalled();
  });

  it('defaults checkout dialog to stash and calls onCheckout with autoStash=true', async () => {
    const props = buildProps({
      dialog: { kind: 'checkout', name: 'feature/x' },
      hasLocalChanges: true,
    });
    render(<ActionDialogs {...props} />);

    expect(screen.getByRole('radio', { name: 'sourceGit.dialog.checkoutStash' })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'sourceGit.dialog.checkoutOk' }));

    await waitFor(() => expect(props.onCheckout).toHaveBeenCalledWith('feature/x', true));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('defaults setUpstream to current upstream and allows choosing no tracking', async () => {
    const props = buildProps({
      dialog: { kind: 'setUpstream', ref: LOCAL_MAIN },
    });
    render(<ActionDialogs {...props} />);

    const dialog = screen.getByTestId('sourcegit-set-upstream-dialog');
    expect(dialog).toHaveTextContent('origin/main');
    const confirmBtn = screen.getByRole('button', { name: 'common.confirm' });
    expect(confirmBtn).toBeDisabled();

    fireEvent.click(dialog.querySelector('.arco-select-view') as HTMLElement);
    await selectDropdownOption('sourceGit.dialog.noUpstream');

    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(props.onSetUpstream).toHaveBeenCalledWith(LOCAL_MAIN, null));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});
