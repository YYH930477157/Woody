/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ITeamPolicyViolationEvent, ITeamSlotWork, TTeam } from '@/common/types/team/teamTypes';
import type { TeamGuardrails } from '@/common/types/team/governance';

const {
  pauseSlotWorkMock,
  updateGuardrailsMock,
  grantSharedWriteMock,
  handlers,
  messageSuccessMock,
  messageErrorMock,
} = vi.hoisted(() => {
  const map: Record<string, Array<(e: unknown) => void>> = {};
  return {
    pauseSlotWorkMock: vi.fn(),
    updateGuardrailsMock: vi.fn(),
    grantSharedWriteMock: vi.fn(),
    handlers: map,
    messageSuccessMock: vi.fn(),
    messageErrorMock: vi.fn(),
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (opts?.defaultValue && typeof opts.defaultValue === 'string') return opts.defaultValue;
      return opts ? `${key}:${JSON.stringify(opts)}` : key;
    },
  }),
}));

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: {
      ...actual.Message,
      success: (...args: unknown[]) => messageSuccessMock(...args),
      error: (...args: unknown[]) => messageErrorMock(...args),
    },
  };
});

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      pauseSlotWork: { invoke: (...args: unknown[]) => pauseSlotWorkMock(...args) },
      updateGuardrails: { invoke: (...args: unknown[]) => updateGuardrailsMock(...args) },
      grantSharedWrite: { invoke: (...args: unknown[]) => grantSharedWriteMock(...args) },
      policyViolation: {
        on: (cb: (e: unknown) => void) => {
          handlers.policyViolation = [...(handlers.policyViolation ?? []), cb];
          return () => {
            handlers.policyViolation = (handlers.policyViolation ?? []).filter((fn) => fn !== cb);
          };
        },
      },
      guardrailTriggered: {
        on: (cb: (e: unknown) => void) => {
          handlers.guardrailTriggered = [...(handlers.guardrailTriggered ?? []), cb];
          return () => {
            handlers.guardrailTriggered = (handlers.guardrailTriggered ?? []).filter((fn) => fn !== cb);
          };
        },
      },
      watchdogAlert: {
        on: (cb: (e: unknown) => void) => {
          handlers.watchdogAlert = [...(handlers.watchdogAlert ?? []), cb];
          return () => {
            handlers.watchdogAlert = (handlers.watchdogAlert ?? []).filter((fn) => fn !== cb);
          };
        },
      },
      mailboxChanged: {
        on: (cb: (e: unknown) => void) => {
          handlers.mailboxChanged = [...(handlers.mailboxChanged ?? []), cb];
          return () => {
            handlers.mailboxChanged = (handlers.mailboxChanged ?? []).filter((fn) => fn !== cb);
          };
        },
      },
      taskChanged: {
        on: (cb: (e: unknown) => void) => {
          handlers.taskChanged = [...(handlers.taskChanged ?? []), cb];
          return () => {
            handlers.taskChanged = (handlers.taskChanged ?? []).filter((fn) => fn !== cb);
          };
        },
      },
    },
  },
}));

import {
  GovernanceCreateSection,
  readTeamGovernance,
  removeTeamGovernance,
  saveTeamGovernance,
  TeamGovernanceBanner,
  TeamGovernanceControl,
  useTeamGovernance,
} from '@/renderer/pages/team/WorkflowPresets/Governance';

const makeTeam = (over: Partial<TTeam> = {}): TTeam => ({
  id: 'team-gov-1',
  user_id: 'u-1',
  name: 'Meter Team',
  workspace: 'E:/meter',
  workspace_mode: 'shared',
  leader_assistant_id: 'slot-lead',
  assistants: [
    {
      slot_id: 'slot-lead',
      conversation_id: 'c-lead',
      role: 'leader',
      assistant_backend: 'aionrs',
      assistant_name: '总管',
      status: 'idle',
      context_reset: { supported: true, availability: 'ready' },
      write_policy: { mode: 'readonly', auxiliary_writable_paths: ['.woody/business.md'] },
    },
    {
      slot_id: 'slot-alarm',
      conversation_id: 'c-alarm',
      role: 'teammate',
      assistant_backend: 'aionrs',
      assistant_name: '告警专家',
      status: 'active',
      context_reset: { supported: true, availability: 'ready' },
      write_policy: { mode: 'scoped', writable_paths: ['src/alarm/'] },
    },
  ],
  guardrails: {
    enforce_write_scope: true,
    max_steps_per_turn: 40,
    max_rework_cycles: 2,
  },
  created_at: 1000,
  updated_at: 1000,
  ...over,
});

