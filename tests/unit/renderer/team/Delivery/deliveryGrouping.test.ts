/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import type { ModuleCardState } from '@/common/types/codebaseMemory/types';
import type {
  ITeamMailboxMessage,
  ITeamTaskItem,
  ITeamUserQuestion,
  TeamAssistant,
} from '@/common/types/team/teamTypes';
import {
  buildDeliveryItems,
  confirmationQuestionTitle,
  extractTaskRequirementKeys,
  isVerificationTask,
  isVerifierAssistant,
  parseConcerns,
  parseHandoffSignal,
  stripRequirementPrefix,
} from '@/renderer/pages/team/activity/Delivery/deliveryGrouping';

const makeAssistant = (over: Partial<TeamAssistant> & { slot_id: string; assistant_name: string }): TeamAssistant => ({
  conversation_id: `conv-${over.slot_id}`,
  role: 'teammate',
  assistant_backend: 'aionrs',
  status: 'idle',
  context_reset: { supported: true, availability: 'ready' },
  ...over,
});

const makeTask = (over: Partial<ITeamTaskItem> & { id: string; subject: string }): ITeamTaskItem => ({
  team_id: 'team-1',
  status: 'pending',
  blocked_by: [],
  blocks: [],
  created_at: 1000,
  updated_at: 1000,
  ...over,
});

const makeMessage = (over: Partial<ITeamMailboxMessage> & { id: string; content: string }): ITeamMailboxMessage => ({
  team_id: 'team-1',
  from_agent_id: 'slot-alarm',
  to_agent_id: 'slot-lead',
  msg_type: 'message',
  files: [],
  read: true,
  created_at: 2000,
  ...over,
});

const makeQuestion = (over: Partial<ITeamUserQuestion> = {}): ITeamUserQuestion => ({
  id: 'q-1',
  team_id: 'team-1',
  slot_id: 'slot-lead',
  conversation_id: 'conv-lead',
  questions: [{ header: 'Confirm R1 scope', question: 'Proceed with R1 NVM change?', options: [{ label: 'Yes' }] }],
  created_at: 1500,
  ...over,
});

const assistants: TeamAssistant[] = [
  makeAssistant({ slot_id: 'slot-lead', assistant_name: '总管', role: 'leader' }),
  makeAssistant({ slot_id: 'slot-alarm', assistant_name: '告警专家' }),
  makeAssistant({ slot_id: 'slot-display', assistant_name: '显示专家' }),
  makeAssistant({ slot_id: 'slot-verifier', assistant_name: '验证员' }),
];

const assistantsWithoutVerifier = assistants.filter((assistant) => assistant.slot_id !== 'slot-verifier');

const colorOf = (slotId: string | undefined) => `color:${slotId ?? 'none'}`;

describe('isVerifierAssistant', () => {
  it('counts the built-in verifier whatever name the lead gave it', () => {
    // As a meter lead spawned it in a live night run.
    expect(
      isVerifierAssistant(makeAssistant({ slot_id: 'v', assistant_name: '复核员', assistant_id: 'woody-verifier' }))
    ).toBe(true);
    expect(
      isVerifierAssistant(makeAssistant({ slot_id: 'v', assistant_name: '小李', assistant_id: 'woody-verifier' }))
    ).toBe(true);
    expect(isVerifierAssistant(makeAssistant({ slot_id: 'v', assistant_name: '检查员' }))).toBe(true);
  });

  it('does not count experts or the lead', () => {
    expect(
      isVerifierAssistant(
        makeAssistant({ slot_id: 'e', assistant_name: '告警专家', assistant_id: 'woody-alarm-expert' })
      )
    ).toBe(false);
    expect(
      isVerifierAssistant(
        makeAssistant({ slot_id: 'l', assistant_name: '复核员', assistant_id: 'woody-verifier', role: 'leader' })
      )
    ).toBe(false);
  });
});

describe('isVerificationTask', () => {
  it('treats a task with kind verify as a verification task regardless of owner or subject', () => {
    const task = makeTask({ id: 't-verify', subject: '[R1] Threshold check', owner: 'slot-display', kind: 'verify' });
    expect(isVerificationTask(task, new Set())).toBe(true);
  });

  it('treats a task owned by a verifier slot as a verification task', () => {
    const task = makeTask({ id: 't-owner', subject: '[R1] Final pass', owner: 'slot-verifier' });
    expect(isVerificationTask(task, new Set(['slot-verifier']))).toBe(true);
  });

  it('returns false for ordinary implementation tasks without kind verify or verifier owner', () => {
    const task = makeTask({ id: 't-impl', subject: '[R1] Update alarm threshold', owner: 'slot-alarm' });
    expect(isVerificationTask(task, new Set())).toBe(false);
  });
});

