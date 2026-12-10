/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { ipcBridge } from '@/common';
import type { NightDutyStatus } from '@/common/types/todo/nightDuty';

/** How often a running night is read again. */
const RUNNING_REFRESH_MS = 30_000;

/** The team's night duty: the running night, the last report and whether a night can start. */
export function useNightDuty(team_id: string) {
  const [status, setStatus] = useState<NightDutyStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const current = useRef(team_id);
  current.current = team_id;

  const refresh = useCallback(async () => {
    try {
      const next = await ipcBridge.workbench.night.status.invoke({ team_id });
      if (current.current === team_id) {
        setStatus(next);
        setError(null);
      }
    } catch (failure) {
      if (current.current === team_id) setError(failure);
    } finally {
      if (current.current === team_id) setLoading(false);
    }
  }, [team_id]);

  useEffect(() => {
    setLoading(true);
    setStatus(null);
    void refresh();
  }, [refresh]);

  const running = Boolean(status?.running);
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(() => void refresh(), RUNNING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [running, refresh]);

  return { status, loading, error, refresh };
}
