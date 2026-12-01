/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useSyncExternalStore } from 'react';
import { ipcBridge } from '@/common';
import {
  advanceLeadOnboarding,
  dropLeadOnboarding,
  leadOnboardingSnapshot,
  subscribeLeadOnboarding,
  type LeadOnboardingSnapshot,
} from './leadOnboarding';

/** Fallback check interval; a kickoff message turning read normally triggers the check at once. */
const POLL_MS = 15_000;

/** The held-back dispatcher onboardings and how far their experts are. */
export function useLeadOnboardingSnapshot(): LeadOnboardingSnapshot {
  return useSyncExternalStore(subscribeLeadOnboarding, leadOnboardingSnapshot);
}

/**
 * Mounted once for the whole app: starts each held-back dispatcher onboarding as soon as its
 * experts are done, also while the team page is closed.
 */
export function useLeadOnboardingWatcher(): void {
  const { records } = useLeadOnboardingSnapshot();
  const teamIds = Object.keys(records).toSorted().join('\n');

  useEffect(() => {
    if (!teamIds) return;
    const ids = teamIds.split('\n');
    const check = (team_id: string) => {
      void advanceLeadOnboarding(team_id);
    };
    const checkAll = () => ids.forEach(check);
    checkAll();
    const timer = window.setInterval(checkAll, POLL_MS);
    const unsubscribers = [
      ipcBridge.team.mailboxChanged.on((event) => {
        if (event.change === 'created') return;
        const record = leadOnboardingSnapshot().records[event.team_id];
        if (record?.experts.some((expert) => expert.message_id === event.message.id)) check(event.team_id);
      }),
      ipcBridge.team.removed.on((event) => dropLeadOnboarding(event.team_id)),
      ipcBridge.realtime.reconnected.on(checkAll),
    ];
    return () => {
      window.clearInterval(timer);
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [teamIds]);
}
