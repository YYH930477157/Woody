/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ipcBridge } from '@/common';
import {
  normalizeTeamGuardrails,
  type ITeamGuardrailEvent,
  type ITeamPolicyViolationEvent,
  type TeamGuardrails,
  type TeamMemberWritePolicy,
} from '@/common/types/team/governance';
import { detectPingPongMessages, type ITeamWatchdogAlertEvent } from '@/common/types/team/orchestration';
import type { ITeamMailboxMessage, ITeamSlotWork, ITeamTaskItem, TTeam } from '@/common/types/team/teamTypes';
import { readTeamGovernance, resolveEffectiveGovernance, saveTeamGovernance } from './governanceStorage';

const WARNING_RATIO = 0.8;
const MONITOR_INTERVAL_MS = 5_000;
const MAX_HISTORY_EVENTS = 50;
const MAILBOX_RING_LIMIT = 60;

export type TeamGovernanceState = {
  guardrails: TeamGuardrails;
  policyBySlot: ReadonlyMap<string, TeamMemberWritePolicy>;
  violations: ITeamPolicyViolationEvent[];
  guardrailAlerts: ITeamGuardrailEvent[];
  watchdogAlerts: ITeamWatchdogAlertEvent[];
  alertLevelBySlot: ReadonlyMap<string, 'warning' | 'tripped'>;
  totalSessionTokens: number;
  updateGuardrails: (next: TeamGuardrails) => Promise<void>;
  grantWriteAccess: (violation: ITeamPolicyViolationEvent) => Promise<boolean>;
  pauseSlot: (slotId: string) => Promise<boolean>;
  dismissViolation: (id: string) => void;
  dismissGuardrailAlert: (id: string) => void;
  dismissWatchdogAlert: (id: string) => void;
};

/**
 * Runtime governance engine for a team page:
 * 1. Hydrates per-member write policies and FinOps guardrails (backend truth > local snapshot).
 * 2. Subscribes to AionCore `team.policyViolation` and `team.guardrailTriggered` WS events.
 * 3. Shows step and token warnings from `slotWorkBySlot`. It never pauses anyone by itself and
 *    never looks at how long a turn has run: members often use slow local models.
 */
