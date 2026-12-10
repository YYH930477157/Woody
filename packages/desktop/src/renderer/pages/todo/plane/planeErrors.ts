/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlaneErrorCode } from '@/common/types/todo/planeTypes';

const PLANE_ERROR_CODES: readonly PlaneErrorCode[] = [
  'INVALID_URL',
  'NO_TOKEN',
  'AUTH',
  'FORBIDDEN',
  'NOT_FOUND',
  'RATE_LIMIT',
  'NETWORK',
  'HTTP',
  'UNAVAILABLE',
  'NOT_CONFIGURED',
];

/** The i18n key for a failed Plane call, read from its PLANE_<CODE> message. */
export function planeErrorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const code = message.match(/\bPLANE_([A-Z_]+)\b/)?.[1];
  return code && (PLANE_ERROR_CODES as readonly string[]).includes(code)
    ? `todo.plane.errors.${code}`
    : 'todo.plane.errors.generic';
}
