/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { normalizeExpertPath, type ModuleExpert } from './moduleExperts';

/** Protected marker range inside a generated markdown artifact (e.g. feature cards). */
export type TeamProtectedRegion = {
  path: string;
  start: string;
  end: string;
};

/**
 * Per-member write scope enforced by AionCore `TeamWriteGuard` and surfaced in the
 * Woody governance UI.
 *
 * - `unrestricted`: no write-scope restriction (default for legacy/custom teams).
 * - `scoped`: may write any project file. Owned `writable_paths` (same syntax as
 *   `.woody/experts.json`) decide ownership; a change to another expert's file goes through and
 *   is recorded. `auxiliary_writable_paths` (knowledge folder, team files folder; relative or
 *   absolute) are always writable.
 * - `readonly`: may not write project files; only its `auxiliary_writable_paths`.
 */
export type TeamMemberWritePolicy =
  | { mode: 'unrestricted' }
  | {
      mode: 'scoped';
      writable_paths: string[];
      auxiliary_writable_paths?: string[];
      protected_markers?: TeamProtectedRegion[];
    }
  | {
      mode: 'readonly';
      auxiliary_writable_paths?: string[];
    };

/**
 * Team-level FinOps and execution circuit-breaker guardrails.
 *
 * There is deliberately no wall-clock limit: members often run on slow local models,
 * so a long turn is normal and is never cut off for its duration.
 */
export type TeamGuardrails = {
  /** Whether file-ownership write protection is active for this team. */
  enforce_write_scope?: boolean;
  /** Maximum tool-calling steps per single turn (`null` = unlimited). */
  max_steps_per_turn?: number | null;
  /** Maximum combined token budget for the team/batch (`null` = unlimited). */
  token_budget?: number | null;
  /**
   * Maximum rework cycles per requirement (`null` = unlimited). With requirement confirmation on,
   * the engine refuses further tasks for the requirement until the user confirms it again.
   */
  max_rework_cycles?: number | null;
  /** Maximum concurrently active worker slots in a batch (`null` = unlimited; default 3). */
  max_concurrent_workers?: number | null;
  /** Warn (never pause) when two members trade messages rapidly without task progress. */
  ping_pong_watchdog?: boolean;
  /**
   * Members get no task for a requirement (`R1`, …) until the user confirmed it through the
   * lead's question, and confirming takes at most two rounds.
   */
  require_requirement_confirmation?: boolean;
};

/** Built-in defaults for new teams; Settings → Team stores the user's own values on top of these. */
export const DEFAULT_EXPERT_GUARDRAILS: Required<TeamGuardrails> = {
  enforce_write_scope: true,
  max_steps_per_turn: null,
  token_budget: null,
  max_rework_cycles: 2,
  max_concurrent_workers: 3,
  ping_pong_watchdog: false,
  require_requirement_confirmation: true,
};

export const WOODY_GENERATED_START = '<!-- woody:generated:start -->';
export const WOODY_GENERATED_END = '<!-- woody:generated:end -->';

export type TeamPolicyViolationReason =
  | 'out_of_scope'
  | 'readonly_role'
  | 'protected_region'
  | 'shared_locked'
  /** Every open task of the member is a read-only evaluation. */
  | 'evaluation_only'
  /** The requirement gate is on and the member has no open task. */
  | 'task_required';

/**
 * Whether a one-time write grant lets the refused write through. It does not for generated
 * regions, nor for the task flow's refusals: those need an implementation task, not a grant.
 */
export function canGrantViolation(reason: TeamPolicyViolationReason): boolean {
  return reason !== 'protected_region' && reason !== 'evaluation_only' && reason !== 'task_required';
}

/** Event emitted when a member attempts a write blocked by `TeamWriteGuard`. */
export type ITeamPolicyViolationEvent = {
  id: string;
  team_id: string;
  slot_id: string;
  path: string;
  tool: string;
  reason: TeamPolicyViolationReason;
  actual_owner?: {
    expert_id?: string;
    slot_id?: string;
    name: string;
  };
  /** `true` when the write went through and the event only records it: an expert changed a file
   * another expert owns. Absent or `false` when the write was blocked. */
  allowed?: boolean;
  created_at: number;
};

