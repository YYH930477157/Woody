/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';
import { explainOutcome, outcomeText } from '@renderer/pages/conversation/SourceControl/Workbench/operationOutcome';

const t = ((key: string) => key) as unknown as TFunction;

describe('operationOutcome', () => {
  it.each(['autoStashKept', 'staleLease', 'pushRejected'] as const)(
    'explains %s while preserving Git output details',
    (reason) => {
      const outcome = { state: 'error' as const, reason, output: 'raw git stderr' };

      expect(explainOutcome(outcome, t)).toEqual({
        summary: `conversation.gitWorkbench.operations.reasons.${reason}`,
        details: 'raw git stderr',
      });
      expect(outcomeText(outcome, t)).toBe(`conversation.gitWorkbench.operations.reasons.${reason}\nraw git stderr`);
    }
  );

  it('drops raw details for explained reasons not marked to keep output', () => {
    const outcome = { state: 'blocked' as const, reason: 'refChanged', output: 'raw output' };

    expect(explainOutcome(outcome, t)).toEqual({
      summary: 'conversation.gitWorkbench.operations.reasons.refChanged',
      details: '',
    });
    expect(outcomeText(outcome, t)).toBe('conversation.gitWorkbench.operations.reasons.refChanged');
  });

  it('falls back to raw output or generic outcome state when reason is missing or unknown', () => {
    expect(outcomeText({ state: 'error', reason: 'unrecognized', output: 'fatal: boom' }, t)).toBe('fatal: boom');
    expect(outcomeText({ state: 'error', output: '' }, t)).toBe('conversation.gitWorkbench.operations.outcomes.error');
  });
});
