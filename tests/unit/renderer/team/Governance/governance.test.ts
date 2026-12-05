/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  buildExpertTeamWritePolicies,
  canGrantViolation,
  evaluateWritePolicy,
  handPickedTeamGuardrails,
  matchExpertPathPattern,
  normalizeTeamGuardrails,
  resolveFileOwner,
  resolveTeamDefaults,
  type TeamGuardrails,
  WOODY_GENERATED_END,
  WOODY_GENERATED_START,
} from '@/common/types/team/governance';
import type { ModuleExpert } from '@/common/types/team/moduleExperts';

const experts: ModuleExpert[] = [
  { id: 'alarm', name: '告警专家', summary: 'Alarms', paths: ['src/alarm/', 'src/common/alarm_cfg.h'] },
  { id: 'display', name: '显示专家', summary: 'Display', paths: ['src/display_*.c', 'src/display.h'] },
];

const shared = ['src/task_table.c', 'include/common.h'];

describe('matchExpertPathPattern', () => {
  it('matches exact files, folder prefixes, and single-segment wildcards', () => {
    expect(matchExpertPathPattern('src/alarm/sub/check.c', 'src/alarm/')).toBeGreaterThan(0);
    expect(matchExpertPathPattern('src/display_lcd.c', 'src/display_*.c')).toBeGreaterThan(0);
    expect(matchExpertPathPattern('src/sub/display_lcd.c', 'src/display_*.c')).toBe(0);
  });

  it('rejects absolute paths and parent traversal attempts', () => {
    expect(matchExpertPathPattern('../etc/passwd', 'src/alarm/')).toBe(0);
    expect(matchExpertPathPattern('/abs/file.c', 'src/alarm/')).toBe(0);
  });
});

describe('resolveFileOwner', () => {
  it('prefers the longest matching entry across experts and shared paths', () => {
    const narrower: ModuleExpert[] = [
      { id: 'core', name: 'Core', summary: 'Core', paths: ['src/'] },
      { id: 'alarm', name: 'Alarm', summary: 'Alarm', paths: ['src/alarm/'] },
    ];
    expect(resolveFileOwner('src/alarm/detect.c', narrower)).toEqual({ kind: 'expert', expert: narrower[1] });
    expect(resolveFileOwner('src/task_table.c', experts, shared)).toEqual({ kind: 'shared' });
    expect(resolveFileOwner('drivers/uart.c', experts, shared)).toEqual({ kind: 'unowned' });
  });
});

