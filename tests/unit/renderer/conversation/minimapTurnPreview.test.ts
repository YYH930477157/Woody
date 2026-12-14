/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { markInternalPrompt, type IMessageText } from '@/common/chat/chatLib';
import { buildTurnPreview } from '@renderer/pages/conversation/components/ConversationTitleMinimap/minimapUtils';
import { describe, expect, it } from 'vitest';

const text = (id: string, position: 'left' | 'right', content: string, hidden?: boolean): IMessageText => ({
  id,
  msg_id: `msg-${id}`,
  conversation_id: 'conv-1',
  type: 'text',
  position,
  content: { content },
  ...(hidden ? { hidden } : {}),
});

describe('buildTurnPreview', () => {
  it('leaves hidden prompts and internal-turn replies out of the turn list', () => {
    const turns = buildTurnPreview([
      text('u1', 'right', 'Fix the rate switch'),
      text('a1', 'left', 'Done'),
      text('h1', 'right', markInternalPrompt('Draft a concise commit message'), true),
      text('d1', 'left', '{"reason":"draft"}'),
      text('u2', 'right', 'Now check the display'),
      text('a2', 'left', 'Checked'),
    ]);

    expect(turns.map((turn) => turn.questionRaw)).toEqual(['Fix the rate switch', 'Now check the display']);
    expect(turns.map((turn) => turn.answerRaw)).toEqual(['Done', 'Checked']);
  });
});