const makeSlotWork = (over: Partial<ITeamSlotWork> = {}): ITeamSlotWork => ({
  slot_id: 'slot-lead',
  role: 'lead',
  state: 'running',
  queued_foreground_count: 0,
  queued_background_count: 0,
  active_turn_id: 'turn-1',
  active_turn_started_at_ms: Date.now() - 11 * 60_000,
  active_turn_elapsed_ms: 11 * 60_000,
  active_turn_slow: true,
  active_turn_slow_threshold_ms: 180_000,
  blocked_reason: null,
  team_run_id: 'run-1',
  ...over,
});

beforeEach(() => {
  localStorage.clear();
  handlers.policyViolation = [];
  handlers.guardrailTriggered = [];
  handlers.watchdogAlert = [];
  handlers.mailboxChanged = [];
  handlers.taskChanged = [];
  pauseSlotWorkMock.mockResolvedValue(undefined);
  updateGuardrailsMock.mockResolvedValue({});
  grantSharedWriteMock.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('useTeamGovernance', () => {
  it('never pauses or warns about a member because its turn has run for a long time', () => {
    vi.useFakeTimers();
    try {
      // A snapshot saved by an earlier build may still carry the old 10-minute limit.
      saveTeamGovernance('team-gov-1', {
        guardrails: { max_turn_duration_ms: 10 * 60_000 } as TeamGuardrails,
        policiesByName: {},
      });
      const onSlotPaused = vi.fn();
      const { result } = renderHook(() =>
        useTeamGovernance({
          team: makeTeam(),
          // A slow local model: three hours into one turn, no steps reported yet.
          slotWorkBySlot: { 'slot-lead': makeSlotWork({ active_turn_started_at_ms: Date.now() - 3 * 60 * 60_000 }) },
          onSlotPaused,
        })
      );
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(pauseSlotWorkMock).not.toHaveBeenCalled();
      expect(onSlotPaused).not.toHaveBeenCalled();
      expect(result.current.guardrailAlerts).toHaveLength(0);
      expect(result.current).not.toHaveProperty('extendTurnDuration');
    } finally {
      vi.useRealTimers();
    }
  });

  it('records policy violations from WS and handles temporary write-grant failures cleanly', async () => {
    const { result } = renderHook(() =>
      useTeamGovernance({
        team: makeTeam(),
        slotWorkBySlot: {},
      })
    );

    const violation: ITeamPolicyViolationEvent = {
      id: 'v-1',
      team_id: 'team-gov-1',
      slot_id: 'slot-alarm',
      path: 'src/display.c',
      tool: 'edit_file',
      reason: 'out_of_scope',
      actual_owner: { expert_id: 'display', name: '显示专家' },
      created_at: Date.now(),
    };

    act(() => {
      handlers.policyViolation.forEach((cb) => cb(violation));
    });
    expect(result.current.violations).toHaveLength(1);

    grantSharedWriteMock.mockRejectedValueOnce(new Error('not supported'));
    let ok = true;
    await act(async () => {
      ok = await result.current.grantWriteAccess(violation);
    });
    expect(ok).toBe(false);
    expect(result.current.violations).toHaveLength(1);

    await act(async () => {
      ok = await result.current.grantWriteAccess(violation);
    });
    expect(ok).toBe(true);
    expect(result.current.violations).toHaveLength(0);
  });

  it('keeps one record per member and file for changes that went through, without flagging the member', () => {
    const { result } = renderHook(() => useTeamGovernance({ team: makeTeam(), slotWorkBySlot: {} }));
    const record: ITeamPolicyViolationEvent = {
      id: 'v-1',
      team_id: 'team-gov-1',
      slot_id: 'slot-alarm',
      path: 'src/display.c',
      tool: 'edit_file',
      reason: 'out_of_scope',
      actual_owner: { name: '显示专家' },
      allowed: true,
      created_at: Date.now(),
    };

    act(() => {
      handlers.policyViolation.forEach((cb) => cb(record));
      handlers.policyViolation.forEach((cb) => cb({ ...record, id: 'v-2' }));
    });
    expect(result.current.violations.map((item) => item.id)).toEqual(['v-2']);
    expect(result.current.alertLevelBySlot.has('slot-alarm')).toBe(false);
  });

  it('persists updated guardrails locally even if backend PATCH is unavailable', async () => {
    updateGuardrailsMock.mockRejectedValueOnce(new Error('404'));
    const team = makeTeam({ guardrails: undefined });
    saveTeamGovernance(team.id, { guardrails: { max_steps_per_turn: 30 }, policiesByName: {} });

    const { result } = renderHook(() =>
      useTeamGovernance({
        team,
        slotWorkBySlot: {},
      })
    );
    expect(result.current.guardrails.max_steps_per_turn).toBe(30);

    await act(async () => {
      await result.current.updateGuardrails({ ...result.current.guardrails, max_steps_per_turn: 55 });
    });
    expect(result.current.guardrails.max_steps_per_turn).toBe(55);
  });

  it('warns about ping-pong mailbox loops when the switch is on, without pausing anyone', () => {
    const { result } = renderHook(() =>
      useTeamGovernance({
        team: makeTeam({ guardrails: { ping_pong_watchdog: true } }),
        slotWorkBySlot: {},
      })
    );

    const now = Date.now();
    const exchanges = [
      { id: 'm1', from: 'slot-lead', to: 'slot-alarm', at: now - 5_000 },
      { id: 'm2', from: 'slot-alarm', to: 'slot-lead', at: now - 4_000 },
      { id: 'm3', from: 'slot-lead', to: 'slot-alarm', at: now - 3_000 },
      { id: 'm4', from: 'slot-alarm', to: 'slot-lead', at: now - 2_000 },
      { id: 'm5', from: 'slot-lead', to: 'slot-alarm', at: now - 1_000 },
      { id: 'm6', from: 'slot-alarm', to: 'slot-lead', at: now },
    ];

    act(() => {
      for (const item of exchanges) {
        handlers.mailboxChanged.forEach((cb) =>
          cb({
            team_id: 'team-gov-1',
            change: 'created',
            message: {
              id: item.id,
              team_id: 'team-gov-1',
              from_agent_id: item.from,
              to_agent_id: item.to,
              msg_type: 'message',
              content: 'ping pong',
              files: [],
              read: true,
              created_at: item.at,
            },
          })
        );
      }
    });

    expect(result.current.watchdogAlerts).toHaveLength(1);
    expect(result.current.watchdogAlerts[0]?.kind).toBe('ping_pong');
    expect(result.current.watchdogAlerts[0]?.paused).toBe(false);
    expect(pauseSlotWorkMock).not.toHaveBeenCalled();
    expect(result.current.alertLevelBySlot.get('slot-alarm')).toBe('tripped');
    expect(result.current.alertLevelBySlot.get('slot-lead')).toBe('warning');

    act(() => {
      result.current.dismissWatchdogAlert(result.current.watchdogAlerts[0]!.id);
    });
    expect(result.current.watchdogAlerts).toHaveLength(0);
  });

  it('ignores rapid back-and-forth messages while the ping-pong switch is off (the default)', () => {
    const { result } = renderHook(() => useTeamGovernance({ team: makeTeam(), slotWorkBySlot: {} }));
    const now = Date.now();
    act(() => {
      for (let i = 0; i < 6; i++) {
        handlers.mailboxChanged.forEach((cb) =>
          cb({
            team_id: 'team-gov-1',
            change: 'created',
            message: {
              id: 'm' + i,
              team_id: 'team-gov-1',
              from_agent_id: i % 2 === 0 ? 'slot-lead' : 'slot-alarm',
              to_agent_id: i % 2 === 0 ? 'slot-alarm' : 'slot-lead',
              msg_type: 'message',
              content: 'question and answer',
              files: [],
              read: true,
              created_at: now - (6 - i) * 1_000,
            },
          })
        );
      }
    });
    expect(result.current.watchdogAlerts).toHaveLength(0);
  });

  it('triggers local step-count and token-budget guardrail alerts at warning and tripped thresholds', () => {
    const team = makeTeam({
      guardrails: {
        enforce_write_scope: true,
        max_steps_per_turn: 10,
        token_budget: 1000,
      },
    });

    const { result, rerender } = renderHook(
      ({ slotWork }: { slotWork: Record<string, ITeamSlotWork | undefined> }) =>
        useTeamGovernance({ team, slotWorkBySlot: slotWork }),
      {
        initialProps: {
          slotWork: {
            'slot-alarm': makeSlotWork({
              slot_id: 'slot-alarm',
              active_turn_started_at_ms: Date.now() - 1_000,
              turn_step_count: 8,
              session_input_tokens: 600,
              session_output_tokens: 250,
            }),
          },
        },
      }
    );

    expect(result.current.guardrailAlerts.find((a) => a.metric === 'turn_steps')?.level).toBe('warning');
    expect(result.current.guardrailAlerts.find((a) => a.metric === 'token_budget')?.level).toBe('warning');
    expect(result.current.alertLevelBySlot.get('slot-alarm')).toBe('warning');

    rerender({
      slotWork: {
        'slot-alarm': makeSlotWork({
          slot_id: 'slot-alarm',
          active_turn_started_at_ms: Date.now() - 1_000,
          turn_step_count: 10,
          session_input_tokens: 700,
          session_output_tokens: 400,
        }),
      },
    });

    expect(result.current.guardrailAlerts.find((a) => a.metric === 'turn_steps')?.level).toBe('tripped');
    expect(result.current.guardrailAlerts.find((a) => a.metric === 'token_budget')?.level).toBe('tripped');
    expect(result.current.alertLevelBySlot.get('slot-alarm')).toBe('tripped');
  });
});

describe('Governance UI components', () => {
  it('shows the Settings -> Team defaults in GovernanceCreateSection and links to the panel', async () => {
    const onOpenSettings = vi.fn();
    render(
      <GovernanceCreateSection
        guardrails={{
          enforce_write_scope: true,
          max_steps_per_turn: null,
          max_rework_cycles: 2,
          max_concurrent_workers: 3,
        }}
        disabled={false}
        onOpenSettings={onOpenSettings}
      />
    );
    expect(screen.getByTestId('team-experts-write-scope-tag')).toHaveTextContent('team.defaultsPanel.writeScopeOn');
    expect(screen.getByTestId('team-experts-governance')).toHaveTextContent('team.governance.summaryConcurrency');
    // No step tag when the step limit is off, and no inputs in the dialog any more.
    expect(screen.getByTestId('team-experts-governance')).not.toHaveTextContent('team.governance.summarySteps');
    expect(screen.queryByRole('spinbutton')).toBeNull();

    // The back-and-forth warning is off by default, so it gets no tag.
    expect(screen.queryByTestId('team-experts-ping-pong-tag')).toBeNull();

    await userEvent.click(screen.getByTestId('team-experts-open-team-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('mentions the back-and-forth warning in GovernanceCreateSection when Settings turned it on', () => {
    render(
      <GovernanceCreateSection guardrails={{ enforce_write_scope: true, ping_pong_watchdog: true }} disabled={false} />
    );
    expect(screen.getByTestId('team-experts-ping-pong-tag')).toHaveTextContent('team.defaultsPanel.pingPongOn');
    expect(screen.queryByTestId('team-experts-open-team-settings')).toBeNull();
  });

  it('shows guardrail alerts with manual pause and dismiss actions, and no extend button', async () => {
    const pauseSlot = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const dismissGuardrailAlert = vi.fn();
    const governance = {
      guardrails: { max_steps_per_turn: 40 },
      policyBySlot: new Map(),
      violations: [],
      guardrailAlerts: [
        {
          id: 'alert-1',
          team_id: 'team-gov-1',
          slot_id: 'slot-lead',
          metric: 'turn_steps' as const,
          level: 'warning' as const,
          current: 32,
          limit: 40,
          paused: false,
          source: 'local' as const,
          created_at: Date.now(),
        },
      ],
      watchdogAlerts: [],
      alertLevelBySlot: new Map<'slot-lead', 'warning'>([['slot-lead', 'warning']]),
      totalSessionTokens: 0,
      updateGuardrails: vi.fn(async () => undefined),
      grantWriteAccess: vi.fn(async () => true),
      pauseSlot,
      dismissViolation: vi.fn(),
      dismissGuardrailAlert,
      dismissWatchdogAlert: vi.fn(),
    };

    render(<TeamGovernanceBanner governance={governance} nameOf={() => '总管'} />);
    expect(screen.getByTestId('team-governance-banner')).toHaveAttribute('data-kind', 'guardrail');

    expect(screen.queryByTestId('governance-extend-duration')).toBeNull();

    // Failure path followed by success path on manual pause.
    await userEvent.click(screen.getByTestId('governance-pause-slot'));
    expect(messageErrorMock).toHaveBeenCalled();
    await userEvent.click(screen.getByTestId('governance-pause-slot'));
    expect(dismissGuardrailAlert).toHaveBeenCalledWith('alert-1');

    await userEvent.click(screen.getByTestId('governance-dismiss-alert'));
    expect(dismissGuardrailAlert).toHaveBeenCalledTimes(2);
  });

  it('opens governance modal from header button, saves updated guardrails, and cleans up storage', async () => {
    saveTeamGovernance('temp-team', { guardrails: { max_steps_per_turn: 20 }, policiesByName: {} });
    expect(readTeamGovernance('temp-team')?.guardrails.max_steps_per_turn).toBe(20);
    removeTeamGovernance('temp-team');
    expect(readTeamGovernance('temp-team')).toBeUndefined();

    localStorage.setItem('team-governance-corrupt', '{bad-json');
    expect(readTeamGovernance('corrupt')).toBeUndefined();

    const updateGuardrails = vi.fn(async () => undefined);
    const onVisibleChange = vi.fn();
    const team = makeTeam();
    const governance = {
      guardrails: team.guardrails!,
      policyBySlot: new Map([['slot-lead', team.assistants[0].write_policy!]]),
      violations: [],
      guardrailAlerts: [],
      watchdogAlerts: [],
      alertLevelBySlot: new Map(),
      totalSessionTokens: 15000,
      updateGuardrails,
      grantWriteAccess: vi.fn(async () => true),
      pauseSlot: vi.fn(async () => true),
      dismissViolation: vi.fn(),
      dismissGuardrailAlert: vi.fn(),
      dismissWatchdogAlert: vi.fn(),
    };

    render(
      <TeamGovernanceControl
        assistants={team.assistants}
        colorOf={() => '#5c9ea4'}
        slotWorkBySlot={{
          'slot-lead': makeSlotWork({ session_input_tokens: 10000, session_output_tokens: 5000 }),
        }}
        governance={governance}
        visible
        onVisibleChange={onVisibleChange}
      />
    );

    await userEvent.click(screen.getByTestId('team-governance-entry'));
    expect(onVisibleChange).toHaveBeenCalledWith(true);

    expect(screen.queryByTestId('governance-modal-duration')).toBeNull();
    await userEvent.click(screen.getByTestId('governance-modal-write-scope'));
    await userEvent.click(screen.getByTestId('governance-modal-ping-pong'));
    await userEvent.click(screen.getByText('common.save'));
    expect(updateGuardrails).toHaveBeenCalledWith(
      expect.objectContaining({ enforce_write_scope: false, ping_pong_watchdog: true })
    );
    expect(onVisibleChange).toHaveBeenCalledWith(false);
  });

  it('shows violation banner with temporary grant action and renders member write policies in modal', async () => {
    const grantWriteAccess = vi.fn(async () => true);
    const dismissViolation = vi.fn();
    const updateGuardrails = vi.fn(async () => undefined);
    const team = makeTeam();
    const governance = {
      guardrails: team.guardrails!,
      policyBySlot: new Map([
        ['slot-lead', team.assistants[0].write_policy!],
        ['slot-alarm', team.assistants[1].write_policy!],
      ]),
      violations: [
        {
          id: 'v-1',
          team_id: team.id,
          slot_id: 'slot-alarm',
          path: 'src/display.c',
          tool: 'edit_file',
          reason: 'out_of_scope' as const,
          actual_owner: { name: '显示专家' },
          created_at: Date.now(),
        },
      ],
      guardrailAlerts: [],
      watchdogAlerts: [],
      alertLevelBySlot: new Map<'slot-alarm', 'tripped'>([['slot-alarm', 'tripped']]),
      totalSessionTokens: 12000,
      updateGuardrails,
      grantWriteAccess,
      pauseSlot: vi.fn(async () => true),
      dismissViolation,
      dismissGuardrailAlert: vi.fn(),
      dismissWatchdogAlert: vi.fn(),
    };

    const onVisibleChange = vi.fn();
    render(
      <>
        <TeamGovernanceBanner governance={governance} nameOf={(id) => (id === 'slot-alarm' ? '告警专家' : id)} />
        <TeamGovernanceControl
          assistants={team.assistants}
          colorOf={() => '#5c9ea4'}
          slotWorkBySlot={{}}
          governance={governance}
          visible
          onVisibleChange={onVisibleChange}
        />
      </>
    );

    expect(screen.getByTestId('team-governance-banner')).toHaveAttribute('data-kind', 'violation');
    await userEvent.click(screen.getByTestId('governance-grant-write'));
    expect(grantWriteAccess).toHaveBeenCalledTimes(1);

    expect(screen.getByTestId('governance-member-policy-slot-lead')).toBeInTheDocument();
    expect(screen.getByTestId('governance-member-policy-slot-alarm')).toHaveTextContent('src/alarm/');
  });

  it("shows a change to another expert's file as a record, with no grant button", async () => {
    const dismissViolation = vi.fn();
    const team = makeTeam();
    const governance = {
      guardrails: team.guardrails!,
      policyBySlot: new Map(),
      violations: [
        {
          id: 'v-9',
          team_id: team.id,
          slot_id: 'slot-alarm',
          path: 'src/display.c',
          tool: 'edit_file',
          reason: 'out_of_scope' as const,
          actual_owner: { name: '显示专家' },
          allowed: true,
          created_at: Date.now(),
        },
      ],
      guardrailAlerts: [],
      watchdogAlerts: [],
      alertLevelBySlot: new Map(),
      totalSessionTokens: 0,
      updateGuardrails: vi.fn(async () => undefined),
      grantWriteAccess: vi.fn(async () => true),
      pauseSlot: vi.fn(async () => true),
      dismissViolation,
      dismissGuardrailAlert: vi.fn(),
      dismissWatchdogAlert: vi.fn(),
    };
    render(<TeamGovernanceBanner governance={governance} nameOf={(id) => (id === 'slot-alarm' ? '告警专家' : id)} />);

    const banner = screen.getByTestId('team-governance-banner');
    expect(banner).toHaveAttribute('data-kind', 'cross-owner-edit');
    expect(banner).toHaveTextContent('team.governance.crossOwnerEdit');
    expect(screen.queryByTestId('governance-grant-write')).toBeNull();
    await userEvent.click(screen.getByTestId('governance-dismiss-violation'));
    expect(dismissViolation).toHaveBeenCalledWith('v-9');
  });

  it.each([
    ['evaluation_only' as const, 'team.governance.violationEvaluationOnly'],
    ['task_required' as const, 'team.governance.violationTaskRequired'],
  ])('explains a %s refusal and offers no grant, which would not let the change through', (reason, text) => {
    const team = makeTeam();
    const governance = {
      guardrails: team.guardrails!,
      policyBySlot: new Map(),
      violations: [
        {
          id: `v-${reason}`,
          team_id: team.id,
          slot_id: 'slot-alarm',
          path: 'alarm/alarm.c',
          tool: 'Write',
          reason,
          allowed: false,
          created_at: Date.now(),
        },
      ],
      guardrailAlerts: [],
      watchdogAlerts: [],
      alertLevelBySlot: new Map(),
      totalSessionTokens: 0,
      updateGuardrails: vi.fn(async () => undefined),
      grantWriteAccess: vi.fn(async () => true),
      pauseSlot: vi.fn(async () => true),
      dismissViolation: vi.fn(),
      dismissGuardrailAlert: vi.fn(),
      dismissWatchdogAlert: vi.fn(),
    };
    render(<TeamGovernanceBanner governance={governance} nameOf={(id) => (id === 'slot-alarm' ? '告警专家' : id)} />);

    const banner = screen.getByTestId('team-governance-banner');
    expect(banner).toHaveAttribute('data-kind', 'violation');
    expect(banner).toHaveTextContent(text);
    expect(screen.queryByTestId('governance-grant-write')).toBeNull();
  });

  it('shows watchdog banner with pause and dismiss actions', async () => {
    const pauseSlot = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const dismissWatchdogAlert = vi.fn();
    const governance = {
      guardrails: {},
      policyBySlot: new Map(),
      violations: [],
      guardrailAlerts: [],
      watchdogAlerts: [
        {
          id: 'wd-1',
          team_id: 'team-gov-1',
          kind: 'idle_polling' as const,
          slot_id: 'slot-alarm',
          count: 4,
          paused: false,
          source: 'backend' as const,
          created_at: Date.now(),
        },
      ],
      alertLevelBySlot: new Map<'slot-alarm', 'tripped'>([['slot-alarm', 'tripped']]),
      totalSessionTokens: 0,
      updateGuardrails: vi.fn(async () => undefined),
      grantWriteAccess: vi.fn(async () => true),
      pauseSlot,
      dismissViolation: vi.fn(),
      dismissGuardrailAlert: vi.fn(),
      dismissWatchdogAlert,
    };

    render(<TeamGovernanceBanner governance={governance} nameOf={() => '告警专家'} />);
    expect(screen.getByTestId('team-governance-banner')).toHaveAttribute('data-kind', 'watchdog');
    expect(screen.getByTestId('team-governance-banner')).toHaveAttribute('data-watchdog-kind', 'idle_polling');

    await userEvent.click(screen.getByTestId('governance-pause-watchdog'));
    expect(messageErrorMock).toHaveBeenCalled();

    await userEvent.click(screen.getByTestId('governance-pause-watchdog'));
    expect(dismissWatchdogAlert).toHaveBeenCalledWith('wd-1');

    await userEvent.click(screen.getByTestId('governance-dismiss-watchdog'));
    expect(dismissWatchdogAlert).toHaveBeenCalledTimes(2);
  });

  it('renders TeamGovernanceControl as an icon button with tooltip, badge dot, and disabled state', async () => {
    const user = userEvent.setup();
    const onVisibleChange = vi.fn();
    const team = makeTeam();
    const governance = {
      guardrails: team.guardrails!,
      policyBySlot: new Map(),
      violations: [
        {
          id: 'v-dot',
          team_id: team.id,
          slot_id: 'slot-alarm',
          path: 'src/display.c',
          tool: 'edit_file',
          reason: 'out_of_scope' as const,
          created_at: Date.now(),
        },
      ],
      guardrailAlerts: [],
      watchdogAlerts: [],
      alertLevelBySlot: new Map(),
      totalSessionTokens: 0,
      updateGuardrails: vi.fn(async () => undefined),
      grantWriteAccess: vi.fn(async () => true),
      pauseSlot: vi.fn(async () => true),
      dismissViolation: vi.fn(),
      dismissGuardrailAlert: vi.fn(),
      dismissWatchdogAlert: vi.fn(),
    };

    const { container, rerender } = render(
      <TeamGovernanceControl
        assistants={team.assistants}
        colorOf={() => '#5c9ea4'}
        slotWorkBySlot={{}}
        governance={governance}
        visible={false}
        onVisibleChange={onVisibleChange}
      />
    );

    const entry = screen.getByTestId('team-governance-entry');
    expect(entry).toHaveTextContent('');
    expect(entry).toHaveAttribute('aria-label', 'team.governance.headerAction');
    expect(container.querySelector('.arco-badge-dot')).not.toBeNull();

    await user.hover(entry);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('team.governance.headerAction');

    rerender(
      <TeamGovernanceControl
        assistants={team.assistants}
        colorOf={() => '#5c9ea4'}
        slotWorkBySlot={{}}
        governance={governance}
        visible={false}
        onVisibleChange={onVisibleChange}
        disabled
      />
    );
    expect(screen.getByTestId('team-governance-entry')).toBeDisabled();
  });
});
