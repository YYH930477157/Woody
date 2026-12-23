import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const runtimePath = path.resolve('resources/bundled-mcp/codebase-memory/runtime.cjs');

/**
 * Stands in for the indexer in both forms: `cli --json <tool>` answers once and exits, and
 * without arguments it is an MCP server on stdio. Every start is noted in starts.log, and the
 * file `behavior` makes the server misbehave.
 */
const INDEXER = `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const log = path.join(__dirname, 'starts.log');
const mode = args[0] === 'cli' ? 'cli ' + args[2] : args[0] === 'config' ? args.join(' ') : 'server';
fs.appendFileSync(log, mode + '\\n');
const behavior = () => { try { return fs.readFileSync(path.join(__dirname, 'behavior'), 'utf8'); } catch { return ''; } };
const answer = (from, tool, input) => ({ isError: false, structuredContent: { from, tool, input, cwd: process.cwd(), cache: process.env.CBM_CACHE_DIR } });
if (mode.startsWith('cli')) {
  const reply = answer('cli', args[2], args[3]);
  setTimeout(() => console.log(JSON.stringify(reply)), args[2] === 'index_repository' ? 400 : 0);
} else if (mode === 'server') {
  if (behavior() === 'no-server') { console.log('usage'); process.exit(2); }
  require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const send = (body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\\n');
    if (method === 'initialize') return send({ result: {} });
    if (behavior() === 'crash') process.exit(1);
    if (behavior() === 'hang') return;
    if (behavior() === 'flood') return send({ result: { content: [{ type: 'text', text: 'x'.repeat(5 * 1024 * 1024) }] } });
    if (params.arguments.query === 'refuse') return send({ result: { isError: true, content: [{ type: 'text', text: 'function not found' }] } });
    send({ result: answer('server', params.name, params.arguments) });
  }).on('close', () => process.exit(0));
}
`;