describe('evaluateWritePolicy', () => {
  it('allows owned paths, auxiliary paths, and temporary grants while blocking out-of-scope edits', () => {
    const policies = buildExpertTeamWritePolicies({
      experts,
      knowledge: '.woody',
      sessionDir: '.woody/会话文件/team',
      enforce: true,
    });

    expect(
      evaluateWritePolicy({
        policy: policies.experts.alarm,
        relativePath: 'src/alarm/check.c',
        experts,
        shared,
      })
    ).toEqual({ allowed: true });

    expect(
      evaluateWritePolicy({
        policy: policies.experts.alarm,
        relativePath: '.woody/features/alarm.md',
        experts,
        shared,
      })
    ).toEqual({ allowed: true });

    expect(
      evaluateWritePolicy({
        policy: policies.experts.alarm,
        relativePath: 'src/task_table.c',
        temporaryGrants: ['src/task_table.c'],
        experts,
        shared,
      })
    ).toEqual({ allowed: true });

    expect(
      evaluateWritePolicy({
        policy: policies.experts.alarm,
        relativePath: 'src/display_lcd.c',
        experts,
        shared,
      })
    ).toEqual({ allowed: true, crossOwner: experts[1] });
  });

  it('lets experts fix other cards, business.md, shared and unowned files, as the expert rules ask', () => {
    const policies = buildExpertTeamWritePolicies({ experts, knowledge: '.woody', enforce: true });
    for (const relativePath of [
      '.woody/features/display.md',
      '.woody/business.md',
      'src/task_table.c',
      'drivers/uart.c',
    ]) {
      expect(evaluateWritePolicy({ policy: policies.experts.alarm, relativePath, experts, shared })).toEqual({
        allowed: true,
      });
    }
    const alarmPolicy = policies.experts.alarm;
    if (alarmPolicy.mode !== 'scoped') throw new Error('expected a scoped expert policy');
    expect(alarmPolicy.protected_markers).toEqual([
      { path: '.woody/features/*.md', start: WOODY_GENERATED_START, end: WOODY_GENERATED_END },
    ]);
  });

  it('lets the longest ownership entry decide, and gives every expert the shared files', () => {
    const nested: ModuleExpert[] = [
      { id: 'core', name: 'Core', summary: 'Core', paths: ['src/'] },
      { id: 'display', name: 'Display', summary: 'Display', paths: ['src/display/'] },
    ];
    const policies = buildExpertTeamWritePolicies({
      experts: nested,
      shared: ['src\\task_table.c'],
      knowledge: '.woody',
      enforce: true,
    });
    const core = policies.experts.core;
    if (core.mode !== 'scoped') throw new Error('expected a scoped expert policy');
    expect(core.auxiliary_writable_paths).toEqual(['.woody/', 'src/task_table.c']);
    const check = (id: string, relativePath: string) =>
      evaluateWritePolicy({ policy: policies.experts[id], relativePath, experts: nested });
    expect(check('core', 'src/display/lcd.c')).toEqual({ allowed: true, crossOwner: nested[1] });
    expect(check('display', 'src/display/lcd.c')).toEqual({ allowed: true });
    expect(check('display', 'src/main.c')).toEqual({ allowed: true, crossOwner: nested[0] });
    expect(check('display', 'src/task_table.c')).toEqual({ allowed: true });
  });

  it('keeps the knowledge and team folders writable when they sit outside a separate workspace', () => {
    const policies = buildExpertTeamWritePolicies({
      experts,
      knowledge: 'E:\\Proj\\.woody',
      sessionDir: 'E:\\Proj\\.woody\\会话文件\\2026-12-01_team',
      enforce: true,
    });
    const open = ['E:/Proj/.woody/', 'E:/Proj/.woody/会话文件/2026-12-01_team/'];
    expect(policies.dispatcher).toEqual({
      mode: 'scoped',
      writable_paths: [],
      auxiliary_writable_paths: open,
      protected_markers: [
        {
          path: 'E:/Proj/.woody/features/*.md',
          start: '<!-- woody:generated:start -->',
          end: '<!-- woody:generated:end -->',
        },
      ],
    });
    expect(policies.verifier).toEqual({ mode: 'readonly', auxiliary_writable_paths: open });
    const alarmPolicy = policies.experts.alarm;
    if (alarmPolicy.mode !== 'scoped') throw new Error('expected a scoped expert policy');
    expect(alarmPolicy.auxiliary_writable_paths).toEqual(open);
    expect(alarmPolicy.protected_markers?.[0]?.path).toBe('E:/Proj/.woody/features/*.md');
    expect(
      evaluateWritePolicy({ policy: policies.dispatcher, relativePath: 'E:/Proj/.woody/business.md', experts })
    ).toEqual({ allowed: true });
  });

  it('lets the dispatcher change unowned files and records its changes to expert files', () => {
    const policies = buildExpertTeamWritePolicies({
      experts,
      shared: ['src/task_table.c'],
      knowledge: '.woody',
      enforce: true,
    });
    const check = (relativePath: string) =>
      evaluateWritePolicy({ policy: policies.dispatcher, relativePath, experts, shared: ['src/task_table.c'] });

    expect(check('.woody/business.md')).toEqual({ allowed: true });
    expect(check('include/common.h')).toEqual({ allowed: true });
    expect(check('src/task_table.c')).toEqual({ allowed: true });
    expect(check('src/alarm/check.c')).toEqual({ allowed: true, crossOwner: experts[0] });
  });

  it('keeps the verifier read-only on source files', () => {
    const policies = buildExpertTeamWritePolicies({
      experts,
      knowledge: '.woody',
      enforce: true,
    });

    expect(evaluateWritePolicy({ policy: policies.verifier, relativePath: '.woody/business.md', experts })).toEqual({
      allowed: true,
    });
    expect(evaluateWritePolicy({ policy: policies.verifier, relativePath: 'drivers/uart.c', experts })).toEqual({
      allowed: false,
      reason: 'readonly_role',
      actualOwner: undefined,
    });
  });

  it('returns unrestricted policies when enforcement is disabled', () => {
    const policies = buildExpertTeamWritePolicies({ experts, knowledge: '.woody', enforce: false });
    expect(policies.dispatcher).toEqual({ mode: 'unrestricted' });
    expect(policies.verifier).toEqual({ mode: 'unrestricted' });
    expect(policies.experts.alarm).toEqual({ mode: 'unrestricted' });
  });
});

