/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { isBackendHttpError } from '@/common/adapter/httpBridge';
import type { ITeamMailboxMessage } from '@/common/types/team/teamTypes';
import i18n from 'i18next';

/**
 * The dispatcher's business onboarding of a new team, held back while experts learn their
 * modules. Started together, the dispatcher spent one long turn reading the whole project while
 * every expert report queued behind it; after the experts it reads their completed cards instead.
 */
export type DeferredLeadOnboarding = {
  team_id: string;
  /** The dispatcher's slot when the team was created; the current lead is looked up before sending. */
  lead_slot_id: string;
  /** The onboarding request, already in the user's language. */
  message: string;
  /** The experts asked to learn, with the id of the message that asked them. */
  experts: Array<{ slot_id: string; name: string; message_id: string }>;
  created_at: number;
};

export type LeadOnboardingSnapshot = {
  records: Readonly<Record<string, DeferredLeadOnboarding>>;
  /** Per team: slots of the experts still learning at the last check (absent before the first). */
  learning: Readonly<Record<string, readonly string[]>>;
};

export type LeadOnboardingOutcome = 'sent' | 'waiting' | 'dropped' | 'failed';

const STORAGE_KEY = 'woody.team.deferredLeadOnboarding';
/** A record nobody acted on for this long belongs to a team that is gone or long past onboarding. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Onboarding happens right after team creation, so the kickoff messages are among the newest rows. */
const MAILBOX_LIMIT = 500;

const listeners = new Set<() => void>();
const inflight = new Map<string, Promise<LeadOnboardingOutcome>>();
let snapshot: LeadOnboardingSnapshot | undefined;

function readStorage(): Record<string, DeferredLeadOnboarding> {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, DeferredLeadOnboarding>;
    const now = Date.now();
    return Object.fromEntries(
      Object.entries(parsed ?? {}).filter(
        ([, record]) => record && Array.isArray(record.experts) && now - record.created_at < MAX_AGE_MS
      )
    );
  } catch {
    return {};
  }
}

function current(): LeadOnboardingSnapshot {
  snapshot ??= { records: readStorage(), learning: {} };
  return snapshot;
}

function publish(next: LeadOnboardingSnapshot, persist: boolean): void {
  snapshot = next;
  if (persist) {
    try {
      if (Object.keys(next.records).length) localStorage.setItem(STORAGE_KEY, JSON.stringify(next.records));
      else localStorage.removeItem(STORAGE_KEY);
    } catch (error) {
      console.warn('[leadOnboarding] could not save the deferred onboarding', error);
    }
  }
  listeners.forEach((listener) => listener());
}

/** Remembers a dispatcher onboarding to start once the experts are done. */
export function deferLeadOnboarding(record: DeferredLeadOnboarding): void {
  const state = current();
  publish({ ...state, records: { ...state.records, [record.team_id]: record } }, true);
}

/** Forgets a team's deferred onboarding (sent, or the team is gone). */
export function dropLeadOnboarding(team_id: string): void {
  const state = current();
  if (!(team_id in state.records) && !(team_id in state.learning)) return;
  const records = { ...state.records };
  const learning = { ...state.learning };
  delete records[team_id];
  delete learning[team_id];
  publish({ records, learning }, true);
}

function setLearning(team_id: string, slots: string[]): void {
  const state = current();
  const previous = state.learning[team_id];
  if (previous && previous.length === slots.length && previous.every((slot, index) => slot === slots[index])) return;
  publish({ ...state, learning: { ...state.learning, [team_id]: slots } }, false);
}

export function leadOnboardingSnapshot(): LeadOnboardingSnapshot {
  return current();
}

