/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ModuleCardState } from '@/common/types/codebaseMemory/types';
import type { ITeamConfirmationRound } from '@/common/types/team/orchestration';
import type {
  ITeamBatchState,
  ITeamMailboxMessage,
  ITeamPolicyViolationEvent,
  ITeamStructuredHandoff,
  ITeamTaskItem,
  ITeamUserQuestion,
  TeamAssistant,
} from '@/common/types/team/teamTypes';
import { isSystemMessageType, type ActivitySortDirection } from '../activityTypes';

export type DeliveryStage = 'planning' | 'implementing' | 'verifying' | 'blocked' | 'done';

export const DELIVERY_STAGES: readonly DeliveryStage[] = ['planning', 'implementing', 'verifying', 'blocked', 'done'];

export type DeliveryHandoffStatus = 'passed' | 'blocked' | 'changes_requested';

export type DeliveryVerificationSummary = {
  checkedCount: number;
  uncheckedCount: number;
  status?: DeliveryHandoffStatus;
  verifierSlotId?: string;
  latestMessageId?: string;
  latestPreview?: string;
  latestAt?: number;
  /** The verifier's concerns with a pass: what the user should know before accepting. */
  concerns: string[];
};

export type DeliveryOwnerProgress = {
  slotId: string;
  name: string;
  color: string;
  isVerifier: boolean;
  taskCount: number;
  completedCount: number;
  inProgressCount: number;
  pendingCount: number;
  cardState?: ModuleCardState;
};

export type DeliveryItem = {
  /** Stable requirement key: e.g. 'R1', 'task:<id>', or 'question:<id>'. */
  key: string;
  /** Short badge label such as 'R1' when derived from a batch requirement tag. */
  badge?: string;
  /** Human-readable title derived from task subjects, batch metadata, or question prompts. */
  title: string;
  stage: DeliveryStage;
  tasks: ITeamTaskItem[];
  messages: ITeamMailboxMessage[];
  questions: ITeamUserQuestion[];
  owners: DeliveryOwnerProgress[];
  /** Number of detected correction cycles (extra rounds or changes_requested reports). */
  reworkCycles: number;
  /** When the user confirmed the requirement; unset when not confirmed (or not tracked). */
  confirmedAt?: number;
  /** What the lead asked and the user answered when confirming, oldest round first. */
  confirmationRounds: ITeamConfirmationRound[];
  /** When the user accepted the finished change. */
  acceptedAt?: number;
  /** The user accepted although the check did not pass. */
  acceptedWaived?: boolean;
  /** When the user last sent the finished change back. */
  reopenedAt?: number;
  verification: DeliveryVerificationSummary;
  /** Unique files reported across Phase 3 structured handoffs. */
  filesChanged: string[];
  /** Active/declared exclusive resource locks (e.g. `hardware:serial`). */
  resourceLocks: string[];
  /** Active write-scope violations involving this requirement's owners. */
  violations: ITeamPolicyViolationEvent[];
  createdAt: number;
  updatedAt: number;
};

export type BuildDeliveryItemsInput = {
  tasks: ReadonlyArray<ITeamTaskItem>;
  messages: ReadonlyArray<ITeamMailboxMessage>;
  questions: ReadonlyArray<ITeamUserQuestion>;
  assistants: ReadonlyArray<TeamAssistant>;
  colorOf: (slotId: string | undefined) => string;
  /** Map of normalized member name or expert id -> module card state. */
  cardStateByName?: ReadonlyMap<string, ModuleCardState>;
  /** Optional Phase 3 engine-managed Convoy batches. */
  batches?: ReadonlyArray<ITeamBatchState>;
  /** Optional active write-scope violations for surfacing on affected requirement cards. */
  violations?: ReadonlyArray<ITeamPolicyViolationEvent>;
  selectedMembers?: ReadonlyArray<string>;
  sortDirection: ActivitySortDirection;
};

const BRACKET_REQ_PATTERN = /(?:\[|【)\s*(R\d+)\s*(?:\]|】)/gi;
const LEADING_REQ_PATTERN = /^\s*(R\d+)\s*[:：\-—]\s*/i;
const INLINE_REQ_PATTERN = /\b(R\d+)\b/gi;
const VERIFIER_NAME_PATTERN =
  /\b(verifier|review|reviewer|testing|tester|qa)\b|验证员|校验员|复核员|检查员|审查员|测试验证|代码审查/i;
