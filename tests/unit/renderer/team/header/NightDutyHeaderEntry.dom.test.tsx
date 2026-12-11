/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NightDutyRecord, NightDutyStatus } from '@/common/types/todo/nightDuty';

const { statusInvokeMock, endInvokeMock } = vi.hoisted(() => ({
  statusInvokeMock: vi.fn<() => Promise<NightDutyStatus>>(),
  endInvokeMock: vi.fn<() => Promise<undefined>>(async () => undefined),
}));

const translations: Record<string, string> = {
  'team.workbench.night.button': 'Night duty',
  'team.workbench.night.runningChip': 'On duty until {{until}}',
  'team.workbench.night.title': 'Night duty',
  'team.workbench.night.intro': 'Night duty intro',
  'team.workbench.night.report.last': 'Last night',
};

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      const template = translations[key] ?? key;
      if (!params) return template;
      return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(params[name] ?? ''));
    },
  }),
}));

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: {
      ...actual.Message,
      success: vi.fn(),
      error: vi.fn(),
    },
  };
});

vi.mock('@/common', () => ({
  ipcBridge: {
    workbench: {
      night: {
        status: { invoke: () => statusInvokeMock() },
        end: { invoke: () => endInvokeMock() },
      },
    },
  },
}));

vi.mock('@/renderer/pages/team/Workbench/NightDuty/NightReport', () => ({
  default: () => <div data-testid='mock-night-report' />,
}));

vi.mock('@/renderer/pages/team/Workbench/NightDuty/NightStartPanel', () => ({
  default: () => <div data-testid='mock-night-start-panel' />,
}));

import NightDutyEntry from '@/renderer/pages/team/Workbench/NightDuty';
import styles from '@/renderer/pages/team/Workbench/WorkbenchPage.module.css';

const makeRecord = (overrides: Partial<NightDutyRecord> = {}): NightDutyRecord => ({
  id: 'night-1',
  team_id: 'team-1',
  team_name: 'Alpha workbench',
  started_at: 1_700_000_000_000,
  until: 1_700_020_000_000,
  until_label: '07:30',
  status: 'running',
  workspace: '/tmp/alpha-night',
  worktree: '/tmp/alpha-night',
  branch: 'team/alpha',
  base: 'main',
  keys: ['R1'],
  requirements: [],
  blockers: [],
  uncommitted: [],
  problems: [],
  ...overrides,
});

const makeStatus = (overrides: Partial<NightDutyStatus> = {}): NightDutyStatus => ({
  running: null,
  last: null,
  ready: { isolated: true, work: [] },
  ...overrides,
});

describe('NightDutyEntry header button and tooltip', () => {
  beforeEach(() => {
    localStorage.clear();
    statusInvokeMock.mockReset().mockResolvedValue(makeStatus());
    endInvokeMock.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders the idle label for tooltip and applies header collapse classes', async () => {
    const user = userEvent.setup();
    render(
      <NightDutyEntry
        team_id='team-1'
        onOpenTeam={vi.fn()}
        buttonClassName={styles.nightDutyBtn}
        labelClassName={styles.nightDutyLabel}
      />
    );

    const button = screen.getByTestId('night-duty-btn');
    await waitFor(() => {
      expect(statusInvokeMock).toHaveBeenCalledTimes(1);
    });

    expect(button).toHaveClass(styles.nightDutyBtn, 'arco-btn-secondary');
    expect(button).toHaveAttribute('aria-label', 'Night duty');
    expect(button).toHaveAttribute('data-running', 'false');

    const label = screen.getByText('Night duty');
    expect(label).toHaveClass(styles.nightDutyLabel);

    await user.hover(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Night duty');
  });

  it('keeps primary active styling and renders the running label in the tooltip', async () => {
    const user = userEvent.setup();
    statusInvokeMock.mockResolvedValue(makeStatus({ running: makeRecord({ until_label: '07:30' }) }));

    render(
      <NightDutyEntry
        team_id='team-1'
        onOpenTeam={vi.fn()}
        buttonClassName={styles.nightDutyBtn}
        labelClassName={styles.nightDutyLabel}
      />
    );

    const button = screen.getByTestId('night-duty-btn');
    await waitFor(() => {
      expect(button).toHaveAttribute('data-running', 'true');
    });

    expect(button).toHaveClass(styles.nightDutyBtn, 'arco-btn-primary');
    expect(button).toHaveAttribute('aria-label', 'On duty until 07:30');
    expect(screen.getByText('On duty until 07:30')).toHaveClass(styles.nightDutyLabel);

    await user.hover(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('On duty until 07:30');
  });

  it('shows the unseen morning-report badge dot and marks it seen when opened', async () => {
    const user = userEvent.setup();
    const finished = makeRecord({ id: 'night-finished-1', status: 'ended', ended_by: 'time' });
    statusInvokeMock.mockResolvedValue(makeStatus({ last: finished }));

    const { container } = render(
      <NightDutyEntry
        team_id='team-1'
        onOpenTeam={vi.fn()}
        buttonClassName={styles.nightDutyBtn}
        labelClassName={styles.nightDutyLabel}
      />
    );

    await waitFor(() => {
      expect(container.querySelector('.arco-badge-dot')).not.toBeNull();
    });

    await user.click(screen.getByTestId('night-duty-btn'));

    expect(await screen.findByTestId('night-drawer')).toBeInTheDocument();
    await waitFor(() => {
      expect(statusInvokeMock).toHaveBeenCalledTimes(2);
    });
    expect(localStorage.getItem('workbench.night.seen.team-1')).toBe('night-finished-1');
  });
});
