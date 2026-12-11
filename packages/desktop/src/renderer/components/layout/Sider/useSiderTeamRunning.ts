import { ipcBridge } from '@/common';
import type {
  ITeamRunEvent,
  ITeamRunStateResponse,
  ITeamSlotWork,
  ITeamSlotWorkChangedEvent,
  TeamRunStatus,
  TTeam,
} from '@/common/types/team/teamTypes';
import { removeStack } from '@/renderer/utils/common';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const ACTIVE_RUN_STATUSES = new Set<TeamRunStatus>(['accepted', 'running', 'cancelling']);
const TERMINAL_RUN_STATUSES = new Set<TeamRunStatus>(['completed', 'cancelled', 'failed']);
const ACTIVE_SLOT_STATES = new Set<ITeamSlotWork['state']>(['queued', 'starting', 'running']);
const EMPTY_SLOT_WORK_MAP: ReadonlyMap<string, ITeamSlotWork> = new Map();

/**
 * A `running` event is idle when no work counters are pending and every bound
 * slot is idle. Backend run status can linger in `running` after a finish
 * signal is lost, so orphaned events/snapshots must not keep the spinner up.
 */
const isRunIdle = (event: ITeamRunEvent): boolean =>
  event.queued_intent_count === 0 &&
  event.starting_batch_count === 0 &&
  event.running_batch_count === 0 &&
  event.active_enqueue_lease_count === 0 &&
  event.slot_work.every((slot) => slot.state === 'idle');

const isActiveRun = (event: ITeamRunEvent): boolean =>
  ACTIVE_RUN_STATUSES.has(event.status) && !(event.status === 'running' && isRunIdle(event));

type ActiveRunIdsByTeam = Map<string, Set<string>>;
type SlotWorkByTeam = Map<string, Map<string, ITeamSlotWork>>;

type SiderTeamRunStore = {
  activeRunIdsByTeam: ActiveRunIdsByTeam;
  slotWorkByTeam: SlotWorkByTeam;
};

export type SiderTeamRunState = {
  isTeamRunning: (team_id: string) => boolean;
  getTeamSlotWork: (team_id: string) => ReadonlyMap<string, ITeamSlotWork>;
  getSlotWork: (team_id: string, slot_id: string) => ITeamSlotWork | undefined;
};

const addActiveRun = (runsByTeam: ActiveRunIdsByTeam, event: ITeamRunEvent): ActiveRunIdsByTeam => {
  const teamRuns = runsByTeam.get(event.team_id);
  if (teamRuns?.has(event.team_run_id)) return runsByTeam;

  const next = new Map(runsByTeam);
  next.set(event.team_id, new Set(teamRuns).add(event.team_run_id));
  return next;
};

const removeActiveRun = (runsByTeam: ActiveRunIdsByTeam, event: ITeamRunEvent): ActiveRunIdsByTeam => {
  const teamRuns = runsByTeam.get(event.team_id);
  if (!teamRuns?.has(event.team_run_id)) return runsByTeam;

  const next = new Map(runsByTeam);
  const remainingRuns = new Set(teamRuns);
  remainingRuns.delete(event.team_run_id);
  if (remainingRuns.size > 0) {
    next.set(event.team_id, remainingRuns);
  } else {
    next.delete(event.team_id);
  }
  return next;
};

const replaceActiveRun = (
  runsByTeam: ActiveRunIdsByTeam,
  team_id: string,
  activeRun: ITeamRunEvent | null
): ActiveRunIdsByTeam => {
  const activeRunId = activeRun && isActiveRun(activeRun) ? activeRun.team_run_id : null;
  const currentRuns = runsByTeam.get(team_id);

  if (!activeRunId) {
    if (!currentRuns) return runsByTeam;
    const next = new Map(runsByTeam);
    next.delete(team_id);
    return next;
  }

  if (currentRuns?.size === 1 && currentRuns.has(activeRunId)) return runsByTeam;
  const next = new Map(runsByTeam);
  next.set(team_id, new Set([activeRunId]));
  return next;
};

