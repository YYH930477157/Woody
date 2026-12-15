/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  BackendTeammateStatus,
  ReportProtocol,
  TeamAssistant,
  TeamContextResetAvailability,
  TeamContextResetCapability,
  TeamGuardrails,
  TeamMemberWritePolicy,
  TeammateRole,
  TeammateStatus,
  TTeam,
  WorkspaceMode,
} from '../types/team/teamTypes';
import type { SessionFilesRef } from './ipcBridge';

// ── Parameter types for team API calls ─────────────────────────────────

/**
 * Fields the backend actually consumes when creating a team member. The
 * runtime backend / conversation type are derived server-side from the
 * assistant, so callers only supply assistant identity, role, and model.
 */
export type TeamAssistantInput = Pick<
  TeamAssistant,
  'role' | 'assistant_name' | 'assistant_id' | 'model' | 'write_policy'
>;

/**
 * What every member of a team gets on top of its own assistant (AionCore `TeamMemberExtras`):
 * extra skills, MCP server rows and one folder the whole team keeps the files it creates in.
 * Members added later get the same.
 */
export type TeamMemberExtras = {
  skills?: string[];
  mcp_server_ids?: string[];
  session_files?: SessionFilesRef;
};

export type ICreateTeamParams = {
  user_id: string;
  name: string;
  workspace: string;
  workspace_mode: WorkspaceMode;
  agents: TeamAssistantInput[];
  member_extras?: TeamMemberExtras;
  guardrails?: TeamGuardrails;
};

export type IAddTeamAssistantParams = {
  team_id: string;
  assistant: TeamAssistantInput;
};

// ── Backend → Frontend ─────────────────────────────────────────────────

const VALID_ROLES = new Set<TeammateRole>(['leader', 'teammate']);
const VALID_WORKSPACE_MODES = new Set<WorkspaceMode>(['shared', 'isolated']);
const VALID_REPORT_PROTOCOLS = new Set<ReportProtocol>(['message', 'handoff']);
const VALID_CONTEXT_RESET_AVAILABILITY = new Set<TeamContextResetAvailability>([
  'ready',
  'initializing',
  'busy',
  'dormant',
  'failed',
  'removing',
  'session_stopped',
  'unsupported',
  'leader_not_targetable',
]);

function toRole(raw: string | undefined): TeammateRole {
  if (raw === 'lead') return 'leader';
  return VALID_ROLES.has(raw as TeammateRole) ? (raw as TeammateRole) : 'teammate';
}

export function normalizeTeamStatus(raw: BackendTeammateStatus | undefined): TeammateStatus {
  const statusMap: Record<string, TeammateStatus> = {
    pending: 'pending',
    idle: 'idle',
    working: 'active',
    thinking: 'active',
    tool_use: 'active',
    completed: 'completed',
    error: 'failed',
    // Dormant (leader-only warmup): pass through so the badge can render an
    // asleep state distinct from idle, instead of collapsing to idle.
    dormant: 'dormant',
  };
  return statusMap[raw ?? ''] ?? 'idle';
}

function toWorkspaceMode(raw: string | undefined): WorkspaceMode {
  return VALID_WORKSPACE_MODES.has(raw as WorkspaceMode) ? (raw as WorkspaceMode) : 'shared';
}

function toReportProtocol(raw: unknown): ReportProtocol | undefined {
  return typeof raw === 'string' && VALID_REPORT_PROTOCOLS.has(raw as ReportProtocol)
    ? (raw as ReportProtocol)
    : undefined;
}

function toContextResetCapability(raw: unknown): TeamContextResetCapability {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Invalid team context-reset capability');
  }
  const capability = raw as Record<string, unknown>;
  if (
    typeof capability.supported !== 'boolean' ||
    !VALID_CONTEXT_RESET_AVAILABILITY.has(capability.availability as TeamContextResetAvailability)
  ) {
    throw new Error('Invalid team context-reset capability');
  }
  return {
    supported: capability.supported,
    availability: capability.availability as TeamContextResetAvailability,
  };
}

function toWritePolicy(raw: unknown): TeamMemberWritePolicy | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (r.mode === 'unrestricted') return { mode: 'unrestricted' };
  const auxiliary = Array.isArray(r.auxiliary_writable_paths)
    ? r.auxiliary_writable_paths.filter((p): p is string => typeof p === 'string')
    : undefined;
  if (r.mode === 'readonly') {
    return { mode: 'readonly', ...(auxiliary?.length ? { auxiliary_writable_paths: auxiliary } : {}) };
  }
  if (r.mode === 'scoped' && Array.isArray(r.writable_paths)) {
    const writable_paths = r.writable_paths.filter((p): p is string => typeof p === 'string');
    const protected_markers = Array.isArray(r.protected_markers)
      ? r.protected_markers.filter(
          (item): item is { path: string; start: string; end: string } =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as Record<string, unknown>).path === 'string' &&
            typeof (item as Record<string, unknown>).start === 'string' &&
            typeof (item as Record<string, unknown>).end === 'string'
        )
      : undefined;
    return {
      mode: 'scoped',
      writable_paths,
      ...(auxiliary?.length ? { auxiliary_writable_paths: auxiliary } : {}),
      ...(protected_markers?.length ? { protected_markers } : {}),
    };
  }
  return undefined;
}

