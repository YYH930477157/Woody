/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The todo MCP's line to the main process, for what only the main process can do: read a Plane
 * work item with the saved API token, which never leaves this process, and describe a workbench
 * (its folders, code team and todos) or list every workbench's names for an email scan, which
 * needs the backend's teams; it also hands the
 * documentation expert the user's document standards, kept in the app's data folder, and searches,
 * reads and adds to the document library of the agent's project. A local HTTP endpoint with
 * a per-start secret; aioncore inherits the address and secret at spawn and passes them to the todo
 * MCP it starts, so it must start before the backend (see index.ts). The handlers are set later,
 * when the todo bridge has its Plane service; until then requests get "not ready".
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import { z } from 'zod';
import { DOC_STANDARD_KINDS } from '@/common/types/todo/docStandards';
import type { DocLibraryToolRequest } from '@process/services/memory/docLibrary';
import type { ManualRequest } from '@process/services/memory/manual';
import type { PlaneItemQuery } from './plane/details';
import type { WorkbenchQuery } from './workbenchInfo';

export const TODO_RPC_PATH = '/todo';
const MAX_BODY_BYTES = 8192;
/** A chapter of a manual or the answers for forty table rows come in one call. */
const MANUAL_MAX_BODY_BYTES = 1024 * 1024;
/** Three chats may hand in work on a manual at once, beside what the other agents ask. */
const MAX_ACTIVE = 8;

const planeItemSchema = z
  .object({
    action: z.literal('plane_item'),
    todo_id: z.string().trim().min(1).max(128).optional(),
    identifier: z.string().trim().min(1).max(64).optional(),
    url: z.string().trim().min(1).max(2048).optional(),
    images: z.boolean().optional(),
  })
  .strict()
  .refine((input) => Boolean(input.todo_id || input.identifier || input.url), 'todo.planeItemTarget');

