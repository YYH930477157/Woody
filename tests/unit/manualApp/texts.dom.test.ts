/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { speak, startTexts } from '../../../packages/manual-app/src/renderer/texts';

describe('the name of the window', () => {
  it('is that of the program, in the language chosen', async () => {
    await startTexts('zh-CN');
    expect([document.title, document.documentElement.lang]).toEqual(['Woody 手册', 'zh-CN']);

    await speak('en-US');
    expect(document.title).not.toMatch(/^Woody$|手册|manualApp/);
    expect(document.documentElement.lang).toBe('en-US');
  });
});
