/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TFunction } from 'i18next';
import { manualError } from '@renderer/pages/team/Workbench/DocsTab/ManualRun/useManualRun';

/** What to tell the user about a failed call: the main process sends keys where it knows the reason. */
export function appError(t: TFunction, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const key = `manualApp.errors.${message.replace(/^manualRun\./, '')}`;
  // A sentence of a service is no key, and i18next would take its full stops for one.
  const own = /^[\w.]+$/.test(message) ? t(key, { defaultValue: '' }) : '';
  return own || manualError(t, error);
}