export function useTeamGovernance(params: {
  team: TTeam;
  slotWorkBySlot: Record<string, ITeamSlotWork | undefined>;
  onSlotPaused?: (slotId: string) => void;
}): TeamGovernanceState {
  const { team, slotWorkBySlot, onSlotPaused } = params;
  const [stored, setStored] = useState(() => readTeamGovernance(team.id));
  const [violations, setViolations] = useState<ITeamPolicyViolationEvent[]>([]);
  const [guardrailAlerts, setGuardrailAlerts] = useState<ITeamGuardrailEvent[]>([]);
  const [watchdogAlerts, setWatchdogAlerts] = useState<ITeamWatchdogAlertEvent[]>([]);

  const dismissedLocalAlertsRef = useRef<Set<string>>(new Set());
  const recentMailboxRef = useRef<ITeamMailboxMessage[]>([]);
  const recentTasksRef = useRef<ITeamTaskItem[]>([]);

  // Reset per-team transient alerts when switching teams.
  useEffect(() => {
    setStored(readTeamGovernance(team.id));
    setViolations([]);
    setGuardrailAlerts([]);
    setWatchdogAlerts([]);
    dismissedLocalAlertsRef.current.clear();
    recentMailboxRef.current = [];
    recentTasksRef.current = [];
  }, [team.id]);

  const { guardrails, policyBySlot } = useMemo(() => resolveEffectiveGovernance(team, stored), [stored, team]);
  // Read inside the long-lived mailbox listener, so it follows the switch without resubscribing.
  const pingPongEnabledRef = useRef(false);
  pingPongEnabledRef.current = guardrails.ping_pong_watchdog === true;

  // Subscribe to backend governance & watchdog WS events (safe optional chaining for older builds / partial mocks).
  useEffect(() => {
    const unsubs: Array<() => void> = [];
    const onViolation = ipcBridge.team.policyViolation?.on;
    if (onViolation) {
      unsubs.push(
        onViolation((event) => {
          if (event.team_id !== team.id) return;
          // A recorded change replaces an older record of the same member and file.
          const sameRecord = (item: ITeamPolicyViolationEvent) =>
            Boolean(event.allowed && item.allowed && item.slot_id === event.slot_id && item.path === event.path);
          setViolations((prev) =>
            [event, ...prev.filter((item) => item.id !== event.id && !sameRecord(item))].slice(0, MAX_HISTORY_EVENTS)
          );
        })
      );
    }
    const onGuardrail = ipcBridge.team.guardrailTriggered?.on;
    if (onGuardrail) {
      unsubs.push(
        onGuardrail((event) => {
          if (event.team_id !== team.id) return;
          setGuardrailAlerts((prev) =>
            [event, ...prev.filter((item) => item.id !== event.id)].slice(0, MAX_HISTORY_EVENTS)
          );
        })
      );
    }
    const onWatchdog = ipcBridge.team.watchdogAlert?.on;
    if (onWatchdog) {
      unsubs.push(
        onWatchdog((event) => {
          if (event.team_id !== team.id) return;
          setWatchdogAlerts((prev) =>
            [event, ...prev.filter((item) => item.id !== event.id)].slice(0, MAX_HISTORY_EVENTS)
          );
        })
      );
    }
    const onTaskChanged = ipcBridge.team.taskChanged?.on;
    if (onTaskChanged) {
      unsubs.push(
        onTaskChanged((event) => {
          if (event.team_id !== team.id || !event.task) return;
          const tk = event.task;
          recentTasksRef.current = [tk, ...recentTasksRef.current.filter((item) => item.id !== tk.id)].slice(
            0,
            MAILBOX_RING_LIMIT
          );
        })
      );
    }
    const onMailboxChanged = ipcBridge.team.mailboxChanged?.on;
    if (onMailboxChanged) {
      unsubs.push(
        onMailboxChanged((event) => {
          if (event.team_id !== team.id) return;
          if (event.change === 'withdrawn') {
            recentMailboxRef.current = recentMailboxRef.current.filter((item) => item.id !== event.message.id);
            return;
          }
          if (event.change !== 'created') return;
          recentMailboxRef.current = [
            event.message,
            ...recentMailboxRef.current.filter((item) => item.id !== event.message.id),
          ].slice(0, MAILBOX_RING_LIMIT);
          // Ping-pong warnings are opt-in (Settings → Team or the team's guardrails dialog).
          if (!pingPongEnabledRef.current) return;
          const detected = detectPingPongMessages({
            teamId: team.id,
            messages: recentMailboxRef.current,
            tasks: recentTasksRef.current,
            now: event.message.created_at,
          }).filter((alert) => !dismissedLocalAlertsRef.current.has(alert.id));
          if (detected.length > 0) {
            setWatchdogAlerts((prev) => {
              const merged = [...prev];
              for (const alert of detected) {
                const idx = merged.findIndex((item) => item.id === alert.id);
                if (idx >= 0) merged[idx] = alert;
                else merged.unshift(alert);
              }
              return merged.slice(0, MAX_HISTORY_EVENTS);
            });
          }
        })
      );
    }
    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, [team.id]);

  const totalSessionTokens = useMemo(() => {
    let total = 0;
    for (const work of Object.values(slotWorkBySlot)) {
      if (!work) continue;
      total += (work.session_input_tokens ?? 0) + (work.session_output_tokens ?? 0);
    }
    return total;
  }, [slotWorkBySlot]);

  const pauseSlot = useCallback(
    async (slotId: string): Promise<boolean> => {
      const work = slotWorkBySlot[slotId];
      if (!work?.team_run_id) return false;
      const invokePause = ipcBridge.team.pauseSlotWork?.invoke;
      if (!invokePause) return false;
      try {
        await invokePause({
          team_id: team.id,
          team_run_id: work.team_run_id,
          slot_id: slotId,
          reason: 'guardrail_circuit_breaker',
        });
        onSlotPaused?.(slotId);
        return true;
      } catch {
        return false;
      }
    },
    [onSlotPaused, slotWorkBySlot, team.id]
  );

  // Local client-side guardrail evaluation for active turns (works immediately on aioncore woody.22).
  const evaluateLocalGuardrails = useCallback(() => {
    const stepLimit = guardrails.max_steps_per_turn;
    const tokenBudget = guardrails.token_budget;
    const now = Date.now();

    const upsertLocalAlert = (alert: ITeamGuardrailEvent) => {
      if (dismissedLocalAlertsRef.current.has(alert.id)) return;
      setGuardrailAlerts((prev) => {
        const existing = prev.find((item) => item.id === alert.id);
        if (existing && existing.level === alert.level && existing.paused === alert.paused) return prev;
        return [alert, ...prev.filter((item) => item.id !== alert.id)].slice(0, MAX_HISTORY_EVENTS);
      });
    };

    for (const work of Object.values(slotWorkBySlot)) {
      if (!work || work.state !== 'running' || !work.active_turn_id) continue;
      const turnKey = `${work.slot_id}:${work.active_turn_id}`;

      if (typeof stepLimit === 'number' && stepLimit > 0 && typeof work.turn_step_count === 'number') {
        const alertId = `local-steps:${turnKey}`;
        if (work.turn_step_count >= stepLimit) {
          upsertLocalAlert({
            id: alertId,
            team_id: team.id,
            slot_id: work.slot_id,
            metric: 'turn_steps',
            level: 'tripped',
            current: work.turn_step_count,
            limit: stepLimit,
            paused: false,
            source: 'local',
            created_at: now,
          });
        } else if (work.turn_step_count >= Math.ceil(stepLimit * WARNING_RATIO)) {
          upsertLocalAlert({
            id: alertId,
            team_id: team.id,
            slot_id: work.slot_id,
            metric: 'turn_steps',
            level: 'warning',
            current: work.turn_step_count,
            limit: stepLimit,
            paused: false,
            source: 'local',
            created_at: now,
          });
        }
      }
    }

    if (typeof tokenBudget === 'number' && tokenBudget > 0 && totalSessionTokens > 0) {
      const alertId = `local-tokens:${team.id}`;
      if (totalSessionTokens >= tokenBudget) {
        upsertLocalAlert({
          id: alertId,
          team_id: team.id,
          metric: 'token_budget',
          level: 'tripped',
          current: totalSessionTokens,
          limit: tokenBudget,
          paused: false,
          source: 'local',
          created_at: now,
        });
      } else if (totalSessionTokens >= Math.ceil(tokenBudget * WARNING_RATIO)) {
        upsertLocalAlert({
          id: alertId,
          team_id: team.id,
          metric: 'token_budget',
          level: 'warning',
          current: totalSessionTokens,
          limit: tokenBudget,
          paused: false,
          source: 'local',
          created_at: now,
        });
      }
    }
  }, [guardrails.max_steps_per_turn, guardrails.token_budget, slotWorkBySlot, team.id, totalSessionTokens]);

  const hasRunningSlot = Object.values(slotWorkBySlot).some((work) => work?.state === 'running');

  useEffect(() => {
    evaluateLocalGuardrails();
    if (!hasRunningSlot) return;
    const timer = setInterval(evaluateLocalGuardrails, MONITOR_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [evaluateLocalGuardrails, hasRunningSlot]);

  const updateGuardrails = useCallback(
    async (next: TeamGuardrails) => {
      const normalized = normalizeTeamGuardrails(next);
      const policiesByName: Record<string, TeamMemberWritePolicy> = { ...stored?.policiesByName };
      for (const assistant of team.assistants) {
        const policy = policyBySlot.get(assistant.slot_id);
        if (policy) policiesByName[assistant.assistant_name] = policy;
      }
      saveTeamGovernance(team.id, { guardrails: normalized, policiesByName });
      setStored({ guardrails: normalized, policiesByName, updatedAt: Date.now() });

      const invokeUpdate = ipcBridge.team.updateGuardrails?.invoke;
      if (invokeUpdate) {
        try {
          await invokeUpdate({ team_id: team.id, guardrails: normalized });
        } catch {
          // Older AionCore builds without PATCH /guardrails keep working with the local snapshot.
        }
      }
    },
    [policyBySlot, stored?.policiesByName, team.assistants, team.id]
  );

  const grantWriteAccess = useCallback(
    async (violation: ITeamPolicyViolationEvent): Promise<boolean> => {
      const invokeGrant = ipcBridge.team.grantSharedWrite?.invoke;
      if (!invokeGrant) return false;
      try {
        await invokeGrant({
          team_id: team.id,
          slot_id: violation.slot_id,
          paths: [violation.path],
        });
        setViolations((prev) => prev.filter((item) => item.id !== violation.id));
        return true;
      } catch {
        return false;
      }
    },
    [team.id]
  );

  const dismissViolation = useCallback((id: string) => {
    setViolations((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const dismissGuardrailAlert = useCallback((id: string) => {
    if (id.startsWith('local-')) dismissedLocalAlertsRef.current.add(id);
    setGuardrailAlerts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const dismissWatchdogAlert = useCallback((id: string) => {
    if (id.startsWith('local-')) dismissedLocalAlertsRef.current.add(id);
    setWatchdogAlerts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const alertLevelBySlot = useMemo(() => {
    const map = new Map<string, 'warning' | 'tripped'>();
    const elevate = (slotId: string | undefined, level: 'warning' | 'tripped') => {
      if (!slotId) return;
      if (map.get(slotId) === 'tripped') return;
      map.set(slotId, level);
    };
    // A recorded change by an expert is not an alert; only blocked writes mark the member.
    for (const v of violations) if (!v.allowed) elevate(v.slot_id, 'tripped');
    for (const a of guardrailAlerts) elevate(a.slot_id, a.level);
    for (const w of watchdogAlerts) {
      elevate(w.slot_id, 'tripped');
      elevate(w.peer_slot_id, 'warning');
    }
    return map;
  }, [guardrailAlerts, violations, watchdogAlerts]);

  return {
    guardrails,
    policyBySlot,
    violations,
    guardrailAlerts,
    watchdogAlerts,
    alertLevelBySlot,
    totalSessionTokens,
    updateGuardrails,
    grantWriteAccess,
    pauseSlot,
    dismissViolation,
    dismissGuardrailAlert,
    dismissWatchdogAlert,
  };
}