const applyRunEventSlotWork = (
  slotWorkByTeam: SlotWorkByTeam,
  event: ITeamRunEvent,
  isTerminal: boolean,
  hasRemainingActiveRuns: boolean
): SlotWorkByTeam => {
  const incomingSlots = event.slot_work ?? [];
  const prevTeamMap = slotWorkByTeam.get(event.team_id);
  if (!isTerminal && incomingSlots.length === 0) return slotWorkByTeam;
  if (isTerminal && incomingSlots.length === 0 && !prevTeamMap) return slotWorkByTeam;

  const nextTeamMap = new Map(prevTeamMap);
  const incomingIds = new Set<string>();
  for (const slot of incomingSlots) {
    nextTeamMap.set(slot.slot_id, slot);
    incomingIds.add(slot.slot_id);
  }

  if (isTerminal) {
    for (const [slotId, existing] of nextTeamMap.entries()) {
      if (incomingIds.has(slotId)) continue;
      if (
        ACTIVE_SLOT_STATES.has(existing.state) &&
        (existing.team_run_id === event.team_run_id || !hasRemainingActiveRuns)
      ) {
        nextTeamMap.delete(slotId);
      }
    }
  }

  if (nextTeamMap.size === 0) {
    if (!prevTeamMap) return slotWorkByTeam;
    const next = new Map(slotWorkByTeam);
    next.delete(event.team_id);
    return next;
  }

  const next = new Map(slotWorkByTeam);
  next.set(event.team_id, nextTeamMap);
  return next;
};

const replaceTeamSlotWork = (
  slotWorkByTeam: SlotWorkByTeam,
  team_id: string,
  snapshot: ITeamRunStateResponse
): SlotWorkByTeam => {
  const nextTeamMap = new Map<string, ITeamSlotWork>();
  // Apply active_run.slot_work first when top-level slot_work is omitted or empty,
  // then overlay snapshot.slot_work as the authoritative per-slot state.
  for (const slot of snapshot.active_run?.slot_work ?? []) {
    nextTeamMap.set(slot.slot_id, slot);
  }
  for (const slot of snapshot.slot_work ?? []) {
    nextTeamMap.set(slot.slot_id, slot);
  }

  if (nextTeamMap.size === 0) {
    if (!slotWorkByTeam.has(team_id)) return slotWorkByTeam;
    const next = new Map(slotWorkByTeam);
    next.delete(team_id);
    return next;
  }

  const next = new Map(slotWorkByTeam);
  next.set(team_id, nextTeamMap);
  return next;
};

const applyRunEventToStore = (current: SiderTeamRunStore, event: ITeamRunEvent): SiderTeamRunStore => {
  const isKnownActive = ACTIVE_RUN_STATUSES.has(event.status);
  const isTerminal = TERMINAL_RUN_STATUSES.has(event.status);
  if (!isKnownActive && !isTerminal) return current;

  let nextActiveRuns = current.activeRunIdsByTeam;
  if (isActiveRun(event)) {
    nextActiveRuns = addActiveRun(current.activeRunIdsByTeam, event);
  } else if (isTerminal) {
    nextActiveRuns = removeActiveRun(current.activeRunIdsByTeam, event);
  }

  const hasRemainingActiveRuns = (nextActiveRuns.get(event.team_id)?.size ?? 0) > 0;
  const nextSlotWork = applyRunEventSlotWork(current.slotWorkByTeam, event, isTerminal, hasRemainingActiveRuns);

  if (nextActiveRuns === current.activeRunIdsByTeam && nextSlotWork === current.slotWorkByTeam) {
    return current;
  }

  return {
    activeRunIdsByTeam: nextActiveRuns,
    slotWorkByTeam: nextSlotWork,
  };
};

