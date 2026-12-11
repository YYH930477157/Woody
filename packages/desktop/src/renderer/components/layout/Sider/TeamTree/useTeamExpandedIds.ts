/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';

export const TEAM_EXPANDED_STORAGE_KEY = 'sider-team-expanded-ids';

const readStoredExpandedIds = (): string[] | null => {
  try {
    const raw = localStorage.getItem(TEAM_EXPANDED_STORAGE_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    return null;
  }
};

/**
 * Manages per-team sidebar tree expansion state persisted in localStorage.
 * When nothing is stored yet, only the current route's team is expanded.
 */
export function useTeamExpandedIds(activeTeamId: string | null) {
  const [storedIds, setStoredIds] = useState<string[] | null>(readStoredExpandedIds);

  useEffect(() => {
    if (storedIds === null) return;
    try {
      localStorage.setItem(TEAM_EXPANDED_STORAGE_KEY, JSON.stringify(storedIds));
    } catch {
      // Storage unavailable: keep in-memory expansion state only.
    }
  }, [storedIds]);

  const expandedIds = useMemo(
    () => new Set(storedIds ?? (activeTeamId ? [activeTeamId] : [])),
    [storedIds, activeTeamId]
  );

  const isTeamExpanded = useCallback((teamId: string) => expandedIds.has(teamId), [expandedIds]);

  const toggleTeamExpanded = useCallback(
    (teamId: string) => {
      setStoredIds((prev) => {
        const current = prev ?? (activeTeamId ? [activeTeamId] : []);
        return current.includes(teamId) ? current.filter((id) => id !== teamId) : [...current, teamId];
      });
    },
    [activeTeamId]
  );

  return {
    isTeamExpanded,
    toggleTeamExpanded,
  };
}
