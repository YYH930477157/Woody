/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';

const { getSettingMock, setSettingMock, messageErrorMock } = vi.hoisted(() => ({
  getSettingMock: vi.fn(),
  setSettingMock: vi.fn(),
  messageErrorMock: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return { ...actual, Message: { ...actual.Message, error: (...args: unknown[]) => messageErrorMock(...args) } };
});

vi.mock('@/renderer/services/clientBusinessSettings', () => ({
  getClientBusinessSetting: (...args: unknown[]) => getSettingMock(...args),
  setClientBusinessSetting: (...args: unknown[]) => setSettingMock(...args),
}));

// The settings chrome (navigation, extension tabs) is not what this panel test is about.
vi.mock('@renderer/pages/settings/components/SettingsPageWrapper', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/renderer/components/base/AionScrollArea', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import TeamSettings from '@/renderer/pages/team/WorkflowPresets/Governance/TeamSettings';
import { BUILTIN_TAB_IDS } from '@/renderer/pages/settings/components/SettingsSider';

const renderPanel = () =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <TeamSettings />
    </SWRConfig>
  );

const inputOf = (testId: string): HTMLInputElement => {
  const el = screen.getByTestId(testId);
  return (el.querySelector('input') ?? el) as HTMLInputElement;
};

const lastSaved = () => setSettingMock.mock.calls.at(-1);

beforeEach(() => {
  getSettingMock.mockResolvedValue({ max_concurrent_workers: 2, ping_pong_watchdog: true });
  setSettingMock.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Settings -> Team panel', () => {
  it('sits in the AI Core group right after Tools', () => {
    expect(BUILTIN_TAB_IDS.indexOf('team')).toBe(BUILTIN_TAB_IDS.indexOf('tools') + 1);
    expect(BUILTIN_TAB_IDS.indexOf('team')).toBeLessThan(BUILTIN_TAB_IDS.indexOf('appearance'));
  });

  it('shows the saved new-team defaults over the built-in ones, with no turn time limit', async () => {
    renderPanel();
    await waitFor(() => expect(inputOf('team-settings-max_concurrent_workers').value).toBe('2'));
    expect(getSettingMock).toHaveBeenCalledWith('team.defaults');
    expect(inputOf('team-settings-max_rework_cycles').value).toBe('2');
    // The step limit is off unless the user sets one.
    expect(inputOf('team-settings-max_steps_per_turn').value).toBe('');
    expect(screen.getByTestId('team-settings-ping-pong')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('team-settings-write-scope')).toHaveAttribute('aria-checked', 'true');
    // New teams wait for the user's confirmation of each requirement unless turned off.
    expect(screen.getByTestId('team-settings-confirmation')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('team-settings-panel')).not.toHaveTextContent(/duration/i);
  });

  it('saves the whole set on each change and stores an emptied box as "no limit"', async () => {
    renderPanel();
    await waitFor(() => expect(inputOf('team-settings-max_concurrent_workers').value).toBe('2'));

    fireEvent.click(screen.getByTestId('team-settings-ping-pong'));
    await waitFor(() => expect(setSettingMock).toHaveBeenCalled());
    expect(lastSaved()).toEqual([
      'team.defaults',
      {
        enforce_write_scope: true,
        max_steps_per_turn: null,
        token_budget: null,
        max_rework_cycles: 2,
        max_concurrent_workers: 2,
        ping_pong_watchdog: false,
        require_requirement_confirmation: true,
      },
    ]);

    fireEvent.click(screen.getByTestId('team-settings-confirmation'));
    await waitFor(() => expect(lastSaved()?.[1]).toMatchObject({ require_requirement_confirmation: false }));

    const steps = inputOf('team-settings-max_steps_per_turn');
    fireEvent.change(steps, { target: { value: '80' } });
    fireEvent.blur(steps);
    await waitFor(() => expect(lastSaved()?.[1]).toMatchObject({ max_steps_per_turn: 80 }));

    const workers = inputOf('team-settings-max_concurrent_workers');
    fireEvent.change(workers, { target: { value: '' } });
    fireEvent.blur(workers);
    await waitFor(() => expect(lastSaved()?.[1]).toMatchObject({ max_concurrent_workers: null }));
  });

  it('reports a failed save and keeps showing the stored value', async () => {
    setSettingMock.mockRejectedValueOnce(new Error('backend offline'));
    renderPanel();
    await waitFor(() => expect(screen.getByTestId('team-settings-ping-pong')).toHaveAttribute('aria-checked', 'true'));

    fireEvent.click(screen.getByTestId('team-settings-ping-pong'));
    await waitFor(() => expect(messageErrorMock).toHaveBeenCalled());
    expect(messageErrorMock.mock.calls[0][0]).toContain('team.defaultsPanel.saveFailed');
    await waitFor(() => expect(screen.getByTestId('team-settings-ping-pong')).toHaveAttribute('aria-checked', 'true'));
  });
});
