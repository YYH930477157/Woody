/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Why a turn failed, in words for the user, and whether waiting can help. */

import type { Translate } from '../confirmation';
import { HiddenTurnError } from '../../hiddenTurn';

const CODE = 'USER_LLM_PROVIDER_';
/** The next request would fail as well, until the user changes something. */
const LASTING = new Set([
  'AUTH_FAILED',
  'AWS_SSO_EXPIRED',
  'BILLING_REQUIRED',
  'CONFIG_ERROR',
  'ENDPOINT_NOT_FOUND',
  'INVALID_TOOL_SCHEMA',
  'MODEL_NOT_FOUND',
  'PERMISSION_DENIED',
  'UNSUPPORTED_MODEL',
]);
/** The service is busy or away. A manual takes hours, so this must not end it at once. */
const PASSING = new Set(['GATEWAY_ERROR', 'NETWORK_ERROR', 'RATE_LIMITED', 'TIMEOUT']);

/** Fewer requests at a time can help; a network that is down is down for all of them. */
const CROWDED = new Set(['GATEWAY_ERROR', 'RATE_LIMITED', 'TIMEOUT']);

export type TurnFailure = { kind: 'lasting' | 'passing' | 'other'; message: string; crowded?: boolean };

export function failureOf(error: unknown, t: Translate): TurnFailure {
  if (error instanceof HiddenTurnError && error.reason === 'busy') return { kind: 'other', message: '' };
  const message = error instanceof Error ? error.message : String(error);
  const code = error instanceof HiddenTurnError ? error.code : '';
  const known = code.startsWith(CODE) ? code.slice(CODE.length) : '';
  const kind = LASTING.has(known) ? 'lasting' : PASSING.has(known) ? 'passing' : 'other';
  if (kind === 'other') return { kind, message };
  const part = kind === 'lasting' ? 'body' : 'title';
  return { kind, message: t(`conversation.agentError.codes.${code}.${part}`), crowded: CROWDED.has(known) };
}