const workbenchSchema = z
  .object({
    action: z.literal('workbench'),
    /** The agent's workspace, sent by the todo MCP. */
    workspace: z.string().trim().min(1).max(1024).optional(),
    name: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

const workbenchDirectorySchema = z.object({ action: z.literal('workbench_directory') }).strict();

const docStandardSchema = z
  .object({
    action: z.literal('doc_standard'),
    kind: z.enum(DOC_STANDARD_KINDS),
  })
  .strict();

const docLibrarySchema = z
  .object({
    action: z.literal('doc_library'),
    op: z.enum(['search', 'read', 'add', 'list']),
    /** The agent's workspace, sent by the todo MCP. */
    workspace: z.string().trim().min(1).max(1024).optional(),
    query: z.string().trim().min(1).max(2000).optional(),
    k: z.number().int().min(1).max(20).optional(),
    doc: z.string().trim().min(1).max(400).optional(),
    chunk: z.number().int().min(0).optional(),
    around: z.number().int().min(0).max(5).optional(),
    section: z.string().trim().min(1).max(400).optional(),
    path: z.string().trim().min(1).max(1024).optional(),
  })
  .strict();

const manualRunSchema = z
  .object({
    action: z.literal('manual_run'),
    op: z.enum(['write', 'survey', 'start', 'next', 'submit', 'decide', 'update', 'status']),
    /** The agent's workspace, sent by the todo MCP. */
    workspace: z.string().trim().min(1).max(1024).optional(),
    list: z.string().trim().min(1).max(1024).optional(),
    sheet: z.string().trim().min(1).max(200).optional(),
    unit: z.string().trim().min(1).max(40).optional(),
    data: z.unknown().optional(),
    file: z.string().trim().min(1).max(1024).optional(),
    restart: z.boolean().optional(),
  })
  .strict();

type Action = 'plane_item' | 'workbench' | 'workbench_directory' | 'doc_standard' | 'doc_library' | 'manual_run';

const INVALID: Record<Action, string> = {
  plane_item: 'Give the todo id (from todo_list), the readable id such as METER-12, or the Plane page link.',
  workbench: 'Give the workbench name, or nothing to use your workspace.',
  workbench_directory: 'Send no other fields.',
  doc_standard: 'Give kind: manual (user manual), the only document with a standard.',
  doc_library:
    'Give op: search (with query, optional k up to 20), read (with doc, and chunk with around, or section), add (with path) or list.',
  manual_run:
    'Give op: write (Woody has the whole manual written), survey, start (with data, and list when there is a requirement list), next, submit (with unit and data), decide (with file), update (with list when there is one, optional data) or status.',
};

const SCHEMAS = {
  plane_item: planeItemSchema,
  workbench: workbenchSchema,
  workbench_directory: workbenchDirectorySchema,
  doc_standard: docStandardSchema,
  doc_library: docLibrarySchema,
  manual_run: manualRunSchema,
};

const ACTIONS: ReadonlySet<string> = new Set<Action>([
  'plane_item',
  'workbench',
  'workbench_directory',
  'doc_standard',
  'doc_library',
  'manual_run',
]);
const actionOf = (value: unknown): Action =>
  typeof value === 'string' && ACTIONS.has(value) ? (value as Action) : 'plane_item';

/** What the agent reads: the text, and whether it is an error. */
export type TodoAgentReply = { text: string; error?: boolean };

export type TodoAgentHandlers = {
  planeItem: (query: PlaneItemQuery) => Promise<TodoAgentReply>;
  workbench: (query: WorkbenchQuery) => Promise<TodoAgentReply>;
  /** Every workbench's names, for the email scan; empty text when there is none. */
  workbenchDirectory: () => Promise<TodoAgentReply>;
  /** The user's document standard for the user manual. */
  docStandard: () => Promise<TodoAgentReply>;
  /** Search, read, add to or list the document library of the agent's project. */
  docLibrary: (request: DocLibraryToolRequest) => Promise<TodoAgentReply>;
  /** The next piece of a user manual, or what the agent hands in for it. */
  manualRun: (workspace: string | undefined, request: ManualRequest) => Promise<TodoAgentReply>;
};

let handlers: TodoAgentHandlers | undefined;

/** Set by the todo bridge once its Plane service exists. */
export function setTodoAgentHandlers(next: TodoAgentHandlers | undefined): void {
  handlers = next;
}

const send = (response: ServerResponse, status: number, body: unknown): void => {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(body));
};

/** Start the endpoint on a free local port; `getHandlers` is read on every request. */
export async function startTodoAgentRpc(getHandlers: () => TodoAgentHandlers | undefined = () => handlers) {
  const token = randomBytes(32).toString('hex');
  let active = 0;
  const server = createServer((request, response) => {
    const supplied = Buffer.from(request.headers.authorization || '');
    const expected = Buffer.from(`Bearer ${token}`);
    if (
      request.method !== 'POST' ||
      request.url !== TODO_RPC_PATH ||
      // Browsers send an Origin; the todo MCP does not.
      request.headers.origin ||
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    ) {
      send(response, 403, { error: 'todo.unauthorized' });
      return;
    }
    if (active >= MAX_ACTIVE) {
      send(response, 429, { error: 'todo.busy' });
      return;
    }
    active++;
    void (async () => {
      try {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of request) {
          const buffer = Buffer.from(chunk as Uint8Array);
          size += buffer.length;
          if (size > MANUAL_MAX_BODY_BYTES) throw new Error('todo.requestTooLarge');
          chunks.push(buffer);
        }
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { action?: unknown };
        const action = actionOf(body?.action);
        if (action !== 'manual_run' && size > MAX_BODY_BYTES) throw new Error('todo.requestTooLarge');
        const parsed = SCHEMAS[action].safeParse(body);
        if (!parsed.success) {
          send(response, 400, { error: INVALID[action] });
          return;
        }
        const current = getHandlers();
        if (!current) {
          send(response, 503, { error: 'Woody is still starting; try again in a moment.' });
          return;
        }
        if (parsed.data.action === 'workbench') {
          const { action: _action, ...query } = parsed.data;
          send(response, 200, await current.workbench(query));
        } else if (parsed.data.action === 'workbench_directory') {
          send(response, 200, await current.workbenchDirectory());
        } else if (parsed.data.action === 'doc_standard') {
          send(response, 200, await current.docStandard());
        } else if (parsed.data.action === 'doc_library') {
          const { action: _action, ...request } = parsed.data;
          send(response, 200, await current.docLibrary(request));
        } else if (parsed.data.action === 'manual_run') {
          const { op, list, sheet, unit, data, file, restart, workspace } = parsed.data;
          const request = { op, list, sheet, unit, data, file, restart };
          send(response, 200, await current.manualRun(workspace, request));
        } else {
          const { action: _action, ...query } = parsed.data;
          send(response, 200, await current.planeItem(query));
        }
      } catch (error) {
        send(response, 400, { error: error instanceof Error ? error.message : 'todo.invalidRequest' });
      } finally {
        active--;
      }
    })();
  });
  const port = await new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address && typeof address === 'object') resolve(address.port);
      else reject(new Error('todo.rpcPort'));
    });
  });
  return {
    port,
    token,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

let started: Promise<void> | undefined;

/** Start once and publish the address and secret for aioncore and the todo MCP it spawns. */
export function ensureTodoAgentRpc(): Promise<void> {
  started ??= startTodoAgentRpc().then(
    (rpc) => {
      process.env.AIONUI_TODO_RPC_PORT = String(rpc.port);
      process.env.AIONUI_TODO_RPC_TOKEN = rpc.token;
    },
    (error: unknown) => {
      started = undefined;
      throw error;
    }
  );
  return started;
}
