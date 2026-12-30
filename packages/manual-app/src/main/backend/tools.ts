/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The tools the writing chats get: Woody's todo tool server, with nothing but the two for manuals. */

import fs from 'node:fs';
import { TODO_MCP_NAME } from '@/common/config/constants';
import type { Request } from '@process/services/memory/hiddenTurn';

const MANUAL_TOOLS = 'manual_run,doc_standard';

type Server = { id: string; name: string };

/** Tells AionCore where the tool server is, which changes with every place the program is installed at. */
export async function offerTools(request: Request, entry: string, program: string): Promise<string> {
  if (!fs.existsSync(entry)) throw new Error('manualRun.noTools');
  // The program itself runs the script, so that no Node.js has to be installed.
  const config = {
    command: program,
    args: [entry],
    env: { ELECTRON_RUN_AS_NODE: '1', AIONUI_TODO_TOOLS: MANUAL_TOOLS },
  };
  await request('POST', '/api/mcp/servers/import', {
    servers: [
      {
        name: TODO_MCP_NAME,
        description: 'Hands out the pieces of a user manual and takes them back.',
        enabled: true,
        builtin: false,
        transport: { type: 'stdio', ...config },
        original_json: JSON.stringify({ mcpServers: { [TODO_MCP_NAME]: config } }),
      },
    ],
  });
  const server = (await request<Server[]>('GET', '/api/mcp/servers')).find(({ name }) => name === TODO_MCP_NAME);
  if (!server) throw new Error('manualRun.noTools');
  return server.id;
}
