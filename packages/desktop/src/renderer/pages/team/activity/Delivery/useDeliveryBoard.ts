/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import { ipcBridge } from '@/common';
import type { ModuleCardState } from '@/common/types/codebaseMemory/types';
import type {
  ITeamBatchState,
  ITeamMailboxMessage,
  ITeamPolicyViolationEvent,
  ITeamTaskItem,
  ITeamUserQuestion,
  TeamAssistant,
} from '@/common/types/team/teamTypes';
import { isElectronDesktop } from '@renderer/utils/platform';
import type { ActivitySortDirection } from '../activityTypes';
import {
  buildDeliveryItems,
  DELIVERY_STAGES,
  normalizeLookupKey,
  type DeliveryItem,
  type DeliveryStage,
} from './deliveryGrouping';

type Params = {
  teamId: string;
  workspace: string;
  tasks: ReadonlyArray<ITeamTaskItem>;
  messages: ReadonlyArray<ITeamMailboxMessage>;
  questions: ReadonlyArray<ITeamUserQuestion>;
  violations?: ReadonlyArray<ITeamPolicyViolationEvent>;
  assistants: ReadonlyArray<TeamAssistant>;
  colorOf: (slotId: string | undefined) => string;
  selectedMembers: ReadonlyArray<string>;
  sortDirection: ActivitySortDirection;
};

/**
 * Loads optional `.woody` module card states and Phase 3 Convoy batches for the team
 * and derives requirement-centric delivery cards bucketed by stage.
 */
export function useDeliveryBoard({
  teamId,
  workspace,
  tasks,
  messages,
  questions,
  violations,
  assistants,
  colorOf,
  selectedMembers,
  sortDirection,
}: Params): {
  items: DeliveryItem[];
  itemsByStage: ReadonlyMap<DeliveryStage, DeliveryItem[]>;
} {
  const [cardStateByName, setCardStateByName] = useState<ReadonlyMap<string, ModuleCardState>>(() => new Map());
  const [batches, setBatches] = useState<ITeamBatchState[]>([]);

  useEffect(() => {
    setBatches([]);
    const listBatches = ipcBridge.team?.listBatches?.invoke;
    let cancelled = false;
    if (listBatches && teamId) {
      void listBatches({ team_id: teamId })
        .then((rows) => {
          if (!cancelled && Array.isArray(rows)) setBatches(rows);
        })
        .catch((): void => undefined);
    }
    const onBatchChanged = ipcBridge.team?.batchChanged?.on;
    const unsub = onBatchChanged
      ? onBatchChanged((batch) => {
          if (batch.team_id !== teamId) return;
          setBatches((prev) => [batch, ...prev.filter((item) => item.id !== batch.id)]);
        })
      : undefined;
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, [teamId]);

  useEffect(() => {
    if (!workspace || !isElectronDesktop()) {
      setCardStateByName(new Map());
      return;
    }
    const expertsInvoke = ipcBridge.codebaseMemory?.experts?.invoke;
    const cardsInvoke = ipcBridge.codebaseMemory?.moduleCards?.invoke;
    if (!expertsInvoke || !cardsInvoke) return;

    let cancelled = false;
    void Promise.all([
      expertsInvoke({ repoPath: workspace }).catch((): undefined => undefined),
      cardsInvoke({ repoPath: workspace }).catch((): undefined => undefined),
    ]).then(([expertsState, moduleCards]) => {
      if (cancelled) return;
      const map = new Map<string, ModuleCardState>();
      const stateById = new Map<string, ModuleCardState>();
      for (const card of moduleCards?.experts ?? []) {
        stateById.set(card.id, card.state);
        map.set(normalizeLookupKey(card.id), card.state);
      }
      for (const expert of expertsState?.saved?.experts ?? []) {
        const state = stateById.get(expert.id);
        if (state) map.set(normalizeLookupKey(expert.name), state);
      }
      setCardStateByName(map);
    });

    return () => {
      cancelled = true;
    };
  }, [workspace]);

  const items = useMemo(
    () =>
      buildDeliveryItems({
        tasks,
        messages,
        questions,
        assistants,
        colorOf,
        cardStateByName,
        batches,
        violations,
        selectedMembers,
        sortDirection,
      }),
    [
      assistants,
      batches,
      cardStateByName,
      colorOf,
      messages,
      questions,
      selectedMembers,
      sortDirection,
      tasks,
      violations,
    ]
  );

  const itemsByStage = useMemo(() => {
    const map = new Map<DeliveryStage, DeliveryItem[]>();
    for (const stage of DELIVERY_STAGES) map.set(stage, []);
    for (const item of items) {
      map.get(item.stage)?.push(item);
    }
    return map;
  }, [items]);

  return { items, itemsByStage };
}
