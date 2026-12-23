'use strict';
/**
 * One indexer process per project, kept open for queries. Starting the indexer takes about a
 * second; asking one that is already running takes about 20 ms.
 *
 * It never overlaps an index run: a native index reads its worker limits from the process that
 * starts it, is cancelled by ending that process, and replaces the database file. So a kept
 * client leaves as soon as another process holds the project's index lock, and an index waits
 * for the registered clients to be gone. Whenever a client cannot answer, `ask` resolves to
 * undefined and the caller starts the indexer once for that query, as it always could.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const IDLE_MS = 2 * 60 * 1000;
const START_TIMEOUT_MS = 20 * 1000;
const LOCK_POLL_MS = 200;
/** How long a closing client may finish its answers, and then its process may take to exit. */
const DRAIN_MS = 2000;
/** After a failed start, how long queries use a process each before another try. */
const RETRY_MS = 5 * 60 * 1000;
const REGISTRATION = /^kept-(\d+)-[0-9a-f]{8}$/;

/**
 * @param {object} options
 * @param {() => {command: string, args: string[], env: object}} options.launch how to start the indexer
 * @param {(project: object) => object} options.environment its cache variables for a project
 * @param {(project: object) => Promise<void>} options.configure settings to store before the first start
 * @param {(project: object) => boolean} options.blocked whether an index run keeps clients away
 * @param {(child: object) => Promise<void>} options.terminate ends a process that does not exit by itself
 * @param {(pid: number) => boolean} options.dead
 * @param {number} options.timeoutMs limit for one answer
 * @param {number} options.outputLimit characters of one answer
 * @param {number} [options.idleMs]
 */
