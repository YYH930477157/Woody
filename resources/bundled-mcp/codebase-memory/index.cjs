#!/usr/bin/env node
'use strict';
const path = require('node:path');
const os = require('node:os');
const { createRuntime } = require('./runtime.cjs');
// Curated v0.12.1 upstream schemas; see bundled THIRD_PARTY_NOTICES.
const nativeTools = require('./tools.json');
const compiled = require('./lib/compiled.cjs');
const tools = [...nativeTools, compiled.TOOL];
// A new chat binds the project explicitly. Team members get the shared catalog entry,
// which names no project; AionCore puts the conversation's workspace in AIONUI_WORKSPACE.
const repo = process.env.WOODY_CBM_REPO || process.env.AIONUI_WORKSPACE || '';
const runtime = createRuntime({
  binaryPath: process.env.WOODY_CBM_BINARY || path.join(__dirname, 'bin', 'win32-x64', 'codebase-memory-mcp.exe'),
  adapterPath: __filename,
  cacheRoot:
    process.env.WOODY_CBM_CACHE_ROOT ||
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), '.cache'), 'Woody', 'codebase-memory'),
  keepIndexer: true,
});
const pending = new Set();
function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
}
async function handle(request) {
  if (!request || request.jsonrpc !== '2.0')
    return send({ id: request?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC request' } });
  if (request.id === undefined) return;
  let result;
  switch (request.method) {
    case 'initialize':
      result = {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'woody-codebase-memory', version: '1.0.0' },
        instructions:
          'Tools are bound to one enabled project; project names and filesystem roots are supplied by Woody. Call the tool that answers the question directly, and index_status only when results are empty. Calls through C/C++ macros and function pointers are usually missing from the graph: confirm with search_code before concluding there are no callers. C globals inside #if blocks and arrays are not in the graph either: find their readers and writers with search_code. search_graph matches code names; search Chinese words with search_code. If the project has .woody/architecture.md, read it before changing code and follow its tasks, dispatch table order and Change rules. The graph holds code of every #if branch, compiled or not: before stating that a feature is present or what a macro is worth, ask compile_status.',
      };
      break;
    case 'ping':
      result = {};
      break;
    case 'tools/list':
      result = { tools };
      break;
    case 'tools/call':
      try {
        const name = request.params?.name;
        const args = request.params?.arguments || {};
        result =
          name === compiled.TOOL.name
            ? await compiled.compileStatus(repo, args)
            : await compiled.markCompiled(repo, name, await runtime.callTool(repo, name, args));
      } catch (error) {
        result = { isError: true, content: [{ type: 'text', text: error.message }] };
      }
      break;
    default:
      return send({ id: request.id, error: { code: -32601, message: 'Method not found' } });
  }
  send({ id: request.id, result });
}
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  if (buffer.length > 1024 * 1024) {
    process.stderr.write('MCP input exceeds 1 MiB\n');
    runtime.dispose();
    process.exitCode = 1;
    process.stdin.destroy();
    return;
  }
  for (let newline; (newline = buffer.indexOf('\n')) !== -1; ) {
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    const operation = handle(request).catch((error) =>
      send({ id: request.id ?? null, error: { code: -32603, message: error.message } })
    );
    pending.add(operation);
    void operation.finally(() => pending.delete(operation));
  }
});
process.stdin.on('end', () => {
  runtime.dispose();
});
process.on('SIGTERM', () => {
  runtime.dispose();
  process.stdin.destroy();
});
process.on('SIGINT', () => {
  runtime.dispose();
  process.stdin.destroy();
});
process.on('exit', () => runtime.dispose());
