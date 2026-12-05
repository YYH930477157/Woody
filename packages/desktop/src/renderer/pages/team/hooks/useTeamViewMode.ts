/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useState } from 'react';

/**
 * 团队协作视图模式 —— 团队整体属性，按团队记忆（localStorage）。
 * - overview：总览（默认）：等你处理的事、按阶段的需求卡片、成员动态。
 * - single：全屏显示当前选中的成员对话。
 * - board：只读的「消息 & 任务」详细消息视图。
 */
export type TeamViewMode = 'overview' | 'single' | 'board';

const storageKey = (team_id: string): string => `team-view-mode-${team_id}`;

const readViewMode = (team_id: string): TeamViewMode => {
  try {
    const stored = localStorage.getItem(storageKey(team_id));
    if (stored === 'single') return 'single';
    if (stored === 'board' || stored === 'flow') return 'board'; // migrate legacy 'flow'
    // The side-by-side 'parallel' view was replaced by the overview.
    return 'overview';
  } catch {
    return 'overview';
  }
};

export function useTeamViewMode(team_id: string): [TeamViewMode, (mode: TeamViewMode) => void] {
  const [viewMode, setViewModeState] = useState<TeamViewMode>(() => readViewMode(team_id));

  const setViewMode = useCallback(
    (mode: TeamViewMode) => {
      setViewModeState(mode);
      try {
        localStorage.setItem(storageKey(team_id), mode);
      } catch {
        // storage unavailable — 视图仍在内存生效
      }
    },
    [team_id]
  );

  return [viewMode, setViewMode];
}