function asNumberOrNull(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === 'number' ? value : undefined;
}

function toGuardrails(raw: unknown): TeamGuardrails | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: TeamGuardrails = {};
  if (typeof r.enforce_write_scope === 'boolean') out.enforce_write_scope = r.enforce_write_scope;
  const maxSteps = asNumberOrNull(r.max_steps_per_turn);
  if (maxSteps !== undefined) out.max_steps_per_turn = maxSteps;
  const tokenBudget = asNumberOrNull(r.token_budget);
  if (tokenBudget !== undefined) out.token_budget = tokenBudget;
  const maxRework = asNumberOrNull(r.max_rework_cycles);
  if (maxRework !== undefined) out.max_rework_cycles = maxRework;
  const maxConcurrent = asNumberOrNull(r.max_concurrent_workers);
  if (maxConcurrent !== undefined) out.max_concurrent_workers = maxConcurrent;
  if (typeof r.ping_pong_watchdog === 'boolean') out.ping_pong_watchdog = r.ping_pong_watchdog;
  if (typeof r.require_requirement_confirmation === 'boolean') {
    out.require_requirement_confirmation = r.require_requirement_confirmation;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function fromBackendAssistant(raw: unknown): TeamAssistant {
  const r = (raw ?? {}) as Record<string, unknown>;
  const agentType = (r.agent_type as string | undefined) ?? (r.backend as string | undefined) ?? '';
  const backend = (r.assistant_backend as string | undefined) ?? (r.backend as string | undefined) ?? agentType;
  const writePolicy = toWritePolicy(r.write_policy);
  return {
    slot_id: (r.slot_id as string | undefined) ?? '',
    conversation_id: (r.conversation_id as string | undefined) ?? '',
    role: toRole(r.role as string | undefined),
    assistant_backend: backend,
    icon: r.icon as string | undefined,
    assistant_name:
      (r.assistant_name as string | undefined) ??
      (r.agent_name as string | undefined) ??
      (r.name as string | undefined) ??
      '',
    status: normalizeTeamStatus(r.status as BackendTeammateStatus | undefined),
    cli_path: r.cli_path as string | undefined,
    assistant_id: r.assistant_id as string | undefined,
    model: r.model as string | undefined,
    pending_confirmations: (r.pending_confirmations ?? r.pendingConfirmations ?? 0) as number,
    context_reset: toContextResetCapability(r.context_reset),
    ...(writePolicy ? { write_policy: writePolicy } : {}),
  };
}

export function fromBackendTeam(raw: unknown): TTeam {
  const r = (raw ?? {}) as Record<string, unknown>;
  const rawAssistants = Array.isArray(r.assistants)
    ? (r.assistants as unknown[])
    : Array.isArray(r.agents)
      ? (r.agents as unknown[])
      : [];
  const assistants = rawAssistants.map(fromBackendAssistant);
  const leaderAssistantId =
    (r.leader_assistant_id as string | undefined) ?? (r.leader_agent_id as string | undefined) ?? '';
  const guardrails = toGuardrails(r.guardrails);
  const reportProtocol = toReportProtocol(r.report_protocol);
  return {
    id: (r.id as string | undefined) ?? '',
    user_id: (r.user_id as string | undefined) ?? '',
    name: (r.name as string | undefined) ?? '',
    workspace: (r.workspace as string | undefined) ?? '',
    workspace_mode: toWorkspaceMode(r.workspace_mode as string | undefined),
    leader_assistant_id: leaderAssistantId,
    assistants,
    leader_agent_id: leaderAssistantId,
    agents: assistants,
    session_mode: r.session_mode as string | undefined,
    ...(guardrails ? { guardrails } : {}),
    ...(reportProtocol ? { report_protocol: reportProtocol } : {}),
    created_at: (r.created_at as number | undefined) ?? 0,
    updated_at: (r.updated_at as number | undefined) ?? 0,
  };
}

export function fromBackendTeamList(raw: unknown): TTeam[] {
  return Array.isArray(raw) ? (raw as unknown[]).map(fromBackendTeam) : [];
}

export function fromBackendTeamOptional(raw: unknown): TTeam | null {
  return raw == null ? null : fromBackendTeam(raw);
}

// ── Frontend → Backend ─────────────────────────────────────────────────

export function toBackendAssistant(a: TeamAssistantInput): Record<string, unknown> {
  if (!a.assistant_id) {
    throw new Error('assistant_id is required');
  }

  return {
    name: a.assistant_name,
    role: a.role === 'leader' ? 'lead' : a.role,
    model: a.model || 'default',
    assistant_id: a.assistant_id,
    ...(a.write_policy ? { write_policy: a.write_policy } : {}),
  };
}
