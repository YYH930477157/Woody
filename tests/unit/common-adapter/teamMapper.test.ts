/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import {
  fromBackendAssistant,
  fromBackendTeam,
  normalizeTeamStatus,
  toBackendAssistant,
} from '@/common/adapter/teamMapper';

const contextResetReady = {
  context_reset: { supported: true, availability: 'ready' },
} as const;

describe('teamMapper', () => {
  describe('normalizeTeamStatus', () => {
    it.each([
      ['pending', 'pending'],
      ['idle', 'idle'],
      ['working', 'active'],
      ['thinking', 'active'],
      ['tool_use', 'active'],
      ['completed', 'completed'],
      ['error', 'failed'],
      ['dormant', 'dormant'],
      ['unknown', 'idle'],
      [undefined, 'idle'],
    ] as const)('maps backend status %s to UI status %s', (raw, expected) => {
      expect(normalizeTeamStatus(raw)).toBe(expected);
    });

    it('passes dormant through without collapsing to idle', () => {
      expect(normalizeTeamStatus('dormant')).toBe('dormant');
      expect(normalizeTeamStatus('idle')).toBe('idle');
    });
  });

  it('uses normalized status when mapping backend agents', () => {
    const assistant = fromBackendAssistant({
      ...contextResetReady,
      slot_id: 'slot-1',
      conversation_id: 'conversation-1',
      role: 'teammate',
      backend: 'claude',
      name: 'Worker',
      status: 'thinking',
    });

    expect(assistant.status).toBe('active');
  });

  it('maps backend agent fields into assistant-first frontend runtime fields', () => {
    const assistant = fromBackendAssistant({
      ...contextResetReady,
      slot_id: 'slot-1',
      conversation_id: 'conversation-1',
      role: 'teammate',
      assistant_backend: 'codex',
      backend: 'claude',
      assistant_name: 'Writer',
      agent_type: 'claude',
      agent_name: 'Worker',
      status: 'idle',
    });

    expect(assistant.assistant_backend).toBe('codex');
    expect(assistant.assistant_name).toBe('Writer');
    expect(assistant).not.toHaveProperty('agent_type');
    expect(assistant).not.toHaveProperty('agent_name');
  });

  it('prefers assistant-first team response fields while keeping legacy aliases hydrated', () => {
    const team = fromBackendTeam({
      id: 'team-1',
      name: 'Alpha',
      workspace: '/tmp/ws',
      workspace_mode: 'shared',
      leader_assistant_id: 'slot-lead',
      assistants: [
        {
          ...contextResetReady,
          slot_id: 'slot-lead',
          conversation_id: 'conv-1',
          role: 'leader',
          assistant_backend: 'codex',
          assistant_name: 'Lead',
          status: 'idle',
        },
      ],
      created_at: 1,
      updated_at: 2,
    });

    expect(team.leader_assistant_id).toBe('slot-lead');
    expect(team.leader_agent_id).toBe('slot-lead');
    expect(team.assistants).toHaveLength(1);
    expect(team.agents).toHaveLength(1);
  });

  it('reads the workspace mode AionCore returns, and takes an unknown or missing one as shared', () => {
    const base = {
      id: 'team-1',
      name: 'Alpha',
      workspace: '/repo-alpha',
      assistants: [],
      created_at: 1,
      updated_at: 2,
    };
    expect(fromBackendTeam({ ...base, workspace_mode: 'isolated' }).workspace_mode).toBe('isolated');
    expect(fromBackendTeam({ ...base, workspace_mode: 'elsewhere' }).workspace_mode).toBe('shared');
    expect(fromBackendTeam(base).workspace_mode).toBe('shared');
  });

  it('prefers the concrete backend over generic agent_type when hydrating assistant runtime fields', () => {
    const assistant = fromBackendAssistant({
      ...contextResetReady,
      slot_id: 'slot-1',
      conversation_id: 'conversation-1',
      role: 'teammate',
      backend: 'claude',
      agent_type: 'acp',
      agent_name: 'Worker',
      status: 'idle',
    });

    expect(assistant.assistant_backend).toBe('claude');
    expect(assistant).not.toHaveProperty('conversation_type');
  });

  it('hydrates assistant identity from assistant_id', () => {
    expect(
      fromBackendAssistant({
        ...contextResetReady,
        slot_id: 'slot-1',
        conversation_id: 'conversation-1',
        role: 'teammate',
        backend: 'aionrs',
        name: 'Worker',
        assistant_id: 'assistant-1',
      }).assistant_id
    ).toBe('assistant-1');
  });

  it('ignores legacy custom_agent_id when assistant_id is absent from the backend payload', () => {
    expect(
      fromBackendAssistant({
        ...contextResetReady,
        slot_id: 'slot-2',
        conversation_id: 'conversation-2',
        role: 'teammate',
        backend: 'aionrs',
        name: 'Worker',
        custom_agent_id: 'assistant-legacy',
      }).assistant_id
    ).toBeUndefined();
  });

  it('preserves assistant identity when serializing agents back to the backend payload', () => {
    expect(
      toBackendAssistant({
        role: 'leader',
        assistant_backend: 'aionrs',
        assistant_name: 'Aion CLI',
        status: 'pending',
        assistant_id: 'assistant-1',
      })
    ).toMatchObject({
      name: 'Aion CLI',
      role: 'lead',
      assistant_id: 'assistant-1',
    });
  });

  it('rejects a backend payload that omits the required context-reset capability', () => {
    expect(() =>
      fromBackendAssistant({
        slot_id: 'slot-1',
        conversation_id: 'conversation-1',
        role: 'teammate',
        backend: 'claude',
        name: 'Worker',
      })
    ).toThrow('Invalid team context-reset capability');
  });

  it('omits backend for new assistant-led payloads so the backend can derive it from assistant identity', () => {
    expect(
      toBackendAssistant({
        role: 'teammate',
        assistant_backend: 'codex',
        assistant_name: 'Writer',
        status: 'pending',
        assistant_id: 'assistant-writer',
        model: 'gpt-5',
      })
    ).not.toHaveProperty('backend');
  });

  it('serializes and hydrates write_policy and team guardrails when present', () => {
    const writePolicy = {
      mode: 'scoped' as const,
      writable_paths: ['src/alarm/'],
      auxiliary_writable_paths: ['.woody/features/alarm.md'],
    };
    const serialized = toBackendAssistant({
      role: 'teammate',
      assistant_name: 'Alarm Expert',
      assistant_id: 'assistant-alarm',
      write_policy: writePolicy,
    });
    expect(serialized.write_policy).toEqual(writePolicy);

    const team = fromBackendTeam({
      id: 'team-gov',
      name: 'Governed',
      workspace: '/tmp/ws',
      workspace_mode: 'shared',
      leader_assistant_id: 'slot-1',
      guardrails: { enforce_write_scope: true, max_steps_per_turn: 40, max_rework_cycles: 2 },
      assistants: [
        {
          ...contextResetReady,
          slot_id: 'slot-1',
          conversation_id: 'conv-1',
          role: 'leader',
          assistant_backend: 'aionrs',
          assistant_name: 'Dispatcher',
          status: 'idle',
          write_policy: { mode: 'readonly', auxiliary_writable_paths: ['.woody/business.md'] },
        },
      ],
    });
    expect(team.guardrails).toEqual({ enforce_write_scope: true, max_steps_per_turn: 40, max_rework_cycles: 2 });
    expect(team.assistants[0]?.write_policy).toEqual({
      mode: 'readonly',
      auxiliary_writable_paths: ['.woody/business.md'],
    });
  });

  it('rejects new team payloads without assistant identity', () => {
    expect(() =>
      toBackendAssistant({
        role: 'teammate',
        assistant_backend: 'acp',
        assistant_name: 'Legacy Worker',
        status: 'pending',
        model: 'claude',
      })
    ).toThrow('assistant_id is required');
  });
});

describe('fromBackendTeam report_protocol mapping', () => {
  it('maps valid report_protocol values from backend team responses', () => {
    const handoffTeam = fromBackendTeam({ id: 't1', name: 'New', report_protocol: 'handoff', assistants: [] });
    const legacyTeam = fromBackendTeam({ id: 't2', name: 'Old', report_protocol: 'message', assistants: [] });

    expect(handoffTeam.report_protocol).toBe('handoff');
    expect(legacyTeam.report_protocol).toBe('message');
  });

  it('omits report_protocol when absent or unrecognized', () => {
    const omitted = fromBackendTeam({ id: 't3', name: 'Legacy', assistants: [] });
    const invalid = fromBackendTeam({ id: 't4', name: 'Unknown', report_protocol: 'webhook', assistants: [] });

    expect(omitted.report_protocol).toBeUndefined();
    expect('report_protocol' in omitted).toBe(false);
    expect(invalid.report_protocol).toBeUndefined();
    expect('report_protocol' in invalid).toBe(false);
  });
});