let root: string;
let repo: string;
const disposables: Array<{ dispose(): void }> = [];
function runtime(extra = {}) {
  const { createRuntime } = require(runtimePath);
  const value = createRuntime({
    binaryPath: process.execPath,
    binaryArgs: [path.join(root, 'indexer.cjs')],
    cacheRoot: path.join(root, 'cache'),
    adapterPath: path.resolve('resources/bundled-mcp/codebase-memory/index.cjs'),
    skillPath: '/skill',
    powerShell: null,
    keepIndexer: true,
    ...extra,
  });
  disposables.push(value);
  return value;
}
const starts = () => fs.readFileSync(path.join(root, 'starts.log'), 'utf8').trim().split('\n');
const behave = (value: string) => fs.writeFileSync(path.join(root, 'behavior'), value);
const project = () => {
  const { identity } = require(runtimePath);
  return identity(fs.realpathSync.native(repo), path.join(root, 'cache'));
};
const registered = () => fs.readdirSync(project().cache).filter((name) => name.startsWith('kept-'));
const search = async (service: ReturnType<typeof runtime>, query = 'uart') =>
  (await service.callTool(repo, 'search_graph', { query })).structuredContent;

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'woody-kept-test-'));
  repo = path.join(root, '电表 project');
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(root, 'indexer.cjs'), INDEXER);
  await runtime().save(repo, { version: 1, enabled: true, mode: 'fast' });
});
afterEach(async () => {
  for (const value of disposables.splice(0)) value.dispose();
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

describe('an indexer kept open for queries', () => {
  it('answers several queries, also at the same time, from one process', async () => {
    const service = runtime();
    const answers = await Promise.all(['one', 'two', 'three'].map((query) => search(service, query)));
    expect(answers.map((answer) => [answer.from, answer.input.query])).toEqual([
      ['server', 'one'],
      ['server', 'two'],
      ['server', 'three'],
    ]);
    expect((await search(service)).from).toBe('server');
    expect(starts().filter((line) => line === 'server')).toHaveLength(1);
  });

  it('runs outside the project folder, so the user can still rename it', async () => {
    const answer = await search(runtime());
    expect(fs.realpathSync.native(answer.cwd)).toBe(fs.realpathSync.native(project().cache));
  });

  it("switches off the indexer's web page and watcher once per project, and again after the visualization", async () => {
    await search(runtime());
    await search(runtime());
    const settings = () => starts().filter((line) => line.startsWith('config'));
    expect(settings()).toEqual(['config set ui_enabled false', 'config set watcher_enabled false']);
    require(runtimePath).forgetKeptSettings(project());
    await search(runtime());
    expect(settings()).toHaveLength(4);
  });

  it("passes on the indexer's refusal as the error", async () => {
    await expect(runtime().callTool(repo, 'search_graph', { query: 'refuse' })).rejects.toThrow('function not found');
  });

  it('ends when nothing was asked for a while and starts again on the next query', async () => {
    const service = runtime({ keptIdleMs: 50 });
    await search(service);
    await expect.poll(registered).toEqual([]);
    expect((await search(service)).from).toBe('server');
    expect(starts().filter((line) => line === 'server')).toHaveLength(2);
  });

  it('starts one process per query when the indexer does not run as a server', async () => {
    behave('no-server');
    const service = runtime();
    expect((await search(service)).from).toBe('cli');
    expect((await search(service)).from).toBe('cli');
    // The failed start is not repeated for every query.
    expect(starts().filter((line) => line === 'server')).toHaveLength(1);
  });

  it('still answers a query whose kept process died', async () => {
    const service = runtime();
    await search(service);
    behave('crash');
    expect((await search(service)).from).toBe('cli');
    behave('');
    expect((await search(service)).from).toBe('server');
  });

  it('gives up on a query that gets no answer', async () => {
    const service = runtime({ timeoutMs: 300 });
    behave('hang');
    await expect(search(service)).rejects.toThrow(/timed out/);
    await expect.poll(registered).toEqual([]);
  });

  it('refuses an answer above the output limit', async () => {
    behave('flood');
    await expect(search(runtime())).rejects.toThrow(/exceeded/);
  });

  it('ends its process on disposal and rejects what is waiting', async () => {
    const service = runtime();
    await search(service);
    behave('hang');
    const waiting = expect(search(service)).rejects.toThrow(/disposed/);
    await new Promise((resolve) => setTimeout(resolve, 50));
    service.dispose();
    await waiting;
    await expect.poll(registered).toEqual([]);
  });
});

describe('a kept indexer and an index run', () => {
  it("leaves before another process's index starts, and serves again afterwards", async () => {
    const chat = runtime();
    const panel = runtime();
    await search(chat);
    expect(registered()).toHaveLength(1);
    await panel.start(repo);
    // The native index starts only after the kept client is gone.
    expect(registered()).toEqual([]);
    expect((await search(chat)).from).toBe('cli');
    await expect.poll(async () => (await panel.get(repo)).phase, { timeout: 8000 }).toBe('succeeded');
    expect((await search(chat)).from).toBe('server');
  });

  it('reads the finished index through one kept process while it still holds the lock', async () => {
    await runtime().callTool(repo, 'index_repository', {});
    const order = starts();
    expect(order.indexOf('server')).toBeGreaterThan(order.indexOf('cli index_repository'));
    expect(order.filter((line) => line.startsWith('cli'))).toEqual(['cli index_repository']);
  });

  it('does not wait for a client whose process is gone', async () => {
    const { cache } = project();
    fs.mkdirSync(cache, { recursive: true });
    const exited = require('node:child_process').spawnSync(process.execPath, ['-e', '']);
    fs.writeFileSync(path.join(cache, `kept-${exited.pid}-00000000`), '');
    const started = Date.now();
    await runtime().callTool(repo, 'index_repository', {});
    expect(Date.now() - started).toBeLessThan(3000);
    expect(fs.existsSync(path.join(cache, `kept-${exited.pid}-00000000`))).toBe(false);
  });
});