const applySnapshotToStore = (
  current: SiderTeamRunStore,
  team_id: string,
  snapshot: ITeamRunStateResponse
): SiderTeamRunStore => {
  const nextActiveRuns = replaceActiveRun(current.activeRunIdsByTeam, team_id, snapshot.active_run);
  const nextSlotWork = replaceTeamSlotWork(current.slotWorkByTeam, team_id, snapshot);
  if (nextActiveRuns === current.activeRunIdsByTeam && nextSlotWork === current.slotWorkByTeam) {
    return current;
  }
  return {
    activeRunIdsByTeam: nextActiveRuns,
    slotWorkByTeam: nextSlotWork,
  };
};

const applySlotWorkChangedToStore = (
  current: SiderTeamRunStore,
  event: ITeamSlotWorkChangedEvent
): SiderTeamRunStore => {
  const nextTeamMap = new Map(current.slotWorkByTeam.get(event.team_id));
  nextTeamMap.set(event.slot_work.slot_id, event.slot_work);
  const nextSlotWork = new Map(current.slotWorkByTeam);
  nextSlotWork.set(event.team_id, nextTeamMap);
  return {
    activeRunIdsByTeam: current.activeRunIdsByTeam,
    slotWorkByTeam: nextSlotWork,
  };
};

/**
 * Tracks both team-level running status and per-member slot work from a single
 * set of run-event subscriptions and authoritative snapshots.
 *
 * Run events provide immediate updates. Authoritative snapshots on team-list
 * load and WebSocket reconnect recover state when lifecycle events were missed.
 *
 * A `running` event or snapshot whose counters are all zero and whose slots
 * are all idle is treated as not running: it is an orphaned backend state
 * (the finish signal was lost) and must not resurrect the sidebar spinner.
 */