export type TeamGuardrailMetric = 'turn_steps' | 'token_budget' | 'rework_cycles';

/** Event emitted when a guardrail hits its soft warning threshold or hard circuit breaker. */
export type ITeamGuardrailEvent = {
  id: string;
  team_id: string;
  slot_id?: string;
  metric: TeamGuardrailMetric;
  level: 'warning' | 'tripped';
  current: number;
  limit: number;
  paused: boolean;
  source: 'backend' | 'local';
  created_at: number;
};

export type ITeamGrantWriteParams = {
  team_id: string;
  slot_id: string;
  paths: string[];
  task_id?: string;
};

/** Validates that a normalized path stays inside the workspace without traversal. */
function isSafeRelativePath(normalized: string): boolean {
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return false;
  return !normalized.split('/').some((segment) => segment === '..');
}

/** Converts a single path segment with `*` wildcards into an anchored matcher. */
function matchSegmentPattern(segment: string, pattern: string): boolean {
  if (!pattern.includes('*')) return segment === pattern;
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*');
  return new RegExp(`^${escaped}$`).test(segment);
}

/**
 * Matches a workspace-relative file path against a Woody ownership pattern:
 * - exact file path (`src/alarm.c`)
 * - folder prefix ending with `/` (`src/alarm/`)
 * - single-segment `*` wildcard (`src/display_*.c`)
 *
 * Returns a positive specificity score (longer = higher precedence) or `0` when unmatched.
 */
export function matchExpertPathPattern(targetPath: string, rawPattern: string): number {
  const target = normalizeExpertPath(targetPath);
  const pattern = normalizeExpertPath(rawPattern);
  if (!isSafeRelativePath(target) || !isSafeRelativePath(pattern)) return 0;

  if (pattern.endsWith('/')) {
    return target.startsWith(pattern) ? pattern.length : 0;
  }

  if (!pattern.includes('*')) {
    return target === pattern ? pattern.length : 0;
  }

  const targetSegments = target.split('/');
  const patternSegments = pattern.split('/');
  if (targetSegments.length !== patternSegments.length) return 0;
  for (let i = 0; i < patternSegments.length; i++) {
    if (!matchSegmentPattern(targetSegments[i], patternSegments[i])) return 0;
  }
  return pattern.length;
}

/** Checks whether a path matches any entry in a list of relative or absolute paths/prefixes. */
function matchesAuxiliaryPath(targetPath: string, auxiliaryPaths: readonly string[] | undefined): boolean {
  if (!auxiliaryPaths?.length) return false;
  const target = normalizeExpertPath(targetPath);
  if (!target) return false;
  return auxiliaryPaths.some((raw) => {
    const entry = normalizeExpertPath(raw);
    if (!entry) return false;
    if (entry.endsWith('/')) return target.startsWith(entry);
    if (entry.includes('*')) return matchExpertPathPattern(target, entry) > 0;
    return target === entry;
  });
}

export type FileOwnerResolution = { kind: 'expert'; expert: ModuleExpert } | { kind: 'shared' } | { kind: 'unowned' };

/**
 * Resolves the canonical owner of `relativePath` across `.woody/experts.json` rules.
 * Longest matching entry wins; ties preserve expert declaration order.
 */
export function resolveFileOwner(
  relativePath: string,
  experts: readonly ModuleExpert[],
  shared: readonly string[] = []
): FileOwnerResolution {
  let bestScore = 0;
  let best: FileOwnerResolution = { kind: 'unowned' };

  for (const expert of experts) {
    for (const pattern of expert.paths) {
      const score = matchExpertPathPattern(relativePath, pattern);
      if (score > bestScore) {
        bestScore = score;
        best = { kind: 'expert', expert };
      }
    }
  }

  for (const pattern of shared) {
    const score = matchExpertPathPattern(relativePath, pattern);
    if (score > bestScore) {
      bestScore = score;
      best = { kind: 'shared' };
    }
  }

  return best;
}

