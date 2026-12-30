/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useSyncExternalStore } from 'react';

const dark = () => matchMedia('(prefers-color-scheme: dark)');

/** The main process tells the page which theme to prefer; Woody's styles want it as attributes. */
export function followTheme(): void {
  const query = dark();
  const apply = (): void => {
    const theme = query.matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    document.body.setAttribute('arco-theme', theme);
  };
  apply();
  query.addEventListener('change', apply);
}

const calm = () => matchMedia('(prefers-reduced-motion: reduce)');
const onCalm = (changed: () => void): (() => void) => {
  const query = calm();
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
};
/** The user wants as little movement as possible. */
export const useCalm = (): boolean => useSyncExternalStore(onCalm, () => calm().matches);
