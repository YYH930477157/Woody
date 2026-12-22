/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';

/** Remember display preferences without persisting source text or selections. */
export function useDiffPreference<T extends string | number | boolean>(
  name: string,
  fallback: T,
  valid: (value: T) => boolean = () => true
) {
  const key = `gitDiff.display.${name}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as T;
      if (typeof saved === typeof fallback && valid(saved)) return saved;
    } catch {
      /* Storage is optional. */
    }
    return fallback;
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* Storage is optional. */
    }
  }, [key, value]);
  return [value, setValue] as const;
}