export type WritePolicyDecision =
  /** `crossOwner`: the write goes through but changes this other expert's file, so it is recorded. */
  | { allowed: true; crossOwner?: ModuleExpert }
  | {
      allowed: false;
      reason: 'readonly_role' | 'out_of_scope' | 'invalid_path';
      actualOwner?: ModuleExpert;
    };

/**
 * Evaluates whether a team member with `policy` may write to `relativePath`.
 * Mirrors the canonical logic that AionCore `TeamWriteGuard` enforces on tool calls.
 */
export function evaluateWritePolicy(params: {
  policy: TeamMemberWritePolicy;
  relativePath: string;
  temporaryGrants?: readonly string[];
  experts?: readonly ModuleExpert[];
  shared?: readonly string[];
}): WritePolicyDecision {
  const { policy, relativePath, temporaryGrants, experts = [], shared = [] } = params;
  if (policy.mode === 'unrestricted') return { allowed: true };

  const normalized = normalizeExpertPath(relativePath);
  if (matchesAuxiliaryPath(normalized, policy.auxiliary_writable_paths)) {
    return { allowed: true };
  }

  if (!isSafeRelativePath(normalized)) {
    return { allowed: false, reason: 'invalid_path' };
  }

  if (policy.mode === 'readonly') {
    const owner = resolveFileOwner(normalized, experts, shared);
    return {
      allowed: false,
      reason: 'readonly_role',
      actualOwner: owner.kind === 'expert' ? owner.expert : undefined,
    };
  }

  const matchedGrant = (temporaryGrants ?? []).some((pattern) => matchExpertPathPattern(normalized, pattern) > 0);
  if (matchedGrant) return { allowed: true };

  // Experts may change any project file. A file another expert owns (the longest matching entry
  // decides) goes through but is recorded, so its owner hears of the change.
  const owner = resolveFileOwner(normalized, experts, shared);
  if (owner.kind !== 'expert') return { allowed: true };
  if (longestMatch(normalized, owner.expert.paths) <= longestMatch(normalized, policy.writable_paths)) {
    return { allowed: true };
  }
  return { allowed: true, crossOwner: owner.expert };
}

function longestMatch(path: string, patterns: readonly string[]): number {
  return patterns.reduce((best, pattern) => Math.max(best, matchExpertPathPattern(path, pattern)), 0);
}

function asFolderPrefix(dir: string | undefined): string | undefined {
  if (!dir?.trim()) return undefined;
  const normalized = normalizeExpertPath(dir);
  return normalized.endsWith('/') ? normalized : `${normalized}/`;
}

/**
 * Builds per-role `TeamMemberWritePolicy` entries for a Module Experts team. The guard stops the
 * verifier changing project files, so its checks stay independent of the code it checks. A
 * member changing an expert's file it does not own goes through and is recorded, because experts
 * fix small things on the way and the dispatcher adds small glue between modules.
 * - Every role may write the knowledge folder and the team files folder. Experts fix mentions in
 *   other experts' cards and business.md, and the dispatcher keeps business.md current. Both
 *   folders can sit outside a separate (worktree) workspace, so they may be absolute paths.
 * - Experts own their `experts.json` paths and may write the shared files listed there; who
 *   changes a shared file is the dispatcher's call. The dispatcher owns no files: it may write
 *   unowned and shared files, and an expert's file only with a record. The woody:generated block
 *   of every feature card stays protected.
 */