/** The built-in verifier, which stays a verifier whatever name the lead gives the member. */
const BUILTIN_VERIFIER_ID = 'woody-verifier';
const VERIFIER_SUBJECT_PATTERN = /\b(verify|verification|check verdicts|review)\b|验证|复核|审查/i;
const STATUS_PATTERN =
  /(?:\bstatus\b|状态)\s*[:：=]\s*[*`"'“”[]*\s*(passed|blocked|changes_requested|通过|阻塞|需返工|需要修改)/i;
const UNCHECKED_PATTERN = /\b(?:not checked|unverified)\b|未复核|未核实/gi;
/** The task id in the first line of an engine-rendered handoff: "[Handoff] <subject> (task_id: <id>)". */
const HANDOFF_TASK_ID_PATTERN = /\(task_id: ([^)\s]+)\)\s*$/;
const CHECKED_PATTERN = /(?<!\bnot\s)\bchecked\b|(?<!未)复核(?=\s*[:：(（`]|[^\n]{0,16}\.\w+:\d+)/gi;

/** Normalizes a name for fuzzy lookup across expert cards and assistant slots. */
export function normalizeLookupKey(value: string): string {
  return value.trim().toLowerCase();
}

/** Identifies non-leader verification / review / testing specialists. */
export function isVerifierAssistant(
  assistant: Pick<TeamAssistant, 'role' | 'assistant_name' | 'assistant_id'>
): boolean {
  if (assistant.role === 'leader') return false;
  return assistant.assistant_id === BUILTIN_VERIFIER_ID || VERIFIER_NAME_PATTERN.test(assistant.assistant_name);
}

/**
 * Extracts uppercase batch requirement keys (`R1`, `R2`, ...) from a task.
 * Prefers a future backend `requirement_key` when present; otherwise parses
 * `[R1]` / `[R2][R4]` / `R1:` tags from the subject.
 */
export function extractTaskRequirementKeys(task: ITeamTaskItem): string[] {
  const structured = task.requirement_key?.trim();
  if (structured) return [structured.toUpperCase()];

  const subject = task.subject ?? '';
  const keys = new Set<string>();
  for (const match of subject.matchAll(BRACKET_REQ_PATTERN)) {
    keys.add(match[1].toUpperCase());
  }
  if (keys.size > 0) return [...keys];

  const leading = LEADING_REQ_PATTERN.exec(subject);
  if (leading) return [leading[1].toUpperCase()];
  return [];
}

/** Removes leading `[R1][R2]` / `R1:` prefixes so the card title stays concise. */
export function stripRequirementPrefix(subject: string): string {
  const cleaned = subject
    .replace(/^(?:\s*(?:\[|【)\s*R\d+\s*(?:\]|】)\s*)+/i, '')
    .replace(LEADING_REQ_PATTERN, '')
    .trim();
  return cleaned || subject.trim();
}

/** Extracts `R1`..`Rn` references mentioned in free-form message or question text. */
function extractMentionedRequirementKeys(text: string): string[] {
  const keys = new Set<string>();
  for (const match of text.matchAll(INLINE_REQ_PATTERN)) {
    keys.add(match[1].toUpperCase());
  }
  return [...keys];
}

export type ParsedHandoffSignal = {
  status?: DeliveryHandoffStatus;
  checkedCount: number;
  uncheckedCount: number;
};

const CONCERNS_HEADING = /^\s*(?:[-*]\s*)?(?:\*\*)?(?:concerns|顾虑)(?:\*\*)?\s*[:：]\s*(.*)$/i;
const NO_CONCERNS = /^(?:none|无|没有|n\/a)[。.]?$/i;
const NEXT_FIELD = /^\s*(?:\*\*)?[A-Za-z_一-龥 ]{2,24}(?:\*\*)?\s*[:：]\s*$/;

/**
 * Reads the "concerns:" section of a verifier's verdict: the rest of that line and the
 * following list lines, until a blank line or the next heading. Empty for "concerns: none" or
 * when there is no such section.
 */
