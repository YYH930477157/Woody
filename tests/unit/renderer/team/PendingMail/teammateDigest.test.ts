/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, expect, it } from 'vitest';
import type { IMessageText, TMessage } from '@/common/chat/chatLib';
import { foldTeammateRuns, isTeammateBubble } from '@/renderer/pages/team/pendingMail/TeammateDigestContext';

const member = (id: string, sender: string): TMessage =>
  ({
    id,
    type: 'text',
    position: 'left',
    content: { content: id, teammateMessage: true, senderName: sender },
  }) as TMessage;
const system = (id: string): TMessage =>
  ({
    id,
    type: 'text',
    position: 'left',
    content: { content: '{}', teammateMessage: true, senderName: 'team_system' },
  }) as TMessage;
const user = (id: string): TMessage => ({ id, type: 'text', position: 'right', content: { content: id } }) as TMessage;
const reply = (id: string): TMessage => ({ id, type: 'text', position: 'left', content: { content: id } }) as TMessage;

const digestOf = (message: TMessage) => (message as IMessageText).content.teammateDigest;

describe('foldTeammateRuns', () => {
  it('folds consecutive member messages into the first, counting them and listing each sender once', () => {
    const folded = foldTeammateRuns([member('a', 'Alarm'), member('b', 'Profile'), member('c', 'Alarm')]);
    expect(folded.map((m) => m.id)).toEqual(['a']);
    expect(digestOf(folded[0])).toEqual({ senders: ['Alarm', 'Profile'], count: 3 });
  });

  it('starts a new run after a message the user can see', () => {
    const folded = foldTeammateRuns([member('a', 'Alarm'), reply('r'), member('b', 'Alarm'), user('u')]);
    expect(folded.map((m) => m.id)).toEqual(['a', 'r', 'b', 'u']);
    expect(digestOf(folded[2])).toEqual({ senders: ['Alarm'], count: 1 });
  });

  it('does not split a run on a hidden row', () => {
    const hidden = { ...reply('h'), hidden: true } as TMessage;
    const folded = foldTeammateRuns([member('a', 'Alarm'), hidden, member('b', 'Profile')]);
    expect(folded.map((m) => m.id)).toEqual(['a', 'h']);
    expect(digestOf(folded[0])?.count).toBe(2);
  });

  it('leaves team system notices and plain replies untouched', () => {
    const input = [system('s'), reply('r')];
    const folded = foldTeammateRuns(input);
    expect(folded).toEqual(input);
    expect(isTeammateBubble(input[0])).toBe(false);
  });

  it('returns an empty list unchanged', () => {
    expect(foldTeammateRuns([])).toEqual([]);
  });
});