export function buildExpertTeamWritePolicies(params: {
  experts: readonly ModuleExpert[];
  /** Files in `experts.json` that no expert owns; every expert may write them. */
  shared?: readonly string[];
  knowledge: string;
  sessionDir?: string;
  enforce: boolean;
}): {
  dispatcher: TeamMemberWritePolicy;
  experts: Record<string, TeamMemberWritePolicy>;
  verifier: TeamMemberWritePolicy;
} {
  const { experts, shared = [], knowledge, sessionDir, enforce } = params;
  if (!enforce) {
    return {
      dispatcher: { mode: 'unrestricted' },
      experts: Object.fromEntries(experts.map((expert) => [expert.id, { mode: 'unrestricted' } as const])),
      verifier: { mode: 'unrestricted' },
    };
  }

  const knowledgeDir = asFolderPrefix(knowledge) ?? '.woody/';
  const sessionPrefix = asFolderPrefix(sessionDir);
  const open = () => (sessionPrefix && sessionPrefix !== knowledgeDir ? [knowledgeDir, sessionPrefix] : [knowledgeDir]);
  const cards = `${knowledgeDir}features/*.md`;
  const scoped = (writable: readonly string[]): TeamMemberWritePolicy => ({
    mode: 'scoped',
    writable_paths: [...writable],
    auxiliary_writable_paths: [...open(), ...shared.map(normalizeExpertPath)],
    protected_markers: [{ path: cards, start: WOODY_GENERATED_START, end: WOODY_GENERATED_END }],
  });

  return {
    dispatcher: scoped([]),
    experts: Object.fromEntries(
      experts.map((expert): [string, TeamMemberWritePolicy] => [expert.id, scoped(expert.paths)])
    ),
    verifier: { mode: 'readonly', auxiliary_writable_paths: open() },
  };
}

function positiveOrNull(val: number | null | undefined): number | null | undefined {
  if (val === null) return null;
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return undefined;
  return Math.round(val);
}

/** Clamps and normalizes user-edited guardrail values into a clean wire payload. */
export function normalizeTeamGuardrails(input: TeamGuardrails | undefined): TeamGuardrails {
  if (!input) return {};
  return {
    ...(typeof input.enforce_write_scope === 'boolean' ? { enforce_write_scope: input.enforce_write_scope } : {}),
    ...(positiveOrNull(input.max_steps_per_turn) !== undefined
      ? { max_steps_per_turn: positiveOrNull(input.max_steps_per_turn) }
      : {}),
    ...(positiveOrNull(input.token_budget) !== undefined ? { token_budget: positiveOrNull(input.token_budget) } : {}),
    ...(positiveOrNull(input.max_rework_cycles) !== undefined
      ? { max_rework_cycles: positiveOrNull(input.max_rework_cycles) }
      : {}),
    ...(positiveOrNull(input.max_concurrent_workers) !== undefined
      ? { max_concurrent_workers: positiveOrNull(input.max_concurrent_workers) }
      : {}),
    ...(typeof input.ping_pong_watchdog === 'boolean' ? { ping_pong_watchdog: input.ping_pong_watchdog } : {}),
    ...(typeof input.require_requirement_confirmation === 'boolean'
      ? { require_requirement_confirmation: input.require_requirement_confirmation }
      : {}),
  };
}

/** The defaults a new team starts with: the user's saved values over the built-in ones. */
export function resolveTeamDefaults(saved: TeamGuardrails | undefined): Required<TeamGuardrails> {
  return { ...DEFAULT_EXPERT_GUARDRAILS, ...normalizeTeamGuardrails(saved) };
}

/** Built-in leads whose rules confirm requirements through team_ask_user's confirm_requirements. */
export const CONFIRMING_LEAD_ASSISTANT_IDS: readonly string[] = ['woody-meter-lead'];

/**
 * Guardrails for a hand-picked team. Only a team led by a built-in lead that confirms requirements
 * gets any: the confirmation gate and its rework limit from the team defaults, nothing else.
 */
export function handPickedTeamGuardrails(
  leadAssistantId: string | undefined,
  defaults: TeamGuardrails
): TeamGuardrails | undefined {
  if (!leadAssistantId || !CONFIRMING_LEAD_ASSISTANT_IDS.includes(leadAssistantId)) return undefined;
  if (defaults.require_requirement_confirmation !== true) return undefined;
  const rework = defaults.max_rework_cycles;
  return {
    require_requirement_confirmation: true,
    ...(typeof rework === 'number' && rework > 0 ? { max_rework_cycles: Math.round(rework) } : {}),
  };
}
