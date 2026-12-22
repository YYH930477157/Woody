/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The chats that write a manual. Each starts with a fresh context and works like the team's
 * documentation expert: the same model, permission mode, tools and folders, nothing beyond them.
 */

import { fromBackendTeam } from '@/common/adapter/teamMapper';
import { TODO_MCP_NAME } from '@/common/config/constants';
import { DOC_EXPERT_ID } from '@/common/types/todo/docStandards';
import { startHiddenTurn, type HiddenTurn, type Request } from '../../hiddenTurn';

export type ManualConversations = {
  /** Opens a chat for a piece of work and answers its id. */
  open(team_id: string, name: string): Promise<string>;
  /** Sends a message and waits for the end of the turn; hears of tools that wait for the user's approval. */
  turn(conversation_id: string, text: string, onConfirmations?: (count: number) => void): HiddenTurn;
  /** Puts a finished chat away, unless something still runs there; it stays in the archive. */
  archive(conversation_id: string): Promise<void>;
};

type ExpertChat = {
  model?: unknown;
  extra?: {
    workspace?: string;
    session_mode?: string;
    session_files?: unknown;
    mcp_servers?: string[];
  };
};
type Server = { id: string; name: string; enabled?: boolean };

/** A piece is 40 rows at most; a turn that takes longer hangs. */
const TURN_TIMEOUT_MS = 60 * 60_000;

export function createManualConversations(
  request: Request,
  clock: { wait: (ms: number) => Promise<void>; now: () => number }
): ManualConversations {
  return {
    open: async (team_id, name) => {
      const team = fromBackendTeam(await request<unknown>('GET', `/api/teams/${encodeURIComponent(team_id)}`));
      const expert = team.assistants.find((member) => member.assistant_id === DOC_EXPERT_ID);
      if (!expert?.conversation_id) throw new Error('manualRun.noExpert');
      const [chat, servers] = await Promise.all([
        request<ExpertChat>('GET', `/api/conversations/${encodeURIComponent(expert.conversation_id)}`),
        request<Server[]>('GET', '/api/mcp/servers'),
      ]);
      const { extra = {}, model } = chat;
      const usable = servers.filter((server) => server.enabled !== false);
      // manual_run is one of the todo tools.
      if (!usable.some((server) => server.name === TODO_MCP_NAME)) throw new Error('manualRun.noTools');
      // The team's write guard does not reach these chats: a member that may not write has to ask here.
      const readonly = expert.write_policy?.mode === 'readonly' && team.guardrails?.enforce_write_scope !== false;
      const permission = readonly ? 'default' : (extra.session_mode ?? team.session_mode);
      const names = new Set([...(extra.mcp_servers ?? []), TODO_MCP_NAME]);
      const created = await request<{ id: string }>('POST', '/api/conversations', {
        name,
        ...(model ? { model } : {}),
        assistant: {
          id: DOC_EXPERT_ID,
          conversation_overrides: {
            ...(permission ? { permission } : {}),
            mcp_ids: usable.filter((server) => names.has(server.name)).map((server) => server.id),
          },
        },
        extra: {
          workspace: team.workspace,
          custom_workspace: true,
          ...(extra.session_files ? { session_files: extra.session_files } : {}),
        },
      });
      return created.id;
    },
    turn: (conversation_id, text, onConfirmations) =>
      startHiddenTurn(request, conversation_id, text, {
        ...clock,
        timeoutMs: TURN_TIMEOUT_MS,
        visible: true,
        onConfirmations,
      }),
    archive: async (conversation_id) => {
      const chat = await request<{ runtime?: { is_processing?: boolean } }>(
        'GET',
        `/api/conversations/${encodeURIComponent(conversation_id)}`
      );
      // The user wrote there and the agent still answers them.
      if (chat.runtime?.is_processing) return;
      await request('POST', `/api/sidebar/conversation/${encodeURIComponent(conversation_id)}/archive`);
    },
  };
}
