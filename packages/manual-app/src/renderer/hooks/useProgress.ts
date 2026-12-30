/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ManualDetail } from '@/common/types/todo/manualRun';
import { projectCalls } from '../../shared/calls';
import type { Progress } from '../../shared/types';

const RUNNING_MS = 1_000;
const IDLE_MS = 5_000;

export type Followed = {
  progress: Progress | null;
  /** The newest detail, which the main process only sends when it changed. */
  detail: ManualDetail | null;
  failed: boolean;
  refresh: () => Promise<void>;
};

/** How far the manual of a project is, asked for every second while it is written. */
export function useProgress(id: string): Followed {
  const [progress, setProgress] = useState<Progress | null>(null);
  const [detail, setDetail] = useState<ManualDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const known = useRef<string | undefined>(undefined);
  const asked = useRef(0);

  const refresh = useCallback(async () => {
    const turn = ++asked.current;
    try {
      const next = await projectCalls.progress.invoke({ id, known: known.current });
      // An answer that comes late must not put things back.
      if (turn !== asked.current) return;
      if (next.detail) {
        known.current = next.detail.stamp;
        setDetail(next.detail);
      } else if (!next.state?.run) {
        known.current = undefined;
        setDetail(null);
      }
      setProgress(next);
      setFailed(false);
    } catch (error) {
      if (turn !== asked.current) return;
      console.error('[ManualApp] the progress could not be read:', error);
      setFailed(true);
    }
  }, [id]);

  const running = progress?.state?.drive?.state === 'running';
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), running ? RUNNING_MS : IDLE_MS);
    return () => clearInterval(timer);
  }, [refresh, running]);

  return { progress, detail, failed, refresh };
}