describe('extractTaskRequirementKeys', () => {
  it('extracts multiple bracketed requirement keys from a batched expert task', () => {
    const task = makeTask({ id: 't1', subject: '[R2][R4] Update alarm threshold and display icon' });
    expect(extractTaskRequirementKeys(task)).toEqual(['R2', 'R4']);
  });

  it('supports Chinese brackets and leading colon syntax', () => {
    expect(extractTaskRequirementKeys(makeTask({ id: 't1', subject: '【r3】修复曲线冻结' }))).toEqual(['R3']);
    expect(extractTaskRequirementKeys(makeTask({ id: 't2', subject: 'R5: Verify NVM defaults' }))).toEqual(['R5']);
  });

  it('returns an empty list when no requirement marker exists', () => {
    expect(extractTaskRequirementKeys(makeTask({ id: 't1', subject: 'Refactor UART buffer' }))).toEqual([]);
  });
});

describe('stripRequirementPrefix', () => {
  it('strips leading requirement tags without losing the descriptive title', () => {
    expect(stripRequirementPrefix('[R2][R4] Update alarm threshold')).toBe('Update alarm threshold');
    expect(stripRequirementPrefix('R1: Add tamper event')).toBe('Add tamper event');
  });

  it('falls back to original subject when stripping leaves empty string', () => {
    expect(stripRequirementPrefix('[R1]')).toBe('[R1]');
  });
});

describe('parseHandoffSignal', () => {
  it('parses passed status and counts Checked vs not checked verdicts', () => {
    const signal = parseHandoffSignal(
      'status: passed\n- R1: Checked (src/alarm.c:42 = 0x10)\n- R2: Checked (src/disp.c:88)\n- R3: not checked (missing doc)'
    );
    expect(signal).toEqual({ status: 'passed', checkedCount: 2, uncheckedCount: 1 });
  });

  it('recognizes Chinese blocked and changes_requested states', () => {
    expect(parseHandoffSignal('状态：阻塞，等待确认默认值').status).toBe('blocked');
    expect(parseHandoffSignal('状态: 需返工，接口不匹配').status).toBe('changes_requested');
  });
});

describe('confirmationQuestionTitle', () => {
  it('names the requirement after the confirmation question, up to its first sentence', () => {
    expect(confirmationQuestionTitle('R2：在显示屏上显示欠压次数。这样理解对吗？')).toBe('在显示屏上显示欠压次数');
    expect(confirmationQuestionTitle('[R3] Show the counter? Is that right?')).toBe('Show the counter');
    expect(confirmationQuestionTitle('R4：只改默认值')).toBe('只改默认值');
  });
});

describe('parseConcerns', () => {
  it('reads the concerns list until the next field', () => {
    const content = [
      'status: passed',
      'concerns:',
      '- The threshold is 3',
      '2. Not run on hardware',
      'evidence:',
      '- src/a.c',
    ].join('\n');
    expect(parseConcerns(content)).toEqual(['The threshold is 3', 'Not run on hardware']);
  });

  it('is empty for "concerns: none" or without the section', () => {
    expect(parseConcerns('status: passed\nconcerns: none')).toEqual([]);
    expect(parseConcerns('status: passed\n顾虑：无')).toEqual([]);
    expect(parseConcerns('status: passed')).toEqual([]);
    expect(parseConcerns('顾虑：阈值写死为 3')).toEqual(['阈值写死为 3']);
  });
});