export function useSiderTeamRunState(teams: TTeam[]): SiderTeamRunState {
  const teamSignature = teams
    .map((team) => team.id)
    .toSorted()
    .join('|');
  const knownTeamIdsRef = useRef(new Set<string>());
  const mountedRef = useRef(false);
  const eventVersionByTeamRef = useRef(new Map<string, number>());
  const nextRequestSequenceRef = useRef(0);
  const requestSequenceByTeamRef = useRef(new Map<string, number>());
  const [store, setStore] = useState<SiderTeamRunStore>(() => ({
    activeRunIdsByTeam: new Map(),
    slotWorkByTeam: new Map(),
  }));

  knownTeamIdsRef.current = new Set(teams.map((team) => team.id));

  const reconcileTeam = useCallback(async function reconcile(team_id: string): Promise<void> {
    const requestSequence = ++nextRequestSequenceRef.current;
    requestSequenceByTeamRef.current.set(team_id, requestSequence);
    const eventVersion = eventVersionByTeamRef.current.get(team_id) ?? 0;

    try {
      const snapshot = await ipcBridge.team.getRunState.invoke({ team_id });
      if (
        !mountedRef.current ||
        !knownTeamIdsRef.current.has(team_id) ||
        requestSequenceByTeamRef.current.get(team_id) !== requestSequence
      ) {
        return;
      }

      if ((eventVersionByTeamRef.current.get(team_id) ?? 0) !== eventVersion) {
        // A live event made this snapshot stale. Only the latest request reaches
        // this branch, so reconciliation retries serially without duplicate fan-out.
        void reconcile(team_id);
        return;
      }

      setStore((current) => applySnapshotToStore(current, team_id, snapshot));
    } catch {
      // Keep the event-derived state when the authoritative snapshot is unavailable.
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const applyRunEvent = (event: ITeamRunEvent) => {
      if (!mountedRef.current || !knownTeamIdsRef.current.has(event.team_id)) return;
      eventVersionByTeamRef.current.set(event.team_id, (eventVersionByTeamRef.current.get(event.team_id) ?? 0) + 1);
      setStore((current) => applyRunEventToStore(current, event));
    };

    const applySlotWorkChanged = (event: ITeamSlotWorkChangedEvent) => {
      if (!mountedRef.current || !knownTeamIdsRef.current.has(event.team_id)) return;
      eventVersionByTeamRef.current.set(event.team_id, (eventVersionByTeamRef.current.get(event.team_id) ?? 0) + 1);
      setStore((current) => applySlotWorkChangedToStore(current, event));
    };

    const unsubscribes: Array<() => void> = [
      ipcBridge.team.runAccepted.on(applyRunEvent),
      ipcBridge.team.runStarted.on(applyRunEvent),
      ipcBridge.team.runUpdated.on(applyRunEvent),
      ipcBridge.team.runCompleted.on(applyRunEvent),
      ipcBridge.team.runCancelled.on(applyRunEvent),
      ipcBridge.team.runFailed.on(applyRunEvent),
      ipcBridge.realtime.reconnected.on(() => {
        for (const team_id of knownTeamIdsRef.current) {
          void reconcileTeam(team_id);
        }
      }),
    ];
    if (ipcBridge.team.slotWorkChanged?.on) {
      unsubscribes.push(ipcBridge.team.slotWorkChanged.on(applySlotWorkChanged));
    }

    return removeStack(...unsubscribes);
  }, [reconcileTeam]);

  useEffect(() => {
    const knownTeamIds = knownTeamIdsRef.current;
    for (const team_id of eventVersionByTeamRef.current.keys()) {
      if (!knownTeamIds.has(team_id)) eventVersionByTeamRef.current.delete(team_id);
    }
    for (const team_id of requestSequenceByTeamRef.current.keys()) {
      if (!knownTeamIds.has(team_id)) requestSequenceByTeamRef.current.delete(team_id);
    }

    setStore((current) => {
      const removedActiveTeamIds = Array.from(current.activeRunIdsByTeam.keys()).filter(
        (team_id) => !knownTeamIds.has(team_id)
      );
      const removedSlotTeamIds = Array.from(current.slotWorkByTeam.keys()).filter(
        (team_id) => !knownTeamIds.has(team_id)
      );
      if (removedActiveTeamIds.length === 0 && removedSlotTeamIds.length === 0) return current;

      const nextActiveRuns =
        removedActiveTeamIds.length > 0 ? new Map(current.activeRunIdsByTeam) : current.activeRunIdsByTeam;
      removedActiveTeamIds.forEach((team_id) => nextActiveRuns.delete(team_id));

      const nextSlotWork = removedSlotTeamIds.length > 0 ? new Map(current.slotWorkByTeam) : current.slotWorkByTeam;
      removedSlotTeamIds.forEach((team_id) => nextSlotWork.delete(team_id));

      return {
        activeRunIdsByTeam: nextActiveRuns,
        slotWorkByTeam: nextSlotWork,
      };
    });

    for (const team_id of knownTeamIds) {
      void reconcileTeam(team_id);
    }
  }, [reconcileTeam, teamSignature]);

  const isTeamRunning = useCallback(
    (team_id: string) => (store.activeRunIdsByTeam.get(team_id)?.size ?? 0) > 0,
    [store.activeRunIdsByTeam]
  );

  const getTeamSlotWork = useCallback(
    (team_id: string): ReadonlyMap<string, ITeamSlotWork> => store.slotWorkByTeam.get(team_id) ?? EMPTY_SLOT_WORK_MAP,
    [store.slotWorkByTeam]
  );

  const getSlotWork = useCallback(
    (team_id: string, slot_id: string): ITeamSlotWork | undefined => store.slotWorkByTeam.get(team_id)?.get(slot_id),
    [store.slotWorkByTeam]
  );

  return useMemo(
    () => ({
      isTeamRunning,
      getTeamSlotWork,
      getSlotWork,
    }),
    [isTeamRunning, getTeamSlotWork, getSlotWork]
  );
}

/**
 * Tracks whether each sidebar team has active work.
 */
export function useSiderTeamRunning(teams: TTeam[]): (team_id: string) => boolean {
  return useSiderTeamRunState(teams).isTeamRunning;
}