export function parseConcerns(content: string): string[] {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => CONCERNS_HEADING.test(line));
  if (start < 0) return [];
  const concerns: string[] = [];
  const inline = CONCERNS_HEADING.exec(lines[start])?.[1]?.trim() ?? '';
  if (inline && !NO_CONCERNS.test(inline)) concerns.push(inline);
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim();
    if (!line || NEXT_FIELD.test(line) || /^#{1,6}\s/.test(line)) break;
    const item = line.replace(/^(?:[-*•]|\d+[.)、])\s*/, '').trim();
    if (item && !NO_CONCERNS.test(item)) concerns.push(item);
  }
  return concerns;
}

/** Parses structured handoff status and verification check counts from a mailbox message. */
export function parseHandoffSignal(content: string): ParsedHandoffSignal {
  const match = STATUS_PATTERN.exec(content);
  let status: DeliveryHandoffStatus | undefined;
  if (match) {
    const token = match[1].toLowerCase();
    if (token === 'passed' || token === '通过') status = 'passed';
    else if (token === 'blocked' || token === '阻塞') status = 'blocked';
    else status = 'changes_requested';
  }
  const uncheckedCount = [...content.matchAll(UNCHECKED_PATTERN)].length;
  const checkedCount = [...content.matchAll(CHECKED_PATTERN)].length;
  return { status, checkedCount, uncheckedCount };
}

function previewText(content: string, maxLen = 140): string {
  const compact = content.replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLen) return compact;
  return `${compact.slice(0, maxLen - 1)}…`;
}

function resolveCardState(
  assistant: TeamAssistant | undefined,
  cardStateByName?: ReadonlyMap<string, ModuleCardState>
): ModuleCardState | undefined {
  if (!assistant || !cardStateByName || cardStateByName.size === 0) return undefined;
  const full = normalizeLookupKey(assistant.assistant_name);
  const direct = cardStateByName.get(full);
  if (direct) return direct;
  // Role copies are often formatted as "<Team Name> · <Role Name>".
  const separatorIdx = full.lastIndexOf('·');
  if (separatorIdx !== -1) {
    const suffix = full.slice(separatorIdx + 1).trim();
    const bySuffix = cardStateByName.get(suffix);
    if (bySuffix) return bySuffix;
  }
  return undefined;
}

/** Whether a message is the engine's rendering of a structured handoff already in `taskIds`. */
function rendersStructuredHandoff(content: string, taskIds: ReadonlySet<string>): boolean {
  if (!content.startsWith('[Handoff]')) return false;
  const taskId = HANDOFF_TASK_ID_PATTERN.exec(content.split('\n', 1)[0])?.[1];
  return taskId !== undefined && taskIds.has(taskId);
}

export function isVerificationTask(task: ITeamTaskItem, verifierSlots: ReadonlySet<string>): boolean {
  if (task.kind === 'verify') return true;
  if (task.owner && verifierSlots.has(task.owner)) return true;
  return VERIFIER_SUBJECT_PATTERN.test(task.subject ?? '');
}

type GroupAccumulator = {
  key: string;
  badge?: string;
  explicitTitle?: string;
  explicitStage?: DeliveryStage;
  explicitReworkCycles?: number;
  explicitOwners?: string[];
  confirmedAt?: number;
  confirmationRounds: ITeamConfirmationRound[];
  acceptedAt?: number;
  acceptedWaived?: boolean;
  reopenedAt?: number;
  handoffs: ITeamStructuredHandoff[];
  resourceLocks: Set<string>;
  tasks: ITeamTaskItem[];
  messages: ITeamMailboxMessage[];
  questions: ITeamUserQuestion[];
};