describe('normalizeTeamGuardrails', () => {
  it('rounds positive numbers, preserves null unlimited values, and drops invalid numbers', () => {
    expect(
      normalizeTeamGuardrails({
        enforce_write_scope: true,
        max_steps_per_turn: 39.6,
        max_concurrent_workers: -5,
        token_budget: null,
        max_rework_cycles: Number.NaN,
        ping_pong_watchdog: true,
        require_requirement_confirmation: false,
      })
    ).toEqual({
      enforce_write_scope: true,
      max_steps_per_turn: 40,
      token_budget: null,
      ping_pong_watchdog: true,
      require_requirement_confirmation: false,
    });
  });

  it('drops the old turn-duration limit from snapshots saved by earlier builds', () => {
    const legacy = { max_turn_duration_ms: 600_000, max_rework_cycles: 3 } as TeamGuardrails;
    expect(normalizeTeamGuardrails(legacy)).toEqual({ max_rework_cycles: 3 });
  });
});

describe('resolveTeamDefaults', () => {
  it('starts new teams with no step limit, no time limit, and the ping-pong warning off', () => {
    const defaults = resolveTeamDefaults(undefined);
    expect(defaults).toEqual({
      enforce_write_scope: true,
      max_steps_per_turn: null,
      token_budget: null,
      max_rework_cycles: 2,
      max_concurrent_workers: 3,
      ping_pong_watchdog: false,
      require_requirement_confirmation: true,
    });
    expect(defaults).not.toHaveProperty('max_turn_duration_ms');
  });

  it('lays the saved Settings → Team values over the built-in ones, keeping "no limit" as null', () => {
    expect(
      resolveTeamDefaults({ enforce_write_scope: false, max_concurrent_workers: null, max_steps_per_turn: 80 })
    ).toMatchObject({
      enforce_write_scope: false,
      max_concurrent_workers: null,
      max_steps_per_turn: 80,
      max_rework_cycles: 2,
    });
  });
});

describe('canGrantViolation', () => {
  it('offers a one-time grant only where a grant lets the write through', () => {
    expect(canGrantViolation('out_of_scope')).toBe(true);
    expect(canGrantViolation('readonly_role')).toBe(true);
    expect(canGrantViolation('shared_locked')).toBe(true);
    expect(canGrantViolation('protected_region')).toBe(false);
    expect(canGrantViolation('evaluation_only')).toBe(false);
    expect(canGrantViolation('task_required')).toBe(false);
  });
});

describe('handPickedTeamGuardrails', () => {
  const defaults = resolveTeamDefaults(undefined);

  it('gives a team led by the meter lead the confirmation gate and the rework limit only', () => {
    expect(handPickedTeamGuardrails('woody-meter-lead', defaults)).toEqual({
      require_requirement_confirmation: true,
      max_rework_cycles: 2,
    });
    expect(handPickedTeamGuardrails('woody-meter-lead', { ...defaults, max_rework_cycles: null })).toEqual({
      require_requirement_confirmation: true,
    });
  });

  it('gives nothing to other leads, or when the gate is off in the team defaults', () => {
    expect(handPickedTeamGuardrails('bare-aionrs', defaults)).toBeUndefined();
    expect(handPickedTeamGuardrails(undefined, defaults)).toBeUndefined();
    expect(
      handPickedTeamGuardrails('woody-meter-lead', { ...defaults, require_requirement_confirmation: false })
    ).toBeUndefined();
  });
});
