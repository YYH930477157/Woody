/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Answers for the user when a chat asks whether it may use a tool. The chats only read: looking at
 * files and handing in their work is allowed, and nothing that writes or runs something is. The
 * agent hears that it was refused and goes on without it.
 */

import type { Request } from '@process/services/memory/hiddenTurn';
import type { ManualConversations } from '@process/services/memory/manual/workbench/conversations';

type Confirmation = { call_id: string; command_type?: string; action?: string };

/** Reading and searching, and the tools of the manual, the only server the chats have. */
const ALLOWED = new Set(['info', 'mcp']);

export function guardedConversations(request: Request, conversations: ManualConversations): ManualConversations {
  /** Chats being answered at the moment. */
  const answering = new Set<string>();

  const answer = async (conversation_id: string): Promise<void> => {
    if (answering.has(conversation_id)) return;
    answering.add(conversation_id);
    try {
      const base = `/api/conversations/${encodeURIComponent(conversation_id)}/confirmations`;
      const asked = await request<Confirmation[]>('GET', base);
      await Promise.all(
        asked.map(({ call_id, command_type = '' }) => {
          const allowed = ALLOWED.has(command_type);
          return request('POST', `${base}/${encodeURIComponent(call_id)}/confirm`, {
            msg_id: call_id,
            data: { value: allowed ? 'proceed_always' : 'cancel' },
            // For the whole kind, so that not every single file is asked about.
            always_allow: allowed,
          });
        })
      );
    } finally {
      answering.delete(conversation_id);
    }
  };

  return {
    ...conversations,
    turn: (conversation_id, text) =>
      conversations.turn(conversation_id, text, (count) => {
        if (count === 0) return;
        // It is asked again within a second when this fails.
        answer(conversation_id).catch((error: unknown) => console.warn('[ManualApp] answering a chat failed:', error));
      }),
  };
}
