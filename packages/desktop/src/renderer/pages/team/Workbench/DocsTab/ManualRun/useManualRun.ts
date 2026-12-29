/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TFunction } from 'i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { ManualState } from '@/common/types/todo/manualRun';

export const MANUAL_K = 'team.workbench.docs.manualDrive';

const RUNNING_REFRESH_MS = 3_000;
/** The expert's own chat can work on the manual too. */
const IDLE_REFRESH_MS = 20_000;

/** The manual of a team's project, refreshed quickly while Woody works on it. */
export function useManualRun(team_id: string) {
  const { data, mutate } = useSWR<ManualState | null>(
    `manual-run/${team_id}`,
    () => ipcBridge.manualRun.state.invoke({ team_id }),
    { refreshInterval: (latest) => (latest?.drive?.state === 'running' ? RUNNING_REFRESH_MS : IDLE_REFRESH_MS) }
  );
  return { state: data ?? null, refresh: mutate };
}

const KNOWN = ['noExpert', 'noTools', 'running', 'noProject', 'notChecked', 'templateChanged', 'otherTemplate'];
const LIST_ERRORS = ['manual.noMainSheet', 'manual.noSuchSheet', 'unreadable'];

/** What to tell the user about a failed call; the main process sends manualRun.* keys. */
export function manualError(t: TFunction, error: unknown): string {
  const [key, ...details] = (error instanceof Error ? error.message : String(error)).split('\n');
  const name = key.replace(/^manualRun\./, '');
  if (name === 'workbook') return t(`${MANUAL_K}.errors.workbook`, { problems: details.slice(1).join(' ') });
  if (name === 'typeGone') return t(`${MANUAL_K}.errors.typeGone`, { types: details.join(' ') });
  if (LIST_ERRORS.includes(key)) return t(`${MANUAL_K}.errors.noList`);
  return t(`${MANUAL_K}.errors.${KNOWN.includes(name) ? name : 'failed'}`);
}