function createKeptClients(options) {
  const { launch, environment, configure, blocked, terminate, dead, timeoutMs, outputLimit } = options;
  const idleMs = options.idleMs ?? IDLE_MS;
  const clients = new Map();
  /** Projects whose indexer did not start as a server, and when to try again. */
  const refused = new Map();
  const refuse = (project) => refused.set(project.name, Date.now() + RETRY_MS);
  const registrations = new Set();
  let disposed = false;

  /** Clients of other processes that are still open; what ended processes left behind is removed. */
  function others(project) {
    return fs.readdirSync(project.cache).filter((name) => {
      const pid = REGISTRATION.exec(name)?.[1];
      if (!pid || registrations.has(path.join(project.cache, name))) return false;
      if (!dead(Number(pid))) return true;
      fs.rmSync(path.join(project.cache, name), { force: true });
      return false;
    });
  }
  function settle(entry, action) {
    const waiting = [...entry.pending.values()];
    entry.pending.clear();
    for (const item of waiting) {
      clearTimeout(item.timer);
      action(item);
    }
    entry.drained?.();
  }
  function receive(entry, line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    const item = entry.pending.get(message.id);
    if (!item) return;
    entry.pending.delete(message.id);
    clearTimeout(item.timer);
    item.resolve(message);
    if (!entry.pending.size) {
      entry.drained?.();
      rest(entry);
    }
  }
  /** Resolves to undefined when the process ends without answering. */
  function send(entry, method, params, limitMs) {
    if (entry.ended) return Promise.resolve(undefined);
    return new Promise((resolve, reject) => {
      const id = ++entry.lastId;
      const timer = setTimeout(() => {
        entry.pending.delete(id);
        reject(new Error('Native codebase-memory command timed out'));
        void close(entry, { now: true });
      }, limitMs);
      entry.pending.set(id, { resolve, reject, timer });
      entry.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  function rest(entry) {
    clearTimeout(entry.idle);
    if (entry.closing) return;
    entry.idle = setTimeout(() => void close(entry), idleMs);
    entry.idle.unref();
  }
  /** End a client: let it finish its answers, close its input, and end it if it stays. */
  function close(entry, { now = false } = {}) {
    if (clients.get(entry.name) === entry) clients.delete(entry.name);
    clearTimeout(entry.idle);
    clearInterval(entry.poll);
    if (!entry.closing) {
      entry.closing = true;
      void (async () => {
        if (!now && entry.pending.size)
          await new Promise((resolve) => {
            entry.drained = resolve;
            setTimeout(resolve, DRAIN_MS).unref();
          });
        const { child } = entry;
        if (!child || entry.ended) return;
        child.stdin.end();
        const timer = setTimeout(() => {
          void terminate(child).catch(() => {
            // The process tree could not be ended; it still leaves when its input closes.
          });
        }, DRAIN_MS);
        timer.unref();
        void entry.closed.then(() => clearTimeout(timer));
      })();
    }
    return entry.closed;
  }
  function open(project) {
    const entry = { name: project.name, pending: new Map(), lastId: 0, closing: false, ended: false };
    clients.set(project.name, entry);
    const registration = path.join(project.cache, `kept-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    let finish;
    entry.closed = new Promise((resolve) => {
      finish = () => {
        if (entry.ended) return;
        entry.ended = true;
        if (clients.get(entry.name) === entry) clients.delete(entry.name);
        clearTimeout(entry.idle);
        clearInterval(entry.poll);
        registrations.delete(registration);
        fs.rmSync(registration, { force: true });
        settle(entry, (item) => item.resolve(undefined));
        resolve();
      };
    });
    entry.ready = (async () => {
      fs.mkdirSync(project.cache, { recursive: true });
      others(project);
      registrations.add(registration);
      fs.writeFileSync(registration, '');
      // Registered first, then checked: an index that takes the lock now will wait for this client.
      if (!blocked(project)) await configure(project);
      if (blocked(project) || entry.closing || disposed) {
        finish();
        return false;
      }
      const start = launch();
      const child = spawn(start.command, start.args, {
        // Not the project folder: a process standing in it would keep the user from renaming it.
        cwd: project.cache,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, ...environment(project), ...start.env },
      });
      entry.child = child;
      child.once('error', finish);
      child.once('close', finish);
      child.stdin.on('error', () => {
        // It ended before reading the request; 'close' settles what is waiting.
      });
      child.stderr.resume();
      child.stdout.setEncoding('utf8');
      let buffer = '';
      child.stdout.on('data', (chunk) => {
        let from = buffer.length;
        buffer += chunk;
        for (let end; (end = buffer.indexOf('\n', from)) !== -1; from = 0) {
          receive(entry, buffer.slice(0, end));
          buffer = buffer.slice(end + 1);
        }
        if (buffer.length <= outputLimit) return;
        buffer = '';
        settle(entry, (item) => item.reject(new Error('Native output exceeded the 4 MiB limit')));
        void close(entry, { now: true });
      });
      entry.poll = setInterval(() => {
        if (blocked(project)) void close(entry);
      }, LOCK_POLL_MS);
      entry.poll.unref();
      const hello = await send(
        entry,
        'initialize',
        { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'woody', version: '1.0.0' } },
        START_TIMEOUT_MS
      ).catch(() => undefined);
      if (!hello?.result) {
        // An index that began meanwhile sends it away; anything else means it is no server.
        if (!entry.closing || !blocked(project)) refuse(project);
        void close(entry, { now: true });
        return false;
      }
      child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
      return true;
    })().catch(() => {
      refuse(project);
      if (entry.child) void close(entry, { now: true });
      else finish();
      return false;
    });
    return entry;
  }

  return {
    /** The indexer's MCP result, or undefined when no kept client can answer. */
    async ask(project, tool, args) {
      if (disposed || refused.get(project.name) > Date.now() || blocked(project)) return undefined;
      const entry = clients.get(project.name) || open(project);
      if (!(await entry.ready) || entry.closing) return undefined;
      clearTimeout(entry.idle);
      const reply = await send(entry, 'tools/call', { name: tool, arguments: args }, timeoutMs);
      if (reply?.error) throw new Error(reply.error.message || 'Native command returned an error');
      return reply?.result;
    },
    /** End this process's client for a project and wait until it is gone. */
    async release(project) {
      const entry = clients.get(project.name);
      if (entry) await close(entry);
    },
    /** Wait for the clients other processes keep; they leave by themselves once the lock is taken. */
    async othersGone(project, waitMs = 3000) {
      const deadline = Date.now() + waitMs;
      let held;
      while ((held = others(project)).length && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 50));
      // No reaction: the process id now belongs to another program. Do not wait for it again.
      for (const name of held) fs.rmSync(path.join(project.cache, name), { force: true });
    },
    dispose() {
      disposed = true;
      for (const entry of clients.values()) {
        settle(entry, (item) => item.reject(new Error('Codebase memory service is disposed')));
        void close(entry, { now: true });
      }
    },
  };
}

module.exports = { createKeptClients };