function resolveStage(params: {
  tasks: ITeamTaskItem[];
  handoffs: ITeamStructuredHandoff[];
  messages: ITeamMailboxMessage[];
  questions: ITeamUserQuestion[];
  explicitStage?: DeliveryStage;
  explicitReworkCycles?: number;
  leaderSlots: ReadonlySet<string>;
  verifierSlots: ReadonlySet<string>;
  hasVerifierInTeam: boolean;
}): { stage: DeliveryStage; verification: DeliveryVerificationSummary; reworkCycles: number } {
  const {
    tasks,
    handoffs,
    messages,
    questions,
    explicitStage,
    explicitReworkCycles,
    leaderSlots,
    verifierSlots,
    hasVerifierInTeam,
  } = params;

  const sortedMessages = [...messages].toSorted((a, b) => a.created_at - b.created_at);
  let latestBadSignalAt = -1;
  let latestBadStatus: DeliveryHandoffStatus | undefined;
  let changesRequestedCount = 0;
  // The engine also renders each structured handoff as a "[Handoff] … (task_id: …)" message. The
  // handoff itself is counted below, so its message must not count a second correction round.
  const structuredTaskIds = new Set(handoffs.map((handoff) => handoff.task_id));
  // The verifier's latest verdict sent only as a message about this one requirement: the engine
  // cannot read it, so it may still report the requirement as done.
  let latestPlainVerdict: { status: DeliveryHandoffStatus; at: number } | undefined;

  let checkedCount = 0;
  let uncheckedCount = 0;
  let latestVerifierMsg: ITeamMailboxMessage | undefined;
  let latestVerifierStatus: DeliveryHandoffStatus | undefined;
  let latestVerifierSlotId: string | undefined;
  let latestConcerns: string[] = [];

  for (const msg of sortedMessages) {
    const signal = parseHandoffSignal(msg.content);
    const fromVerifier = verifierSlots.has(msg.from_agent_id);
    const rendersStructured = rendersStructuredHandoff(msg.content, structuredTaskIds);
    if (fromVerifier || signal.checkedCount > 0 || signal.uncheckedCount > 0) {
      checkedCount += signal.checkedCount;
      uncheckedCount += signal.uncheckedCount;
      if (fromVerifier) {
        latestVerifierMsg = msg;
        latestVerifierSlotId = msg.from_agent_id;
        if (signal.status) {
          latestVerifierStatus = signal.status;
          latestConcerns = parseConcerns(msg.content);
        }
      }
    }
    if (rendersStructured) continue;
    if (
      fromVerifier &&
      signal.status &&
      extractMentionedRequirementKeys(`${msg.summary ?? ''} ${msg.content}`).length <= 1
    ) {
      latestPlainVerdict = { status: signal.status, at: msg.created_at };
    }
    if (signal.status === 'blocked' || signal.status === 'changes_requested') {
      latestBadSignalAt = msg.created_at;
      latestBadStatus = signal.status;
      if (signal.status === 'changes_requested') changesRequestedCount += 1;
    } else if (signal.status === 'passed' && fromVerifier && msg.created_at >= latestBadSignalAt) {
      latestBadStatus = undefined;
    }
  }

  // Incorporate authoritative Phase 3 structured handoffs (task.handoff or batch.requirements.handoffs).
  const taskById = new Map(tasks.map((tk) => [tk.id, tk] as const));
  const sortedHandoffs = [...handoffs].toSorted((a, b) => (a.submitted_at ?? 0) - (b.submitted_at ?? 0));
  let latestStructuredSummary: string | undefined;
  let latestStructuredVerdictAt = -1;
  for (const handoff of sortedHandoffs) {
    const ownerTask = taskById.get(handoff.task_id);
    const fromVerifier = Boolean(
      ownerTask && (ownerTask.kind === 'verify' || (ownerTask.owner && verifierSlots.has(ownerTask.owner)))
    );
    const submittedAt = handoff.submitted_at ?? ownerTask?.updated_at ?? 0;
    if (fromVerifier) {
      latestStructuredVerdictAt = Math.max(latestStructuredVerdictAt, submittedAt);
      latestVerifierSlotId = ownerTask?.owner ?? latestVerifierSlotId;
      latestVerifierStatus = handoff.status;
      latestStructuredSummary = handoff.summary;
      latestConcerns = handoff.concerns ?? [];
    }
    if (handoff.evidence?.length && fromVerifier) {
      let structuredChecked = 0;
      let structuredUnchecked = 0;
      for (const entry of handoff.evidence) {
        if (UNCHECKED_PATTERN.test(entry)) structuredUnchecked += 1;
        else structuredChecked += 1;
        UNCHECKED_PATTERN.lastIndex = 0;
      }
      checkedCount = Math.max(checkedCount, structuredChecked);
      uncheckedCount = Math.max(uncheckedCount, structuredUnchecked);
    }
    if (handoff.status === 'blocked' || handoff.status === 'changes_requested') {
      if (submittedAt >= latestBadSignalAt) {
        latestBadSignalAt = submittedAt;
        latestBadStatus = handoff.status;
      }
      if (handoff.status === 'changes_requested') changesRequestedCount += 1;
    } else if (handoff.status === 'passed' && fromVerifier && submittedAt >= latestBadSignalAt) {
      latestBadStatus = undefined;
    }
  }

  const verifierTasks = tasks.filter((tk) => isVerificationTask(tk, verifierSlots));
  const implTasks = tasks.filter((tk) => !isVerificationTask(tk, verifierSlots));
  if (!latestVerifierSlotId) {
    latestVerifierSlotId = verifierTasks.find((tk) => tk.owner)?.owner;
  }

  const extraRoundsByOwner = new Map<string, number>();
  for (const tk of implTasks) {
    // An evaluation before the change is part of the plan, not a correction round.
    if (!tk.owner || tk.kind === 'evaluate') continue;
    extraRoundsByOwner.set(tk.owner, (extraRoundsByOwner.get(tk.owner) ?? 0) + 1);
  }
  const maxOwnerExtra = Math.max(0, ...[...extraRoundsByOwner.values()].map((count) => Math.max(0, count - 1)));
  const extraVerifierRounds = Math.max(0, verifierTasks.length - 1);
  const reworkCycles = Math.max(explicitReworkCycles ?? 0, changesRequestedCount, extraVerifierRounds, maxOwnerExtra);

  const verification: DeliveryVerificationSummary = {
    checkedCount,
    uncheckedCount,
    status: latestVerifierStatus,
    verifierSlotId: latestVerifierSlotId,
    latestMessageId: latestVerifierMsg?.id,
    latestPreview:
      latestStructuredSummary ??
      (latestVerifierMsg ? previewText(latestVerifierMsg.summary || latestVerifierMsg.content) : undefined),
    latestAt: latestVerifierMsg?.created_at,
    concerns: latestConcerns,
  };

  // Explicit Phase 3 backend stage wins when populated on the batch requirement or task.
  const taskExplicitStage = tasks.map((tk) => tk.delivery_stage).find((s): s is DeliveryStage => Boolean(s));
  const resolvedExplicitStage = explicitStage ?? taskExplicitStage;
  // The engine says done, but the verifier's latest word on this requirement, sent only as a
  // message, asks for changes: show it as not passed, so the user sends it back or waives the
  // check instead of accepting it as checked.
  const contradictedByMessage =
    resolvedExplicitStage === 'done' &&
    latestPlainVerdict !== undefined &&
    latestPlainVerdict.status !== 'passed' &&
    latestPlainVerdict.at > latestStructuredVerdictAt;
  if (contradictedByMessage) return { stage: 'blocked', verification, reworkCycles };
  if (resolvedExplicitStage) return { stage: resolvedExplicitStage, verification, reworkCycles };

  if (tasks.length === 0) {
    return { stage: 'planning', verification, reworkCycles };
  }

  const hasNewerActiveTask =
    latestBadSignalAt >= 0 &&
    tasks.some((tk) => (tk.status === 'pending' || tk.status === 'in_progress') && tk.created_at > latestBadSignalAt);

  if (questions.length > 0) {
    const allLeaderOrPending = tasks.every((tk) => tk.status === 'pending' && (!tk.owner || leaderSlots.has(tk.owner)));
    return { stage: allLeaderOrPending ? 'planning' : 'blocked', verification, reworkCycles };
  }

  if (latestBadStatus && !hasNewerActiveTask) {
    return { stage: 'blocked', verification, reworkCycles };
  }

  const hasActiveVerifierTask = verifierTasks.some((tk) => tk.status === 'pending' || tk.status === 'in_progress');
  const hasCompletedVerifierTask = verifierTasks.some((tk) => tk.status === 'completed');
  const hasActiveImplTask = implTasks.some((tk) => tk.status === 'pending' || tk.status === 'in_progress');
  const onlyLeaderPlanningTasks =
    implTasks.length > 0 &&
    verifierTasks.length === 0 &&
    implTasks.every((tk) => tk.status !== 'completed' && (!tk.owner || leaderSlots.has(tk.owner)));

  if (onlyLeaderPlanningTasks) {
    return { stage: 'planning', verification, reworkCycles };
  }

  if (hasActiveImplTask) {
    return { stage: 'implementing', verification, reworkCycles };
  }

  if (hasActiveVerifierTask) {
    return { stage: 'verifying', verification, reworkCycles };
  }

  const allCompleted = tasks.every((tk) => tk.status === 'completed');
  if (allCompleted) {
    // When a verifier exists on the team and implementation just finished without a verifier pass yet.
    if (hasVerifierInTeam && implTasks.length > 0 && !hasCompletedVerifierTask && latestVerifierStatus !== 'passed') {
      return { stage: 'verifying', verification, reworkCycles };
    }
    return { stage: 'done', verification, reworkCycles };
  }

  return { stage: 'implementing', verification, reworkCycles };
}

