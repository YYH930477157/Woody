/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback } from 'react';
import useSWR from 'swr';
import { normalizeTeamGuardrails, resolveTeamDefaults, type TeamGuardrails } from '@/common/types/team/governance';
import { getClientBusinessSetting, setClientBusinessSetting } from '@/renderer/services/clientBusinessSettings';

/** SWR key shared by Settings → Team and the team creation dialog, so both see one value. */
export const TEAM_DEFAULTS_SWR_KEY = 'client-setting/team.defaults';

/** Reads the saved new-team defaults; a backend that cannot answer leaves the built-in ones. */
export async function loadTeamDefaults(): Promise<Required<TeamGuardrails>> {
  try {
    return resolveTeamDefaults(await getClientBusinessSetting('team.defaults'));
  } catch {
    return resolveTeamDefaults(undefined);
  }
}

export type TeamDefaultsState = {
  defaults: Required<TeamGuardrails>;
  loading: boolean;
  /** Saves the full set of defaults; rejects when the backend refuses, leaving the old value shown. */
  save: (next: TeamGuardrails) => Promise<void>;
};

/** The guardrails every new team starts with (Settings → AI Core → Team). */
export function useTeamDefaults(): TeamDefaultsState {
  const { data, isLoading, mutate } = useSWR(TEAM_DEFAULTS_SWR_KEY, loadTeamDefaults);

  const save = useCallback(
    async (next: TeamGuardrails) => {
      const normalized = normalizeTeamGuardrails(next);
      await setClientBusinessSetting('team.defaults', normalized);
      await mutate(resolveTeamDefaults(normalized), { revalidate: false });
    },
    [mutate]
  );

  return { defaults: data ?? resolveTeamDefaults(undefined), loading: isLoading, save };
}