export function subscribeLeadOnboarding(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Slots of the experts whose onboarding turn has not ended. A member's mailbox rows are marked
 * read only when its turn ends (or the message is given up), so an unread kickoff message means
 * the expert is still at it; a missing one was withdrawn or is too old to matter.
 */
export function expertsStillLearning(record: DeferredLeadOnboarding, mailbox: ITeamMailboxMessage[]): string[] {
  const unread = new Set(mailbox.filter((message) => !message.read).map((message) => message.id));
  return record.experts.filter((expert) => unread.has(expert.message_id)).map((expert) => expert.slot_id);
}

function listNames(names: string[]): string {
  try {
    return new Intl.ListFormat(i18n.language || 'en-US', { type: 'conjunction' }).format(names);
  } catch {
    return names.join(', ');
  }
}

/** The request the dispatcher gets: the onboarding message plus where the experts stand. */
export function composeLeadOnboardingMessage(record: DeferredLeadOnboarding, learning: readonly string[]): string {
  const nameOf = (slots: (slot: string) => boolean) =>
    listNames(record.experts.filter((expert) => slots(expert.slot_id)).map((expert) => expert.name));
  const note = learning.length
    ? i18n.t('team.experts.leadOnboardEarly', { names: nameOf((slot) => learning.includes(slot)) })
    : i18n.t('team.experts.leadOnboardExpertsDone', { names: nameOf(() => true) });
  return `${record.message}\n\n${note}`;
}

async function currentLeadSlot(record: DeferredLeadOnboarding): Promise<string> {
  try {
    const team = await ipcBridge.team.get.invoke({ id: record.team_id });
    const lead = (team?.assistants ?? []).find((member) => member.role === 'leader');
    return lead?.slot_id ?? record.lead_slot_id;
  } catch {
    return record.lead_slot_id;
  }
}

const isTeamGone = (error: unknown): boolean => isBackendHttpError(error) && error.status === 404;

/**
 * Checks a team's deferred onboarding and asks the dispatcher once no expert is still learning,
 * or right away when `force` is set (the user chose not to wait).
 */
export async function advanceLeadOnboarding(team_id: string, force = false): Promise<LeadOnboardingOutcome> {
  const running = inflight.get(team_id);
  if (running) {
    const outcome = await running;
    // A background check was already running; the user's "start now" still has to go through.
    if (!force || outcome === 'sent' || outcome === 'dropped') return outcome;
    return advanceLeadOnboarding(team_id, force);
  }
  const run = runAdvance(team_id, force).finally(() => inflight.delete(team_id));
  inflight.set(team_id, run);
  return run;
}

async function runAdvance(team_id: string, force: boolean): Promise<LeadOnboardingOutcome> {
  const record = current().records[team_id];
  if (!record) return 'dropped';
  try {
    let learning: string[];
    try {
      const rows = await ipcBridge.team.listMailbox.invoke({ team_id, limit: MAILBOX_LIMIT });
      learning = expertsStillLearning(record, rows ?? []);
      setLearning(team_id, learning);
    } catch (error) {
      if (isTeamGone(error)) {
        dropLeadOnboarding(team_id);
        return 'dropped';
      }
      if (!force) return 'failed';
      learning = [...(current().learning[team_id] ?? record.experts.map((expert) => expert.slot_id))];
    }
    if (learning.length && !force) return 'waiting';
    if (force) {
      await ipcBridge.team.releaseOnboardingBarrier?.invoke({ team_id }).catch((): void => undefined);
    }

    const slot_id = await currentLeadSlot(record);
    const ack = await ipcBridge.team.sendMessageToAgent.invoke({
      team_id,
      slot_id,
      input: composeLeadOnboardingMessage(record, learning),
    });
    // The platform bridge returns provider errors as a sentinel object.
    if ((ack as unknown as { __bridgeError?: boolean })?.__bridgeError) return 'failed';
    dropLeadOnboarding(team_id);
    return 'sent';
  } catch (error) {
    if (isTeamGone(error)) {
      dropLeadOnboarding(team_id);
      return 'dropped';
    }
    console.warn('[leadOnboarding] could not start the dispatcher onboarding', error);
    return 'failed';
  }
}

/** Test hook: forget the in-memory state so the next read comes from storage again. */
export function resetLeadOnboardingForTests(): void {
  snapshot = undefined;
  inflight.clear();
  listeners.clear();
}
