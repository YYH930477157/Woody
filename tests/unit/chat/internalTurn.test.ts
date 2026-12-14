/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { INTERNAL_TURN_MARKER, internalTurnMessageIds, markInternalPrompt } from '@/common/chat/chatLib';
import type { IMessageText, TMessage } from '@/common/chat/chatLib';
import { describe, expect, it } from 'vitest';

const textMessage = (
  id: string,
  position: 'left' | 'right' | 'center',
  content: string,
  hidden?: boolean
): IMessageText => ({
  id,
  msg_id: `msg-${id}`,
  conversation_id: 'conv-1',
  type: 'text',
  position,
  content: { content },
  ...(hidden !== undefined ? { hidden } : {}),
});

const tipsMessage = (id: string, content: string): TMessage => ({
  id,
  msg_id: `msg-${id}`,
  conversation_id: 'conv-1',
  type: 'tips',
  position: 'center',
  content: { content, type: 'info' },
});

const toolCallMessage = (id: string): TMessage => ({
  id,
  msg_id: `msg-${id}`,
  conversation_id: 'conv-1',
  type: 'tool_call',
  position: 'left',
  content: { call_id: id, name: 'read_file', args: {} },
});

describe('internalTurnMessageIds', () => {
  it('prepends the internal turn marker on its own line and handles an empty list', () => {
    expect(markInternalPrompt('draft')).toBe(`${INTERNAL_TURN_MARKER}\ndraft`);
    expect(internalTurnMessageIds([])).toEqual(new Set());
  });

  it('hides left, center, and tool messages after a marked hidden prompt until the next right message', () => {
    const messages: TMessage[] = [
      textMessage('before-a', 'left', 'earlier reply'),
      textMessage('internal-prompt', 'right', `  ${markInternalPrompt('draft commit')}`, true),
      toolCallMessage('internal-tool'),
      tipsMessage('internal-tip', 'working'),
      textMessage('internal-reply', 'left', '{"reason":"fix"}'),
      textMessage('u2', 'right', 'next user question'),
    ];

    expect(internalTurnMessageIds(messages)).toEqual(new Set(['internal-tool', 'internal-tip', 'internal-reply']));
  });

  it('does not hide replies to a hidden prompt without the internal marker (such as cron)', () => {
    const messages: TMessage[] = [
      textMessage('cron-prompt', 'right', 'Run scheduled summary', true),
      toolCallMessage('cron-tool'),
      textMessage('cron-reply', 'left', 'Daily summary report'),
    ];

    expect(internalTurnMessageIds(messages)).toEqual(new Set());
  });

  it('ends the internal turn at a visible user message so following replies stay visible', () => {
    const messages: TMessage[] = [
      textMessage('internal-prompt', 'right', markInternalPrompt('distill memory'), true),
      textMessage('internal-reply', 'left', '{"memories":[]}'),
      textMessage('user-msg', 'right', 'hello'),
      textMessage('user-reply', 'left', 'hi there'),
    ];

    expect(internalTurnMessageIds(messages)).toEqual(new Set(['internal-reply']));
  });

  it('ends the internal turn at an unmarked hidden prompt so the second turn replies stay visible', () => {
    const messages: TMessage[] = [
      textMessage('internal-prompt', 'right', markInternalPrompt('draft commit'), true),
      textMessage('internal-reply', 'left', '{"reason":"opt"}'),
      textMessage('cron-prompt', 'right', 'Scheduled check', true),
      textMessage('cron-reply', 'left', 'All systems healthy'),
    ];

    expect(internalTurnMessageIds(messages)).toEqual(new Set(['internal-reply']));
  });

  it('ignores a marked right message that is not hidden', () => {
    const messages: TMessage[] = [
      textMessage('visible-marked', 'right', markInternalPrompt('user pasted marker')),
      textMessage('reply', 'left', 'normal answer'),
    ];

    expect(internalTurnMessageIds(messages)).toEqual(new Set());
  });
});