function questionPromptText(question: ITeamUserQuestion): string {
  return question.questions.map((prompt) => `${prompt.header ?? ''} ${prompt.question}`).join(' ');
}

/**
 * A requirement's name from its confirmation question: the first line without the `R2：` prefix,
 * up to the first sentence end ("R2：在显示屏上显示次数。这样理解对吗？" → "在显示屏上显示次数").
 */
export function confirmationQuestionTitle(text: string): string {
  const line =
    text
      .split(/\r?\n/)
      .map((part) => part.trim())
      .find(Boolean) ?? '';
  const stripped = stripRequirementPrefix(line);
  return /^(.+?)[。？！?!]/.exec(stripped)?.[1]?.trim() || stripped;
}

function questionTitle(question: ITeamUserQuestion): string {
  // The confirmation question comes last; the questions before it settle details.
  const confirmation = question.confirm_requirements?.length ? question.questions.at(-1)?.question : undefined;
  const named = confirmation ? confirmationQuestionTitle(confirmation) : '';
  const first = question.questions[0];
  return named || first?.header?.trim() || first?.question?.trim() || question.id;
}

/**
 * Aggregates raw team tasks, mailbox messages, and pending questions into
 * requirement-centric delivery cards grouped across the 5 delivery stages.
 */
export function buildDeliveryItems(input: BuildDeliveryItemsInput): DeliveryItem[] {
  const {
    tasks,
    messages,
    questions,
    assistants,
    colorOf,
    cardStateByName,
    batches,
    violations = [],
    selectedMembers,
    sortDirection,
  } = input;

  const assistantBySlot = new Map(assistants.map((assistant) => [assistant.slot_id, assistant] as const));
  const leaderSlots = new Set(assistants.filter((a) => a.role === 'leader').map((a) => a.slot_id));
  const verifierSlots = new Set(assistants.filter(isVerifierAssistant).map((a) => a.slot_id));
  const hasVerifierInTeam = verifierSlots.size > 0;

  const groups = new Map<string, GroupAccumulator>();
  const ensureGroup = (key: string, badge?: string): GroupAccumulator => {
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        badge,
        confirmationRounds: [],
        handoffs: [],
        resourceLocks: new Set<string>(),
        tasks: [],
        messages: [],
        questions: [],
      };
      groups.set(key, group);
    }
    return group;
  };

  // 0. Seed authoritative Phase 3 Convoy batch requirements when provided by AionCore.
  const taskIdToReqKeys = new Map<string, string[]>();
  for (const batch of batches ?? []) {
    if (batch.status === 'cancelled') continue;
    for (const req of batch.requirements) {
      const reqKey = req.key.trim().toUpperCase();
      if (!reqKey) continue;
      const group = ensureGroup(reqKey, reqKey);
      group.explicitTitle = req.title;
      group.explicitStage = req.stage;
      group.explicitReworkCycles = req.rework_cycles;
      group.explicitOwners = req.owner_slots;
      if (typeof req.confirmed_at === 'number') group.confirmedAt = req.confirmed_at;
      group.confirmationRounds = req.confirmation_rounds ?? [];
      if (typeof req.accepted_at === 'number') group.acceptedAt = req.accepted_at;
      if (req.accepted_waived) group.acceptedWaived = true;
      if (typeof req.reopened_at === 'number') group.reopenedAt = req.reopened_at;
      for (const lock of req.resource_locks ?? []) group.resourceLocks.add(lock);
      for (const h of req.handoffs ?? []) group.handoffs.push(h);
      for (const tid of req.task_ids) {
        const list = taskIdToReqKeys.get(tid) ?? [];
        if (!list.includes(reqKey)) list.push(reqKey);
        taskIdToReqKeys.set(tid, list);
      }
    }
  }

  // 1. Group non-deleted tasks by batch requirement key or standalone task id.
  const activeTasks = tasks.filter((tk) => tk.status !== 'deleted');
  for (const tk of activeTasks) {
    const batchReqKeys = taskIdToReqKeys.get(tk.id) ?? [];
    const reqKeys = batchReqKeys.length > 0 ? batchReqKeys : extractTaskRequirementKeys(tk);
    const targetGroups =
      reqKeys.length > 0 ? reqKeys.map((reqKey) => ensureGroup(reqKey, reqKey)) : [ensureGroup(`task:${tk.id}`)];
    for (const group of targetGroups) {
      group.tasks.push(tk);
      if (tk.handoff) {
        const normalizedHandoff = tk.handoff.task_id ? tk.handoff : { ...tk.handoff, task_id: tk.id };
        if (!group.handoffs.some((h) => h.task_id === normalizedHandoff.task_id)) {
          group.handoffs.push(normalizedHandoff);
        }
      }
      for (const lock of tk.resource_locks ?? []) group.resourceLocks.add(lock);
    }
  }

  // 2. Attach non-system mailbox messages to matching requirement groups.
  const workMessages = messages.filter((msg) => !isSystemMessageType(msg.msg_type));
  for (const msg of workMessages) {
    const mentioned = extractMentionedRequirementKeys(`${msg.summary ?? ''} ${msg.content}`);
    let matchedAny = false;
    for (const reqKey of mentioned) {
      const group = groups.get(reqKey);
      if (group) {
        group.messages.push(msg);
        matchedAny = true;
      }
    }
    if (matchedAny) continue;

    // Fallback for standalone (unlabelled) task groups: attach sender's reports created at/after the task.
    for (const group of groups.values()) {
      if (group.badge) continue;
      const task = group.tasks[0];
      if (!task) continue;
      const isTaskOwnerOrVerifier =
        (task.owner && msg.from_agent_id === task.owner) || verifierSlots.has(msg.from_agent_id);
      if (isTaskOwnerOrVerifier && msg.created_at >= task.created_at) {
        group.messages.push(msg);
      }
    }
  }

  // 3. Attach pending user questions to matching requirement groups or create planning cards.
  // A confirmation question names its requirements, which get a card before any task exists.
  for (const question of questions) {
    const confirmKeys = (question.confirm_requirements ?? []).map((key) => key.trim().toUpperCase()).filter(Boolean);
    for (const reqKey of confirmKeys) ensureGroup(reqKey, reqKey);
    const mentioned = [...new Set([...confirmKeys, ...extractMentionedRequirementKeys(questionPromptText(question))])];
    let attached = false;
    for (const reqKey of mentioned) {
      const group = groups.get(reqKey);
      if (group) {
        group.questions.push(question);
        attached = true;
      }
    }
    if (!attached) {
      ensureGroup(`question:${question.id}`).questions.push(question);
    }
  }

  const selectedSet = new Set(selectedMembers ?? []);

  // 4. Derive stage, owner progress, and metadata for each group.
  const items: DeliveryItem[] = [];
  for (const group of groups.values()) {
    const ownerBuckets = new Map<string, DeliveryOwnerProgress>();
    for (const tk of group.tasks) {
      if (!tk.owner) continue;
      const assistant = assistantBySlot.get(tk.owner);
      let entry = ownerBuckets.get(tk.owner);
      if (!entry) {
        entry = {
          slotId: tk.owner,
          name: assistant?.assistant_name ?? tk.owner,
          color: colorOf(tk.owner),
          isVerifier: verifierSlots.has(tk.owner),
          taskCount: 0,
          completedCount: 0,
          inProgressCount: 0,
          pendingCount: 0,
          cardState: resolveCardState(assistant, cardStateByName),
        };
        ownerBuckets.set(tk.owner, entry);
      }
      entry.taskCount += 1;
      if (tk.status === 'completed') entry.completedCount += 1;
      else if (tk.status === 'in_progress') entry.inProgressCount += 1;
      else entry.pendingCount += 1;
    }

    for (const q of group.questions) {
      if (!q.slot_id || ownerBuckets.has(q.slot_id)) continue;
      const assistant = assistantBySlot.get(q.slot_id);
      ownerBuckets.set(q.slot_id, {
        slotId: q.slot_id,
        name: assistant?.assistant_name ?? q.slot_id,
        color: colorOf(q.slot_id),
        isVerifier: verifierSlots.has(q.slot_id),
        taskCount: 0,
        completedCount: 0,
        inProgressCount: 0,
        pendingCount: 0,
        cardState: resolveCardState(assistant, cardStateByName),
      });
    }

    for (const slotId of group.explicitOwners ?? []) {
      if (!slotId || ownerBuckets.has(slotId)) continue;
      const assistant = assistantBySlot.get(slotId);
      ownerBuckets.set(slotId, {
        slotId,
        name: assistant?.assistant_name ?? slotId,
        color: colorOf(slotId),
        isVerifier: verifierSlots.has(slotId),
        taskCount: 0,
        completedCount: 0,
        inProgressCount: 0,
        pendingCount: 0,
        cardState: resolveCardState(assistant, cardStateByName),
      });
    }

    const owners = [...ownerBuckets.values()].toSorted((a, b) => Number(a.isVerifier) - Number(b.isVerifier));

    if (selectedSet.size > 0 && !owners.some((owner) => selectedSet.has(owner.slotId))) {
      continue;
    }

    const { stage, verification, reworkCycles } = resolveStage({
      tasks: group.tasks,
      handoffs: group.handoffs,
      messages: group.messages,
      questions: group.questions,
      explicitStage: group.explicitStage,
      explicitReworkCycles: group.explicitReworkCycles,
      leaderSlots,
      verifierSlots,
      hasVerifierInTeam,
    });

    const sortedTasks = [...group.tasks].toSorted((a, b) => a.created_at - b.created_at);
    // Name the card after the change, not an evaluation or verification task.
    const titleTask = sortedTasks.find((tk) => tk.kind !== 'evaluate' && tk.kind !== 'verify') ?? sortedTasks[0];
    const title =
      group.explicitTitle?.trim() ||
      (titleTask
        ? stripRequirementPrefix(titleTask.subject)
        : group.questions.length > 0
          ? questionTitle(group.questions[0])
          : group.key);

    const filesChanged = [...new Set(group.handoffs.flatMap((h) => h.files_changed ?? []))];
    const resourceLocks = [...group.resourceLocks];
    const ownerSlotSet = new Set(owners.map((o) => o.slotId));
    // Only blocked writes belong on a card; a recorded change by an expert is not a problem.
    const itemViolations = violations.filter((v) => !v.allowed && ownerSlotSet.has(v.slot_id));

    const timestamps = [
      ...group.tasks.flatMap((tk) => [tk.created_at, tk.updated_at]),
      ...group.handoffs.map((h) => h.submitted_at ?? 0).filter((ts) => ts > 0),
      ...group.messages.map((msg) => msg.created_at),
      ...group.questions.map((q) => q.created_at),
    ];
    const createdAt = timestamps.length > 0 ? Math.min(...timestamps) : 0;
    const updatedAt = timestamps.length > 0 ? Math.max(...timestamps) : 0;

    items.push({
      key: group.key,
      badge: group.badge,
      title,
      stage,
      tasks: sortedTasks,
      messages: group.messages,
      questions: group.questions,
      owners,
      reworkCycles,
      ...(group.confirmedAt ? { confirmedAt: group.confirmedAt } : {}),
      confirmationRounds: group.confirmationRounds,
      ...(group.acceptedAt ? { acceptedAt: group.acceptedAt } : {}),
      ...(group.acceptedWaived ? { acceptedWaived: true } : {}),
      ...(group.reopenedAt ? { reopenedAt: group.reopenedAt } : {}),
      verification,
      filesChanged,
      resourceLocks,
      violations: itemViolations,
      createdAt,
      updatedAt,
    });
  }

  const factor = sortDirection === 'asc' ? 1 : -1;
  return items.toSorted((a, b) => {
    if (a.updatedAt !== b.updatedAt) return (a.updatedAt - b.updatedAt) * factor;
    return a.key.localeCompare(b.key) * factor;
  });
}