describe('buildDeliveryItems', () => {
  it('splits a multi-requirement expert task across both requirement cards', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({
          id: 't1',
          subject: '[R1][R2] Update alarm flag and event log',
          status: 'in_progress',
          owner: 'slot-alarm',
          created_at: 1000,
          updated_at: 1000,
        }),
      ],
      messages: [],
      questions: [],
      assistants,
      colorOf,
      sortDirection: 'desc',
    });

    expect(items.map((item) => item.key)).toEqual(['R2', 'R1']);
    expect(items.every((item) => item.stage === 'implementing')).toBe(true);
  });

  it('moves completed implementation to verifying when a verifier exists without a passed check', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({
          id: 't1',
          subject: '[R1] Add tamper counter',
          status: 'completed',
          owner: 'slot-alarm',
        }),
      ],
      messages: [],
      questions: [],
      assistants,
      colorOf,
      sortDirection: 'desc',
    });

    expect(items[0]?.stage).toBe('verifying');
  });

  it('marks requirement done once verifier completes with passed handoff and aggregates Checked counts', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({ id: 't1', subject: '[R1] Add tamper counter', status: 'completed', owner: 'slot-alarm' }),
        makeTask({
          id: 't2',
          subject: '[R1] Verify tamper counter',
          status: 'completed',
          owner: 'slot-verifier',
          created_at: 3000,
          updated_at: 3000,
        }),
      ],
      messages: [
        makeMessage({
          id: 'm1',
          from_agent_id: 'slot-verifier',
          content: 'R1 status: passed. Checked src/alarm.c:120 and Checked src/event.c:55.',
          created_at: 3500,
        }),
      ],
      questions: [],
      assistants,
      colorOf,
      sortDirection: 'desc',
    });

    expect(items[0]?.stage).toBe('done');
    expect(items[0]?.verification.checkedCount).toBe(2);
    expect(items[0]?.verification.status).toBe('passed');
  });

  it('classifies changes_requested into blocked until a newer rework task supersedes it', () => {
    const blockedItems = buildDeliveryItems({
      tasks: [
        makeTask({ id: 't1', subject: '[R1] Implement icon', status: 'completed', owner: 'slot-display' }),
        makeTask({
          id: 't2',
          subject: '[R1] Verify icon',
          status: 'completed',
          owner: 'slot-verifier',
          created_at: 2000,
        }),
      ],
      messages: [
        makeMessage({
          id: 'm1',
          from_agent_id: 'slot-verifier',
          content: 'R1 status: changes_requested — missing #if guard',
          created_at: 2500,
        }),
      ],
      questions: [],
      assistants,
      colorOf,
      sortDirection: 'desc',
    });
    expect(blockedItems[0]?.stage).toBe('blocked');
    expect(blockedItems[0]?.reworkCycles).toBe(1);

    const reworkItems = buildDeliveryItems({
      tasks: [
        makeTask({ id: 't1', subject: '[R1] Implement icon', status: 'completed', owner: 'slot-display' }),
        makeTask({
          id: 't2',
          subject: '[R1] Verify icon',
          status: 'completed',
          owner: 'slot-verifier',
          created_at: 2000,
        }),
        makeTask({
          id: 't3',
          subject: '[R1] Fix missing #if guard',
          status: 'in_progress',
          owner: 'slot-display',
          created_at: 3000,
          updated_at: 3000,
        }),
      ],
      messages: [
        makeMessage({
          id: 'm1',
          from_agent_id: 'slot-verifier',
          content: 'R1 status: changes_requested — missing #if guard',
          created_at: 2500,
        }),
      ],
      questions: [],
      assistants,
      colorOf,
      sortDirection: 'desc',
    });
    expect(reworkItems[0]?.stage).toBe('implementing');
    expect(reworkItems[0]?.reworkCycles).toBe(1);
  });

  it('counts a structured changes_requested once although the engine also sent it as a message', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({ id: 't1', subject: '[R1] Implement icon', status: 'completed', owner: 'slot-display' }),
        makeTask({
          id: 't2',
          subject: '[R1] Verify icon',
          status: 'completed',
          owner: 'slot-verifier',
          handoff: { task_id: 't2', status: 'changes_requested', summary: 'guard missing', submitted_at: 2500 },
          created_at: 2000,
        }),
      ],
      messages: [
        makeMessage({
          id: 'm1',
          from_agent_id: 'slot-verifier',
          content: '[Handoff] [R1] Verify icon (task_id: t2)\nstatus: changes_requested\nsummary: guard missing',
          created_at: 2500,
        }),
      ],
      questions: [],
      assistants,
      colorOf,
      sortDirection: 'desc',
    });
    expect(items[0]?.stage).toBe('blocked');
    expect(items[0]?.reworkCycles).toBe(1);
  });

  it('offers no plain acceptance when the verifier asked for changes only in a message', () => {
    const build = (content: string) =>
      buildDeliveryItems({
        tasks: [
          makeTask({ id: 't1', subject: '[R1] Implement icon', status: 'completed', owner: 'slot-display' }),
          makeTask({
            id: 't2',
            subject: '[R1] Verify icon',
            status: 'completed',
            owner: 'slot-verifier',
            created_at: 2000,
          }),
        ],
        messages: [makeMessage({ id: 'm1', from_agent_id: 'slot-verifier', content, created_at: 2500 })],
        questions: [],
        assistants,
        colorOf,
        batches: [
          {
            id: 'batch-1',
            team_id: 'team-1',
            status: 'active',
            max_concurrent_workers: 3,
            requirements: [
              {
                id: 'req-1',
                batch_id: 'batch-1',
                key: 'R1',
                title: 'Icon',
                stage: 'done',
                owner_slots: ['slot-display', 'slot-verifier'],
                rework_cycles: 0,
                task_ids: ['t1', 't2'],
                created_at: 900,
                updated_at: 2500,
              },
            ],
            created_at: 900,
            updated_at: 2500,
          },
        ],
        sortDirection: 'desc',
      }).find((item) => item.key === 'R1');

    // The engine cannot read the message, so it reports done; the card does not.
    expect(build('R1 status: changes_requested — missing #if guard')?.stage).toBe('blocked');
    expect(build('R1 status: passed')?.stage).toBe('done');
    // A message about several requirements does not decide one of them.
    expect(build('R1 status: passed; R2 status: changes_requested')?.stage).toBe('done');
  });

  it('creates a planning card for an unattached pending question and links matching R1 questions', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({ id: 't1', subject: '[R1] Implement meter event', status: 'in_progress', owner: 'slot-alarm' }),
      ],
      messages: [],
      questions: [
        makeQuestion({ id: 'q-r1' }),
        makeQuestion({
          id: 'q-plan',
          questions: [{ header: 'Batch plan', question: 'Approve batch dispatch?', options: [{ label: 'Approve' }] }],
        }),
      ],
      assistants,
      colorOf,
      sortDirection: 'desc',
    });

    const r1 = items.find((item) => item.key === 'R1');
    const plan = items.find((item) => item.key === 'question:q-plan');
    expect(r1?.stage).toBe('blocked');
    expect(r1?.questions).toHaveLength(1);
    expect(plan?.stage).toBe('planning');
  });

  it('ignores deleted tasks, resolves module card states, and filters by selectedMembers', () => {
    const cards = new Map<string, ModuleCardState>([['告警专家', 'stale']]);
    const items = buildDeliveryItems({
      tasks: [
        makeTask({ id: 't-del', subject: '[R9] Deleted task', status: 'deleted', owner: 'slot-alarm' }),
        makeTask({ id: 't1', subject: '[R1] Alarm change', status: 'in_progress', owner: 'slot-alarm' }),
        makeTask({ id: 't2', subject: '[R2] Display change', status: 'in_progress', owner: 'slot-display' }),
      ],
      messages: [],
      questions: [],
      assistants,
      colorOf,
      cardStateByName: cards,
      selectedMembers: ['slot-alarm'],
      sortDirection: 'asc',
    });

    expect(items.map((item) => item.key)).toEqual(['R1']);
    expect(items[0]?.owners[0]?.cardState).toBe('stale');
  });

  it('names a card after the change rather than the evaluation before it', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({ id: 'eval', subject: '[R2] Evaluate the clock change', kind: 'evaluate', created_at: 1000 }),
        makeTask({ id: 'change', subject: '[R2] Change the clock', created_at: 2000 }),
      ],
      messages: [],
      questions: [],
      assistants,
      colorOf,
    });
    expect(items.find((item) => item.key === 'R2')?.title).toBe('Change the clock');
  });

  it('counts an evaluation before the change as planning, not as rework, and shows the confirmation', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({
          id: 'eval',
          subject: '[R1] Evaluate the tamper alarm change',
          kind: 'evaluate',
          status: 'completed',
          owner: 'slot-alarm',
          created_at: 1000,
          updated_at: 1500,
        }),
        makeTask({
          id: 'change',
          subject: '[R1] Change the tamper alarm',
          status: 'in_progress',
          owner: 'slot-alarm',
          created_at: 2000,
          updated_at: 2100,
        }),
      ],
      messages: [],
      questions: [],
      assistants,
      colorOf,
      batches: [
        {
          id: 'batch-1',
          team_id: 'team-1',
          status: 'active',
          max_concurrent_workers: 3,
          requirements: [
            {
              id: 'req-1',
              batch_id: 'batch-1',
              key: 'R1',
              title: 'Tamper alarm',
              stage: 'implementing',
              owner_slots: ['slot-alarm'],
              rework_cycles: 0,
              task_ids: ['eval', 'change'],
              confirmed_at: 900,
              created_at: 1000,
              updated_at: 2100,
            },
          ],
          created_at: 900,
          updated_at: 2100,
        },
      ],
      sortDirection: 'desc',
    });

    const r1 = items.find((item) => item.key === 'R1');
    expect(r1?.reworkCycles).toBe(0);
    expect(r1?.confirmedAt).toBe(900);
  });

  it('carries the verifier concerns with a pass', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({ id: 't1', subject: '[R1] Add tamper counter', status: 'completed', owner: 'slot-alarm' }),
        makeTask({ id: 't2', subject: '[R1] Verify tamper counter', status: 'completed', owner: 'slot-verifier' }),
      ],
      messages: [
        makeMessage({
          id: 'm1',
          from_agent_id: 'slot-verifier',
          content: 'R1 status: passed\nconcerns:\n- Not run on hardware',
          created_at: 3500,
        }),
      ],
      questions: [],
      assistants,
      colorOf,
      sortDirection: 'desc',
    });
    expect(items[0]?.verification.concerns).toEqual(['Not run on hardware']);
  });

  it('gives a requirement under confirmation its own card before any task exists', () => {
    const items = buildDeliveryItems({
      tasks: [makeTask({ id: 't1', subject: '[R1] Add tamper counter', owner: 'slot-alarm' })],
      messages: [],
      questions: [
        makeQuestion({
          id: 'q-confirm',
          confirm_requirements: ['r2'],
          questions: [{ header: 'Display', question: 'Show the counter on the display?', options: [{ label: 'Yes' }] }],
        }),
      ],
      assistants,
      colorOf,
      sortDirection: 'desc',
    });
    const r2 = items.find((item) => item.key === 'R2');
    expect(r2?.badge).toBe('R2');
    expect(r2?.title).toBe('Show the counter on the display');
    expect(r2?.questions.map((question) => question.id)).toEqual(['q-confirm']);
    expect(items.find((item) => item.key === 'R1')?.questions).toEqual([]);
  });

  it('hydrates Phase 3 batches, structured handoffs, resource locks, and write-scope violations', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({
          id: 't1',
          requirement_key: 'R1',
          subject: 'Implement tamper alarm threshold',
          status: 'completed',
          owner: 'slot-alarm',
          resource_locks: ['hardware:serial'],
          handoff: {
            task_id: 't1',
            status: 'passed',
            files_changed: ['src/alarm/tamper.c', 'src/alarm/tamper.h'],
            summary: 'Added configurable tamper threshold',
            submitted_at: 2000,
          },
          created_at: 1000,
          updated_at: 2000,
        }),
        makeTask({
          id: 't2',
          requirement_key: 'R1',
          subject: 'Verify tamper alarm',
          status: 'completed',
          owner: 'slot-verifier',
          handoff: {
            task_id: 't2',
            status: 'passed',
            summary: 'Verified threshold logic',
            files_changed: [],
            evidence: ['Checked (src/alarm/tamper.c:42)', 'not checked (pending doc table)'],
            submitted_at: 3000,
          },
          created_at: 2500,
          updated_at: 3000,
        }),
      ],
      messages: [],
      questions: [],
      assistants,
      colorOf,
      batches: [
        {
          id: 'batch-1',
          team_id: 'team-1',
          status: 'active',
          max_concurrent_workers: 3,
          requirements: [
            {
              id: 'req-1',
              batch_id: 'batch-1',
              key: 'R1',
              title: 'Tamper alarm overhaul',
              stage: 'done',
              owner_slots: ['slot-alarm', 'slot-verifier'],
              rework_cycles: 1,
              task_ids: ['t1', 't2'],
              created_at: 900,
              updated_at: 3200,
            },
            {
              id: 'req-2',
              batch_id: 'batch-1',
              key: 'R2',
              title: 'Pending batch plan item',
              stage: 'planning',
              owner_slots: [],
              rework_cycles: 0,
              task_ids: [],
              created_at: 950,
              updated_at: 3100,
            },
          ],
          created_at: 900,
          updated_at: 3200,
        },
      ],
      violations: [
        {
          id: 'v-1',
          team_id: 'team-1',
          slot_id: 'slot-alarm',
          path: 'src/display/lcd.c',
          tool: 'edit_file',
          reason: 'out_of_scope',
          created_at: 3100,
        },
      ],
      sortDirection: 'desc',
    });

    const r1 = items.find((item) => item.key === 'R1');
    const r2 = items.find((item) => item.key === 'R2');
    expect(r1?.title).toBe('Tamper alarm overhaul');
    expect(r1?.stage).toBe('done');
    expect(r1?.filesChanged).toEqual(['src/alarm/tamper.c', 'src/alarm/tamper.h']);
    expect(r1?.resourceLocks).toEqual(['hardware:serial']);
    expect(r1?.verification.status).toBe('passed');
    expect(r1?.verification.checkedCount).toBe(1);
    expect(r1?.verification.uncheckedCount).toBe(1);
    expect(r1?.verification.verifierSlotId).toBe('slot-verifier');
    expect(r1?.violations).toHaveLength(1);
    expect(r2?.stage).toBe('planning');
    expect(r2?.title).toBe('Pending batch plan item');
  });

  it('keeps a requirement in verifying while a verify-kind task is open without a verifier-named member', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({ id: 't1', subject: '[R1] Implement alarm', owner: 'slot-alarm', status: 'completed' }),
        makeTask({
          id: 't2',
          subject: '[R1] Threshold sign-off',
          owner: 'slot-display',
          kind: 'verify',
          status: 'in_progress',
          created_at: 2000,
        }),
      ],
      messages: [],
      questions: [],
      assistants: assistantsWithoutVerifier,
      colorOf,
      sortDirection: 'asc',
    });

    expect(items).toHaveLength(1);
    expect(items[0]?.stage).toBe('verifying');
  });

  it('marks a requirement done with concerns when a verify-kind task passes', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({ id: 't1', subject: '[R1] Implement alarm', owner: 'slot-alarm', status: 'completed' }),
        makeTask({
          id: 't2',
          subject: '[R1] Threshold sign-off',
          owner: 'slot-display',
          kind: 'verify',
          status: 'completed',
          created_at: 2000,
          updated_at: 2500,
          handoff: {
            task_id: 't2',
            status: 'passed',
            summary: 'Threshold matches spec',
            files_changed: [],
            evidence: ['Checked (src/alarm.c:42)'],
            concerns: ['Default applies on cold boot only'],
            submitted_at: 2500,
          },
        }),
      ],
      messages: [],
      questions: [],
      assistants: assistantsWithoutVerifier,
      colorOf,
      sortDirection: 'asc',
    });

    expect(items[0]?.stage).toBe('done');
    expect(items[0]?.verification.status).toBe('passed');
    expect(items[0]?.verification.checkedCount).toBe(1);
    expect(items[0]?.verification.concerns).toEqual(['Default applies on cold boot only']);
  });

  it('marks a requirement blocked with rework when a verify-kind task requests changes', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({ id: 't1', subject: '[R1] Implement alarm', owner: 'slot-alarm', status: 'completed' }),
        makeTask({
          id: 't2',
          subject: '[R1] Threshold sign-off',
          owner: 'slot-display',
          kind: 'verify',
          status: 'completed',
          created_at: 2000,
          updated_at: 2500,
          handoff: {
            task_id: 't2',
            status: 'changes_requested',
            summary: 'Missing boundary check',
            files_changed: [],
            submitted_at: 2500,
          },
        }),
      ],
      messages: [],
      questions: [],
      assistants: assistantsWithoutVerifier,
      colorOf,
      sortDirection: 'asc',
    });

    expect(items[0]?.stage).toBe('blocked');
    expect(items[0]?.reworkCycles).toBe(1);
  });

  it('names a card after the implementation task rather than an earlier verify-kind task', () => {
    const items = buildDeliveryItems({
      tasks: [
        makeTask({
          id: 't0',
          subject: '[R1] Threshold sign-off',
          owner: 'slot-display',
          kind: 'verify',
          status: 'pending',
          created_at: 1000,
        }),
        makeTask({
          id: 't1',
          subject: '[R1] Update alarm threshold',
          owner: 'slot-alarm',
          status: 'in_progress',
          created_at: 2000,
        }),
      ],
      messages: [],
      questions: [],
      assistants: assistantsWithoutVerifier,
      colorOf,
      sortDirection: 'asc',
    });

    expect(items[0]?.title).toBe('Update alarm threshold');
  });
});
