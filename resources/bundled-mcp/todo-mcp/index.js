#!/usr/bin/env node
/**
 * aionui-todo MCP server — zero-dependency stdio MCP server for the AionUi todo list.
 *
 * Exposes todo CRUD tools plus an email-snapshot reader so agents (and the
 * scheduled email-scan job) can read and manage the user's todo list. Runs on
 * the managed node runtime spawned by aioncore; registration happens in
 * runBackendMigrations.ts (enabled, non-builtin → auto-attached to every new
 * conversation).
 *
 * Data contract: shares todo.json with the Electron main process. Both sides
 * implement the SAME write protocol — mkdir directory lock (stale after 10s,
 * forced break; acquire retries up to 3s in 50ms steps) plus tmp-file rename
 * for atomic replace. Keep the two implementations in sync when editing.
 *
 * Email snapshot: emails.json is written by the host's fetch-outlook.ps1. A
 * scheduled scan never passes through the host's scan button, so
 * email_snapshot_read reruns that script (AIONUI_TODO_EMAIL_SCRIPT) when the
 * snapshot is stale. Every returned email ends up in processed_message_ids,
 * via todo_create or email_mark_skipped, so later scans only see new mail.
 *
 * Ownership: the scan must only create the user's own todos. The snapshot
 * names the mailbox owner and each mail's To/CC, so email_snapshot_read
 * states the user's role in every mail (to / cc / not_listed / sender / self),
 * splits the newest message from the quoted history, flags machine-sent mail
 * and points at an existing todo of the same thread. Skipped mail is logged
 * with its reason (skipped_emails) so the user can review and restore it;
 * the user's corrections (scan_feedback) are shown to later scans.
 *
 * Projects: every todo may name the project it belongs to (the heatmap and the
 * filter group by it). email_snapshot_read lists the project names already in
 * use so the scan reuses one spelling, and a todo from a known thread takes the
 * thread's project when the scan names none.
 *
 * Plane: todos synced from Plane carry plane_ref. plane_item reads a whole work
 * item live through the Woody main process (AIONUI_TODO_RPC_PORT / _TOKEN), which
 * holds the API token; this process never sees it.
 *
 * Workbenches: one per team, for one project. workbench_info asks the main process
 * for the workbench of this session's workspace (AIONUI_WORKSPACE): its folders,
 * code team and open todos. A todo's handoff field says the user gave it to a team.
 *
 * Document standards: doc_standard gives the documentation expert the user's rules
 * and template for a user manual, and where the code keeps its defaults. They live
 * in Woody's data folder.
 *
 * User manual: with manual_run the documentation expert has Woody write the whole manual; it also
 * hands out one piece at a time and checks what comes back (main process, memory/manual).
 *
 * Document library: doc_library keeps the full text of the project's Word, Excel and
 * PDF documents in <workspace>/.woody/doc-library, cut into passages by chapter, and
 * searches them by keywords and vectors. The main process reads the files and calls
 * the embedding model with its key; this process only forwards the call.
 *
 * Protocol notes: stdio MCP uses newline-delimited JSON-RPC. stdout is the
 * protocol channel — all diagnostics go to stderr only.
 */

'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const PROTOCOL_VERSION = '2024-11-05';
const LOCK_STALE_MS = 10000;
const LOCK_ACQUIRE_TIMEOUT_MS = 3000;
const LOCK_RETRY_DELAY_MS = 50;
const SNAPSHOT_MAX_EMAILS = 15;
const DOC_KINDS = ['manual'];
const SNAPSHOT_MAX_AGE_MS = 10 * 60 * 1000;
const SNAPSHOT_REFRESH_TIMEOUT_MS = 120000;
// Message-IDs only need to outlive the snapshot window (a few days, ≤100 emails per fetch).
const PROCESSED_IDS_LIMIT = 2000;
// Keep in sync with todoStore.ts.
const SKIPPED_EMAILS_LIMIT = 300;
const SCAN_FEEDBACK_LIMIT = 30;
const SCAN_FEEDBACK_SHOWN = 10;
// Project names listed in the email_snapshot_read header so the scan reuses one spelling.
const KNOWN_PROJECTS_SHOWN = 40;
const LATEST_MESSAGE_MAX_CHARS = 1800;
const QUOTED_HISTORY_MAX_CHARS = 500;
const RECIPIENTS_SHOWN = 6;
const SKIP_REASONS = ['not_mine', 'fyi', 'automated', 'tracked', 'other'];

const log = (message) => {
  process.stderr.write(`[aionui-todo] ${message}\n`);
};

const todoDir = (process.env.AIONUI_TODO_DIR || '').trim();
const dbPath = todoDir ? path.join(todoDir, 'todo.json') : null;
const snapshotPath = todoDir ? path.join(todoDir, 'emails.json') : null;
const emailScriptPath = (process.env.AIONUI_TODO_EMAIL_SCRIPT || '').trim();

if (!dbPath) {
  log('AIONUI_TODO_DIR is not set — todo tools will return an error until the Electron host publishes it.');
}

// ---------------------------------------------------------------------------
// Store — mirrors process/services/todo/todoStore.ts (see contract note above)
// ---------------------------------------------------------------------------

const emptyStore = () => ({
  version: 1,
  todos: [],
  processed_message_ids: [],
  last_scan_at: null,
  last_scan_status: null,
  skipped_emails: [],
  scan_feedback: [],
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function acquireLock(lockDir) {
  const deadline = Date.now() + LOCK_ACQUIRE_TIMEOUT_MS;
  for (;;) {
    try {
      fs.mkdirSync(lockDir);
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const stat = fs.statSync(lockDir);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          fs.rmSync(lockDir, { recursive: true, force: true });
        }
      } catch {
        /* retry loop handles it */
      }
      if (Date.now() > deadline) throw new Error(`todo store lock timeout: ${lockDir}`);
      await sleep(LOCK_RETRY_DELAY_MS);
    }
  }
}

function releaseLock(lockDir) {
  try {
    fs.rmSync(lockDir, { recursive: true, force: true });
  } catch {
    /* already gone */
  }
}

function readStoreUnlocked() {
  if (!dbPath) return emptyStore();
  try {
    const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
    if (!parsed || !Array.isArray(parsed.todos)) return emptyStore();
    return {
      version: 1,
      todos: parsed.todos,
      processed_message_ids: Array.isArray(parsed.processed_message_ids) ? parsed.processed_message_ids : [],
      last_scan_at: parsed.last_scan_at ?? null,
      last_scan_status: parsed.last_scan_status ?? null,
      skipped_emails: Array.isArray(parsed.skipped_emails) ? parsed.skipped_emails : [],
      scan_feedback: Array.isArray(parsed.scan_feedback) ? parsed.scan_feedback : [],
    };
  } catch {
    return emptyStore();
  }
}

async function withLock(mutate) {
  if (!dbPath) throw new Error('todo store unavailable: AIONUI_TODO_DIR not set');
  const lockDir = `${dbPath}.lock`;
  await acquireLock(lockDir);
  try {
    const store = readStoreUnlocked();
    const result = await mutate(store);
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const tmpPath = `${dbPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store), 'utf8');
    fs.renameSync(tmpPath, dbPath);
    return result;
  } finally {
    releaseLock(lockDir);
  }
}

const readStore = () => readStoreUnlocked();

function rememberProcessed(store, messageId) {
  store.processed_message_ids.push(messageId);
  const overflow = store.processed_message_ids.length - PROCESSED_IDS_LIMIT;
  if (overflow > 0) store.processed_message_ids.splice(0, overflow);
}

function rememberSkipped(store, entry) {
  store.skipped_emails = store.skipped_emails.filter((current) => current.message_id !== entry.message_id);
  store.skipped_emails.push(entry);
  const overflow = store.skipped_emails.length - SKIPPED_EMAILS_LIMIT;
  if (overflow > 0) store.skipped_emails.splice(0, overflow);
}

function readSnapshot() {
  if (!snapshotPath) return null;
  try {
    return JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
  } catch {
    return null;
  }
}

let refreshing = null;

/** Rerun the host's Outlook export when the snapshot is stale; resolves to a failure reason or undefined. */
function refreshSnapshotIfStale() {
  if (process.platform !== 'win32' || !snapshotPath || !emailScriptPath || !fs.existsSync(emailScriptPath)) {
    return Promise.resolve(undefined);
  }
  const current = readSnapshot();
  if (current && Date.now() - (Number(current.fetched_at) || 0) < SNAPSHOT_MAX_AGE_MS) {
    return Promise.resolve(undefined);
  }
  if (!refreshing) {
    refreshing = new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', emailScriptPath, '-OutFile', snapshotPath, '-Days', '3'],
        { timeout: SNAPSHOT_REFRESH_TIMEOUT_MS, windowsHide: true },
        (error) => resolve(error ? `outlook fetch failed: ${error.message}` : undefined)
      );
    })
      .then(async (failure) => {
        // The script reports Outlook problems inside the snapshot; mirror the host's scan status.
        const snapshot = readSnapshot();
        const reason = failure || (snapshot ? snapshot.error : 'snapshot unreadable');
        await withLock((store) => {
          store.last_scan_at = Date.now();
          store.last_scan_status = reason ? `snapshot-failed: ${reason}` : 'snapshot-ok';
        }).catch((error) => log(`failed to record scan status: ${error && error.message ? error.message : error}`));
        return failure;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

const newId = () => `todo_${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 10)}`;

const normalizeDueAt = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
};

// 与主进程 todoStore.sanitizeSubtasks 同规则:补 id、去空文本、限量。
const sanitizeSubtasks = (value) => {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((entry) => entry && typeof entry === 'object')
    .map((entry) => ({
      id: typeof entry.id === 'string' && entry.id ? entry.id : newId(),
      text: String(entry.text ?? '')
        .trim()
        .slice(0, 300),
      done: Boolean(entry.done),
    }))
    .filter((entry) => entry.text)
    .slice(0, 30);
};

const clean = (value, max) =>
  String(value ?? '')
    .trim()
    .slice(0, max);

// ---------------------------------------------------------------------------
// Email analysis — whom a mail is for and what is new in it
// ---------------------------------------------------------------------------

const normalizeKey = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();

/** The mailbox owner's names and addresses; empty for exports that predate them. */
function mailboxIdentity(snapshot) {
  const mailbox = (snapshot && snapshot.mailbox) || {};
  const collect = (values) => new Set((Array.isArray(values) ? values : []).map(normalizeKey).filter(Boolean));
  return { names: collect(mailbox.names), addresses: collect(mailbox.addresses) };
}

const isMe = (me, person) =>
  Boolean(person) &&
  Boolean(
    (person.address && me.addresses.has(normalizeKey(person.address))) ||
    (person.name && me.names.has(normalizeKey(person.name)))
  );

const peopleOf = (value) =>
  Array.isArray(value) ? value.filter((person) => person && (person.name || person.address)) : [];

/**
 * The user's place in a mail: self (a note to themselves), sender, to, cc,
 * not_listed (reached through a distribution list or BCC), or unknown when
 * the export has no mailbox or recipient data.
 */
function myRole(email, me) {
  if (!me.names.size && !me.addresses.size) return 'unknown';
  if (!Array.isArray(email.to) && !Array.isArray(email.cc)) return 'unknown';
  const to = peopleOf(email.to);
  const cc = peopleOf(email.cc);
  if (isMe(me, { name: email.from_name, address: email.from_address })) {
    const onlyMe = to.length > 0 && cc.length === 0 && to.every((person) => isMe(me, person));
    return onlyMe ? 'self' : 'sender';
  }
  if (to.some((person) => isMe(me, person))) return 'to';
  if (cc.some((person) => isMe(me, person))) return 'cc';
  return 'not_listed';
}

/** "Me (me), Zhang San, +12 more", with the user listed first. */
function describePeople(value, me) {
  const people = peopleOf(value).sort((a, b) => Number(isMe(me, b)) - Number(isMe(me, a)));
  if (!people.length) return undefined;
  const shown = people
    .slice(0, RECIPIENTS_SHOWN)
    .map((person) => `${person.name || person.address}${isMe(me, person) ? ' (me)' : ''}`);
  const hidden = people.length - shown.length;
  return hidden > 0 ? `${shown.join(', ')}, +${hidden} more` : shown.join(', ');
}

// Where the quoted thread starts in a plain-text reply or forward (Outlook, Gmail, Foxmail; en/zh).
const QUOTE_MARKERS = [
  /^[ \t]*-{2,}[ \t]*(Original Message|Forwarded message|原始邮件|邮件原件|原始郵件|轉寄郵件|转发邮件)[ \t]*-{2,}/im,
  /^[ \t]*_{10,}[ \t]*$/m,
  /^[ \t]*(From|发件人|發件人|寄件者)[ \t]*[:：][^\n]*\n[ \t]*(Sent|Date|发送时间|發送時間|日期|时间|時間|寄件日期)[ \t]*[:：]/im,
  /^[ \t]*On [^\n]{4,200}wrote:[ \t]*$/im,
  /^[ \t]*在[^\n]{4,200}写道[:：][ \t]*$/m,
  /^[ \t]*>[^\n]*\n[ \t]*>/m,
];

const clip = (text, max) => {
  const tidy = text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return tidy.length > max ? `${tidy.slice(0, max)}…` : tidy;
};

/** Split a mail body into the newest message and the quoted thread below it. */
function splitQuoted(body) {
  const text = String(body || '').replace(/\r\n?/g, '\n');
  let cut = -1;
  for (const marker of QUOTE_MARKERS) {
    const match = marker.exec(text);
    if (match && (cut === -1 || match.index < cut)) cut = match.index;
  }
  if (cut === -1) return { latest: clip(text, LATEST_MESSAGE_MAX_CHARS), quoted: '' };
  return {
    latest: clip(text.slice(0, cut), LATEST_MESSAGE_MAX_CHARS),
    quoted: clip(text.slice(cut), QUOTED_HISTORY_MAX_CHARS),
  };
}

const AUTOMATED_SENDER =
  /(^|[._+-])(no-?reply|do-?not-?reply|notifications?|alerts?|mailer-daemon|postmaster|bounces?)([._+-]|@)/i;

/** Mailing-list or machine-sent mail, judged by its headers or sender address. */
function isAutomated(email) {
  const headers = Array.isArray(email.list_headers) ? email.list_headers.map(String) : [];
  const listed = headers.some(
    (line) =>
      /^list-(id|unsubscribe)\s*:/i.test(line) ||
      /^precedence\s*:\s*(bulk|list|junk)/i.test(line) ||
      (/^auto-submitted\s*:/i.test(line) && !/^auto-submitted\s*:\s*no\b/i.test(line))
  );
  return listed || AUTOMATED_SENDER.test(String(email.from_address || ''));
}

const SUBJECT_PREFIX = /^\s*(re|fw|fwd|aw|wg|tr|rv|sv|回复|回覆|答复|转发|轉寄|轉發)\s*[:：]\s*/i;

/** Subject without reply / forward prefixes; matches a thread when one side has no thread id. */
function threadSubject(subject) {
  let text = String(subject || '').trim();
  for (let previous = ''; previous !== text; ) {
    previous = text;
    text = text.replace(SUBJECT_PREFIX, '').trim();
  }
  return text.toLowerCase().replace(/\s+/g, ' ');
}

/** One spelling per project: inner whitespace collapsed, capped; empty means no project. Mirrors todoStore. */
function cleanProject(value) {
  return (
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || undefined
  );
}

/**
 * The form two spellings of one project share ("北辰 A1" = "北辰A1"): width, case, spaces and joining
 * punctuation ignored. Mirrors normalizeProjectName in common/types/todo/workbench.ts.
 */
function projectKey(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\-_·.,，、/\\]+/g, '');
}

/** Project names in use, those of open and recently touched todos first. */
function knownProjects(todos) {
  const ordered = [...todos].sort(
    (a, b) => Number(a.status === 'done') - Number(b.status === 'done') || (b.updated_at || 0) - (a.updated_at || 0)
  );
  const names = [];
  for (const todo of ordered) {
    const name = cleanProject(todo.project);
    if (name && !names.includes(name)) names.push(name);
    if (names.length >= KNOWN_PROJECTS_SHOWN) break;
  }
  return names;
}

// Todos synced from Plane change in Plane (the app writes them back); a change here would be
// overwritten by the next sync, so agents are told where to make it instead.
const PLANE_READONLY = {
  updated: false,
  reason: 'plane: this todo is a Plane work item; change it on the todo page or in Plane',
};

/** The todo already made from this mail's thread, open ones first. */
function findThreadTodo(todos, email) {
  const subject = threadSubject(email.subject);
  const matches = todos.filter((todo) => {
    const ref = todo.email_ref;
    if (!ref) return false;
    if (email.thread_id && ref.thread_id) return ref.thread_id === email.thread_id;
    return subject.length >= 4 && threadSubject(ref.subject) === subject;
  });
  matches.sort(
    (a, b) => Number(a.status === 'done') - Number(b.status === 'done') || (b.updated_at || 0) - (a.updated_at || 0)
  );
  const todo = matches[0];
  return todo
    ? {
        id: todo.id,
        title: todo.title,
        status: todo.status,
        due_at: todo.due_at ?? null,
        ...(todo.project ? { project: todo.project } : {}),
      }
    : undefined;
}

/** Local wall-clock time, so relative deadlines ("明天下班前") resolve against the right day. */
function formatLocal(ms) {
  const date = new Date(Number(ms));
  if (!Number.isFinite(date.getTime())) return undefined;
  const pad = (value) => String(value).padStart(2, '0');
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()];
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())} ${weekday}`;
}

/** Mail of one thread stays together, in the order the thread first appears. */
function groupByThread(emails) {
  const rank = new Map();
  const keyed = emails.map((email, index) => {
    const key = email.thread_id ? `t:${email.thread_id}` : `i:${index}`;
    if (!rank.has(key)) rank.set(key, rank.size);
    return { email, index, rank: rank.get(key) };
  });
  keyed.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return keyed.map((entry) => entry.email);
}

function presentEmail(email, me, todos) {
  const { latest, quoted } = splitQuoted(email.body_preview);
  return {
    message_id: email.message_id,
    subject: email.subject,
    from_name: email.from_name,
    from_address: email.from_address,
    received_at: email.received_at,
    received_local: formatLocal(email.received_at),
    my_role: myRole(email, me),
    to: describePeople(email.to, me),
    cc: describePeople(email.cc, me),
    automated: isAutomated(email) || undefined,
    importance: email.importance || undefined,
    flagged: email.flagged || undefined,
    thread_id: email.thread_id || undefined,
    thread_todo: findThreadTodo(todos, email),
    latest_message: latest,
    quoted_history: quoted || undefined,
  };
}

function describeMailbox(snapshot) {
  const mailbox = (snapshot && snapshot.mailbox) || {};
  const names = (Array.isArray(mailbox.names) ? mailbox.names : []).filter(Boolean);
  const addresses = (Array.isArray(mailbox.addresses) ? mailbox.addresses : []).filter(
    (address) => /@/.test(address) && !/^\/o=/i.test(address)
  );
  if (!names.length && !addresses.length) {
    return 'Mailbox owner ("me"): unknown — this export has no recipient data (my_role=unknown); judge ownership from the mail text.';
  }
  return `Mailbox owner ("me"): ${[...names, ...addresses].join(', ')}`;
}

function describeFeedback(feedback) {
  return feedback
    .slice(-SCAN_FEEDBACK_SHOWN)
    .reverse()
    .map((entry) => {
      const mail = `"${entry.subject}" from ${entry.from || 'unknown sender'}`;
      return entry.verdict === 'not_mine'
        ? `- NOT the user's todo: ${mail}${entry.owner ? ` (it is ${entry.owner}'s)` : ''}`
        : `- IS the user's todo (an earlier scan skipped it): ${mail}`;
    });
}

const findSnapshotEmail = (messageId) =>
  ((readSnapshot() || {}).emails || []).find((email) => email && email.message_id === messageId);

// ---------------------------------------------------------------------------
// Tool implementations
// ---------------------------------------------------------------------------

function toolTodoList(params) {
  const { status, due_before, due_after, limit } = params || {};
  const project = cleanProject(params && params.project);
  let todos = readStore().todos;
  if (status === 'pending' || status === 'waiting' || status === 'done')
    todos = todos.filter((todo) => todo.status === status);
  if (project) {
    const key = projectKey(project);
    todos = todos.filter((todo) => projectKey(todo.project) === key);
  }
  if (typeof due_before === 'number')
    todos = todos.filter((todo) => todo.due_at !== null && todo.due_at !== undefined && todo.due_at <= due_before);
  if (typeof due_after === 'number')
    todos = todos.filter((todo) => todo.due_at === null || todo.due_at === undefined || todo.due_at >= due_after);
  todos = [...todos].sort((a, b) => {
    const aDue = a.due_at ?? Number.POSITIVE_INFINITY;
    const bDue = b.due_at ?? Number.POSITIVE_INFINITY;
    if (aDue !== bDue) return aDue - bDue;
    return (b.created_at || 0) - (a.created_at || 0);
  });
  const capped = typeof limit === 'number' && limit > 0 ? todos.slice(0, limit) : todos;
  const open = readStore().todos.filter((todo) => todo.status !== 'done').length;
  return `${capped.length} todo(s), ${open} open total\n${JSON.stringify(capped, null, 2)}`;
}

const PLANE_ITEM_TIMEOUT_MS = 90000;
const WORKBENCH_DIRECTORY_TIMEOUT_MS = 10000;

/**
 * Plane work items are read by the Woody main process, which holds the API token; this process
 * only knows the address and secret of that endpoint (inherited from Woody through aioncore).
 */
/** One request to the Woody main process; `what` names the thing that could not be reached. */
async function callWoody(body, what, timeoutMs = PLANE_ITEM_TIMEOUT_MS) {
  const port = Number(process.env.AIONUI_TODO_RPC_PORT);
  const token = (process.env.AIONUI_TODO_RPC_TOKEN || '').trim();
  if (!Number.isInteger(port) || port <= 0 || !token) {
    throw new Error(`${what} is not reachable from here: Woody did not pass its todo endpoint to this process`);
  }
  let response;
  try {
    response = await fetch(`http://127.0.0.1:${port}/todo`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new Error(`Woody did not answer: ${error && error.message ? error.message : error}`);
  }
  const reply = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(reply.error || `Woody answered ${response.status}`);
  if (reply.error) throw new Error(reply.text || `${what} could not be read`);
  return String(reply.text || '');
}

async function toolPlaneItem(params) {
  const query = {};
  for (const key of ['todo_id', 'identifier', 'url']) {
    const value = params && typeof params[key] === 'string' ? params[key].trim() : '';
    if (value) query[key] = value;
  }
  if (Object.keys(query).length === 0) {
    throw new Error('give todo_id (from todo_list), identifier (e.g. METER-12) or url');
  }
  if (params && params.images === true) query.images = true;
  return callWoody({ action: 'plane_item', ...query }, 'Plane');
}

/**
 * The workbench (project desk) of the agent's workspace, or the one named: its folders (code,
 * requirement documents, team output), its code team and its open todos. The workspace comes from
 * AIONUI_WORKSPACE, which aioncore sets for the MCP servers of a session.
 */
async function toolWorkbenchInfo(params) {
  const name = params && typeof params.name === 'string' ? params.name.trim() : '';
  const workspace = (process.env.AIONUI_WORKSPACE || '').trim();
  return callWoody(
    { action: 'workbench', ...(name ? { name } : {}), ...(workspace ? { workspace } : {}) },
    'The workbench'
  );
}

/** The user's document standard for the user manual: rules, template copy, code guide. */
async function toolDocStandard(params) {
  const kind = params && typeof params.kind === 'string' ? params.kind.trim() : '';
  if (!DOC_KINDS.includes(kind)) {
    throw new Error('give kind: manual (user manual), the only document with a standard');
  }
  return callWoody({ action: 'doc_standard', kind }, 'The document standard');
}

const DOC_LIBRARY_OPS = ['search', 'read', 'add', 'list'];
/** Adding a folder of large PDFs takes a while; the rest answers fast. */
const DOC_LIBRARY_ADD_TIMEOUT_MS = 5 * 60 * 1000;

/** Search, read, add to or list the document library of this session's project. */
async function toolDocLibrary(params) {
  const op = params && typeof params.op === 'string' ? params.op.trim() : '';
  if (!DOC_LIBRARY_OPS.includes(op)) throw new Error('give op: search, read, add or list');
  const request = { action: 'doc_library', op };
  for (const key of ['query', 'doc', 'section', 'path']) {
    const value = params && typeof params[key] === 'string' ? params[key].trim() : '';
    if (value) request[key] = value;
  }
  for (const key of ['k', 'chunk', 'around']) {
    const raw = params ? params[key] : undefined;
    if (typeof raw !== 'number' && !(typeof raw === 'string' && raw.trim() !== '')) continue;
    const value = Number(raw);
    if (Number.isInteger(value) && value >= 0) {
      request[key] = value;
    }
  }
  const workspace = (process.env.AIONUI_WORKSPACE || '').trim();
  if (workspace) request.workspace = workspace;
  return callWoody(request, 'The document library', op === 'add' ? DOC_LIBRARY_ADD_TIMEOUT_MS : PLANE_ITEM_TIMEOUT_MS);
}

const MANUAL_OPS = ['write', 'survey', 'start', 'next', 'submit', 'decide', 'update', 'status'];
/** Reading a large list, looking up evidence in the build and writing the manual take a while. */
const MANUAL_TIMEOUT_MS = 3 * 60 * 1000;

/** Data as an object; some models send it as JSON text. */
function manualData(value) {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch (error) {
    throw new Error(`data is not valid JSON: ${error && error.message ? error.message : error}`);
  }
}

/** Has this project's user manual written, or works on one piece of it. */
async function toolManualRun(params) {
  const op = params && typeof params.op === 'string' ? params.op.trim() : '';
  if (!MANUAL_OPS.includes(op)) throw new Error(`give op: ${MANUAL_OPS.join(', ')}`);
  const request = { action: 'manual_run', op };
  for (const key of ['list', 'sheet', 'unit', 'file']) {
    const value = typeof params[key] === 'string' ? params[key].trim() : '';
    if (value) request[key] = value;
  }
  if (params.restart === true || params.restart === 'true') request.restart = true;
  if (params.data !== undefined && params.data !== null) request.data = manualData(params.data);
  const workspace = (process.env.AIONUI_WORKSPACE || '').trim();
  if (workspace) request.workspace = workspace;
  return callWoody(request, 'The manual', MANUAL_TIMEOUT_MS);
}

async function toolTodoCreate(params) {
  const title = String((params && params.title) || '').trim();
  if (!title) throw new Error('title is required');
  const ref = params && params.email_ref;
  // The snapshot fills what the agent left out, including the thread id it never sees as required.
  const source = ref && ref.message_id ? findSnapshotEmail(String(ref.message_id)) : undefined;
  const threadId = String((ref && ref.thread_id) || (source && source.thread_id) || '');
  const emailRef = ref
    ? {
        message_id: String(ref.message_id || ''),
        subject: String(ref.subject || (source && source.subject) || ''),
        from: String(ref.from || (source && (source.from_name || source.from_address)) || ''),
        received_at: Number(ref.received_at) || (source && Number(source.received_at)) || Date.now(),
        ...(threadId ? { thread_id: threadId } : {}),
      }
    : null;

  return withLock((store) => {
    // 邮件来源去重:同一封邮件无论派生几个任务,只在首个到达时登记
    // Message-ID,后续到达直接跳过——扫描 agent 重复执行也不会重复建。
    // Email-source dedup: the first arrival registers the Message-ID;
    // later arrivals are skipped so repeat scans never duplicate todos.
    if (emailRef && emailRef.message_id) {
      if (store.processed_message_ids.includes(emailRef.message_id)) {
        return { created: false, reason: 'duplicate', message_id: emailRef.message_id };
      }
      const alreadyReferenced = store.todos.some(
        (todo) => todo.email_ref && todo.email_ref.message_id === emailRef.message_id
      );
      if (alreadyReferenced) {
        if (!store.processed_message_ids.includes(emailRef.message_id)) rememberProcessed(store, emailRef.message_id);
        return { created: false, reason: 'duplicate', message_id: emailRef.message_id };
      }
    }
    const now = Date.now();
    const status = params && params.status === 'waiting' ? 'waiting' : 'pending';
    // A later ask in a known thread belongs to the same project unless the scan says otherwise.
    const threadTodo = emailRef ? findThreadTodo(store.todos, { ...emailRef, ...(source || {}) }) : undefined;
    const item = {
      id: newId(),
      title,
      notes: String((params && params.notes) || '').trim() || undefined,
      due_at: normalizeDueAt(params && params.due_at),
      status,
      blocked_reason:
        status === 'waiting' ? String((params && params.blocked_reason) || '').trim() || undefined : undefined,
      requester: String((params && params.requester) || '').trim() || undefined,
      project: cleanProject(params && params.project) || (threadTodo && threadTodo.project) || undefined,
      subtasks: sanitizeSubtasks(params && params.subtasks) || undefined,
      completed_at: null,
      source: emailRef ? 'email' : 'agent',
      email_ref: emailRef,
      created_at: now,
      updated_at: now,
    };
    store.todos.push(item);
    if (emailRef && emailRef.message_id) rememberProcessed(store, emailRef.message_id);
    return { created: true, todo: item };
  });
}

async function toolTodoUpdate(params) {
  if (!params || !params.id) throw new Error('id is required');
  return withLock((store) => {
    const item = store.todos.find((todo) => todo.id === params.id);
    if (!item) return { updated: false, reason: 'not found' };
    if (item.plane_ref) return PLANE_READONLY;
    if (params.title !== undefined) {
      const title = String(params.title).trim();
      if (title) item.title = title;
    }
    if (params.notes !== undefined) item.notes = String(params.notes).trim() || undefined;
    if (params.due_at !== undefined) item.due_at = normalizeDueAt(params.due_at);
    if (params.requester !== undefined) item.requester = String(params.requester).trim() || undefined;
    if (params.project !== undefined) item.project = cleanProject(params.project);
    if (params.subtasks !== undefined) item.subtasks = sanitizeSubtasks(params.subtasks) || undefined;
    // pending ↔ waiting 互转;从 done 重开也允许(清 completed_at)。
    // 置为 done 仍须经 todo_complete(要写完成时间戳)。
    if (params.status === 'waiting' || params.status === 'pending') {
      item.status = params.status;
      item.completed_at = null;
    }
    if (params.blocked_reason !== undefined) {
      item.blocked_reason = String(params.blocked_reason || '').trim() || undefined;
    }
    if (item.status !== 'waiting') item.blocked_reason = undefined;
    item.updated_at = Date.now();
    return { updated: true, todo: item };
  });
}

const REQUIREMENT_KEY_PATTERN = /^R\d{1,4}$/;

async function toolTodoLinkRequirement(params) {
  const id = params && typeof params.id === 'string' ? params.id.trim() : '';
  if (!id) throw new Error('id is required');
  const requirement = params && typeof params.requirement === 'string' ? params.requirement.trim().toUpperCase() : '';
  if (!REQUIREMENT_KEY_PATTERN.test(requirement)) {
    throw new Error('requirement must match R1, R2, … (e.g. R3)');
  }
  return withLock((store) => {
    const item = store.todos.find((todo) => todo.id === id);
    if (!item) return { linked: false, reason: 'not found' };
    if (!item.handoff) return { linked: false, reason: 'this todo was not handed to a team' };
    const now = Date.now();
    item.handoff = { ...item.handoff, requirement_key: requirement, linked_at: now };
    item.updated_at = now;
    return { linked: true, todo: item };
  });
}

async function toolTodoComplete(params) {
  if (!params || !params.id) throw new Error('id is required');
  const done = params.done === undefined ? true : Boolean(params.done);
  return withLock((store) => {
    const item = store.todos.find((todo) => todo.id === params.id);
    if (!item) return { updated: false, reason: 'not found' };
    if (item.plane_ref) return PLANE_READONLY;
    item.status = done ? 'done' : 'pending';
    item.completed_at = done ? Date.now() : null;
    if (!done) item.blocked_reason = undefined;
    item.updated_at = Date.now();
    return { updated: true, todo: item };
  });
}

async function toolTodoDelete(params) {
  if (!params || !params.id) throw new Error('id is required');
  return withLock((store) => {
    if (store.todos.some((todo) => todo.id === params.id && todo.plane_ref)) {
      return { deleted: false, reason: PLANE_READONLY.reason };
    }
    const before = store.todos.length;
    store.todos = store.todos.filter((todo) => todo.id !== params.id);
    return { deleted: store.todos.length < before };
  });
}

/** Woody's list of workbenches and what else each project is called; '' when Woody cannot say. */
async function workbenchDirectory() {
  try {
    return (
      await callWoody({ action: 'workbench_directory' }, 'The workbench list', WORKBENCH_DIRECTORY_TIMEOUT_MS)
    ).trim();
  } catch {
    // A scan still works without it: the project names already on the list follow.
    return '';
  }
}

async function toolEmailSnapshotRead() {
  if (!snapshotPath) throw new Error('email snapshot unavailable: AIONUI_TODO_DIR not set');
  const refreshFailure = await refreshSnapshotIfStale();
  if (refreshFailure) return `Email source error: ${refreshFailure}`;
  const snapshot = readSnapshot();
  if (!snapshot) {
    return 'No email snapshot available yet. The host writes emails.json when a scan starts.';
  }
  if (snapshot.error) {
    return `Email source error: ${snapshot.error}`;
  }
  const store = readStore();
  const processed = new Set(store.processed_message_ids);
  const fresh = (snapshot.emails || []).filter((email) => email.message_id && !processed.has(email.message_id));
  const capped = fresh.slice(0, SNAPSHOT_MAX_EMAILS);
  const remaining = fresh.length - capped.length;
  const next = remaining
    ? `${remaining} more unprocessed email(s) remain: handle every email in this batch with todo_create or email_mark_skipped, then call email_snapshot_read again.`
    : 'No more unprocessed emails after this batch.';
  const me = mailboxIdentity(snapshot);
  const batch = groupByThread(capped).map((email) => presentEmail(email, me, store.todos));
  const lines = [
    describeMailbox(snapshot),
    `${capped.length} unprocessed email(s) in this batch, ${(snapshot.emails || []).length} in snapshot, fetched_at=${snapshot.fetched_at}. ${next}`,
  ];
  const workbenches = await workbenchDirectory();
  if (workbenches) lines.push(workbenches);
  const projects = knownProjects(store.todos);
  if (projects.length) {
    lines.push(
      `Projects already on the todo list — reuse the exact name when a task belongs to one: ${projects.join(', ')}`
    );
  }
  const corrections = describeFeedback(store.scan_feedback);
  if (corrections.length) {
    lines.push('Corrections the user made to earlier scans — decide similar emails the same way:', ...corrections);
  }
  return `${lines.join('\n')}\n${JSON.stringify(batch, null, 2)}`;
}

async function toolEmailMarkSkipped(params) {
  const decisions = new Map();
  const add = (rawId, reason, owner, note) => {
    const id = String(rawId ?? '').trim();
    if (!id || decisions.has(id)) return;
    decisions.set(id, {
      reason: SKIP_REASONS.includes(reason) ? reason : 'other',
      owner: clean(owner, 60),
      note: clean(note, 200),
    });
  };
  for (const entry of Array.isArray(params && params.emails) ? params.emails : []) {
    if (entry && typeof entry === 'object') add(entry.message_id, entry.reason, entry.owner, entry.note);
  }
  // Older skill versions pass bare ids.
  for (const id of Array.isArray(params && params.message_ids) ? params.message_ids : []) add(id, 'other');
  if (!decisions.size) throw new Error('emails is required');
  if (decisions.size > 100) throw new Error('at most 100 emails per call');
  // Only ids from the current snapshot are accepted, so a mistyped id stays visible to the next scan.
  const known = new Map(
    ((readSnapshot() || {}).emails || []).filter((email) => email && email.message_id).map((e) => [e.message_id, e])
  );
  return withLock((store) => {
    const processed = new Set(store.processed_message_ids);
    const result = { marked: 0, already_processed: 0, unknown: [] };
    const now = Date.now();
    for (const [id, decision] of decisions) {
      const email = known.get(id);
      if (processed.has(id)) result.already_processed += 1;
      else if (!email) result.unknown.push(id);
      else {
        rememberProcessed(store, id);
        processed.add(id);
        rememberSkipped(store, {
          message_id: id,
          subject: String(email.subject || ''),
          from: String(email.from_name || email.from_address || ''),
          received_at: Number(email.received_at) || now,
          ...(email.thread_id ? { thread_id: String(email.thread_id) } : {}),
          reason: decision.reason,
          ...(decision.owner ? { owner: decision.owner } : {}),
          ...(decision.note ? { note: decision.note } : {}),
          by: 'scan',
          at: now,
        });
        result.marked += 1;
      }
    }
    return result;
  });
}

// ---------------------------------------------------------------------------
// MCP plumbing (newline-delimited JSON-RPC over stdio)
// ---------------------------------------------------------------------------

// Names separated by commas; a program that only needs some of the tools leaves the others out.
const offered = (process.env.AIONUI_TODO_TOOLS || '')
  .split(',')
  .map((name) => name.trim())
  .filter(Boolean);
const isOffered = (name) => offered.length === 0 || offered.includes(name);

const optionalString = (description) => ({ type: 'string', description });

const TOOLS = [
  {
    name: 'todo_list',
    description:
      "List the user's todos. Filter by status ('pending'|'waiting'|'done') and due-date range (epoch ms). Use this before creating tasks to avoid duplicates and to find task ids. Todos with plane_ref are work items synced from the user's Plane (plane_ref.kind 'defect' or 'task'); their notes hold only the start of the description, so read the whole item with plane_item. In a team every member may read the list; the lead hands out the work, and todos are changed only when the user asked for it.",
    inputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['pending', 'waiting', 'done'],
          description: 'Filter by status; omit for all.',
        },
        due_before: { type: 'number', description: 'Epoch ms — only todos due at or before this time.' },
        due_after: { type: 'number', description: 'Epoch ms — only todos due at or after this time.' },
        project: { type: 'string', description: 'Only todos of this project; spaces, case and width are ignored.' },
        limit: { type: 'number', description: 'Max items to return.' },
      },
    },
  },
  {
    name: 'plane_item',
    description:
      "Read one work item (defect or task ticket) live from the user's Plane: state, priority, assignees, labels, dates, the whole description, the comments, links and attachment names. Images are marked [image n]; pass images: true to download them as local files. Pass the todo id of a todo with plane_ref, the readable id such as METER-12, or the link to its Plane page; the readable id also finds items that are not on the user's todo list, such as a linked requirement. Reading only: it never changes Plane, and the API token stays in Woody.",
    inputSchema: {
      type: 'object',
      properties: {
        todo_id: { type: 'string', description: 'Id of a todo with plane_ref, from todo_list.' },
        identifier: { type: 'string', description: 'Readable id of the work item, e.g. METER-12.' },
        url: { type: 'string', description: 'Link to the work item page in Plane.' },
        images: {
          type: 'boolean',
          description:
            "Also download the work item's images (in the description, comments and image attachments) as local files you can view with your image tool. Use it when the text shows [image n] and the picture matters.",
        },
      },
    },
  },
  {
    name: 'workbench_info',
    description:
      "The user's workbench for this project: the project names its todos carry, the code folder, the folder holding the requirement documents, the team's output folder, the code team's members and the open todos (with Plane ids and whether the user handed them to the team). Without a name it finds the workbench whose code folder is your workspace; when none matches it lists the workbenches. Use it to find the requirement documents, or to see which todos belong to this project.",
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Workbench (project) name; omit to use your workspace.' },
      },
    },
  },
  {
    name: 'doc_standard',
    description:
      "The user's standard for a document you write: the company template to copy (a .docx path), the rules for format and chapters, and where the code keeps the defaults the document reports. Read it before writing a user manual (manual). The rules override your skill where they differ.",
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: ['manual'],
          description: 'manual = user manual.',
        },
      },
      required: ['kind'],
    },
  },
  {
    name: 'doc_library',
    description:
      "The project's document library: the full text of its requirement documents, standards and specifications (.docx, .xlsx, .pdf), cut into passages by chapter and searched by meaning and by exact words. search finds the passages that answer a question, with document, chapter and page to cite; read gives the text around a passage (doc + chunk) or a whole chapter (doc + section), or the chapter list (doc alone); add puts a file or a folder of them in the library and returns its chapters, and a document already there is only read again when it changed; list shows the documents. Add a document before you read it, then search the library instead of opening the file again.",
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: ['search', 'read', 'add', 'list'] },
        query: {
          type: 'string',
          description:
            'search: the question or words; quote exact codes (OBIS codes, register names) as they are written.',
        },
        k: { type: 'integer', minimum: 1, maximum: 20, description: 'search: passages to return (default 6).' },
        doc: { type: 'string', description: 'read: the doc id from search or list, or the document title.' },
        chunk: { type: 'integer', minimum: 0, description: 'read: the passage number from search.' },
        around: {
          type: 'integer',
          minimum: 0,
          maximum: 5,
          description: 'read: passages before and after chunk to include (default 1).',
        },
        section: { type: 'string', description: 'read: a chapter title or number, e.g. "5.2" or "冻结".' },
        path: {
          type: 'string',
          description: 'add: a .docx, .xlsx or .pdf file or a folder, absolute or relative to your workspace.',
        },
      },
      required: ['op'],
    },
  },
  {
    name: 'manual_run',
    description:
      "Writes the product's user manual (Word) from its code and, when there is one, its standard requirement list (Excel). When somebody asks you for a user manual, or for the manual of one area such as the display, call op write at once, with what they want in data, also when they want something in a finished manual otherwise (change): Woody then deals out the work, checks every answer against the code, has every chapter read by a second reader and builds the Word file. A requirement list is not needed. Never write a user manual by hand, with scripts or with officecli instead. The other ops are for the pieces Woody hands you, and for working without it: survey shows the modules of the list or the checklists, the chapters of the company template and the configured build; start (data, and list when there is one) begins with your plan; next gives the next piece of work with everything it needs and how to hand it in; submit (unit, data) hands it in and says what is wrong with it; decide (file) takes what the user changed in the workbook of differences after they looked at the finished manual; update (list when there is one) brings a finished manual to the list and the code as they are now, and only gives out what changed; status shows the progress. Do what each answer says.",
    inputSchema: {
      type: 'object',
      properties: {
        op: { type: 'string', enum: MANUAL_OPS },
        list: {
          type: 'string',
          description:
            'write, survey, start, update: the standard requirement list (.xlsx), when the project has one. write finds one in the requirement folder by itself; "none" leaves it aside.',
        },
        sheet: {
          type: 'string',
          description: 'survey, start, update: the main sheet, when survey chose the wrong one.',
        },
        unit: {
          type: 'string',
          description:
            'submit: the unit id that next gave. next: only to read a chapter somebody else wrote (review-1).',
        },
        data: {
          type: 'object',
          description:
            'write: all of it can be left out: {"modules": ["<area to write, such as display>"] (none: the whole manual), "language": "zh" or "en" (only when the user asks for one; the user\'s standard decides otherwise), "types": ["<model names customers know>"], "output": "<full path>.docx", "build": "<Keil or IAR target, when the answer asks for one>", "wishes": "<what else the user asked for, beyond area and language, in their words>", "change": "<what the user wants otherwise in the manual there is, such as more detailed steps; modules then names the chapters>", "add": true (only when modules are to go into the finished manual, not in a file of their own)}. start, submit: an object in the form that survey or next describes. update: {"output": "<full path>.docx", "cover": [{"from", "to"}]} when they change.',
        },
        file: { type: 'string', description: 'decide: the workbook in which the user changed something.' },
        restart: {
          type: 'boolean',
          description:
            'write, start: true only when the user gives up the manual there is and wants it from the beginning.',
        },
      },
      required: ['op'],
    },
  },
  {
    name: 'todo_create',
    description:
      'Create a todo item. Pass email_ref when the task comes from an email so repeats stay deduplicated. due_at accepts epoch ms or an ISO 8601 string.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short imperative task title.' },
        notes: optionalString('Details, context or links.'),
        due_at: { description: 'Deadline: epoch ms or ISO 8601 string; omit when unknown.' },
        requester: {
          type: 'string',
          description:
            'Display name of the person asking for this task (prefer the Chinese name when the email has one).',
        },
        project: {
          type: 'string',
          description:
            'Project the task belongs to: the product, model or project name or code the email is about (e.g. "Virgo 06"). When it is one of the workbenches (email_snapshot_read lists them with the other names each goes by), use the workbench name; otherwise reuse the exact spelling of a project already on the list; omit when the email names none. A todo from a known thread inherits its project when omitted.',
        },
        status: {
          type: 'string',
          enum: ['pending', 'waiting'],
          description: '"waiting" when the task is blocked on an external confirmation (client reply, lab data...).',
        },
        blocked_reason: { type: 'string', description: 'Why it waits, e.g. "待客户确认固件方案后再执行".' },
        subtasks: {
          type: 'array',
          description: 'Concrete execution steps (2-5, short imperative lines) when the email lists them.',
          items: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
        },
        email_ref: {
          type: 'object',
          description:
            'Origin email for dedup/traceability. Missing subject, sender, time and thread are filled from the snapshot.',
          properties: {
            message_id: { type: 'string' },
            subject: { type: 'string' },
            from: { type: 'string' },
            received_at: { type: 'number' },
            thread_id: { type: 'string' },
          },
          required: ['message_id'],
        },
      },
      required: ['title'],
    },
  },
  {
    name: 'todo_update',
    description: 'Update a todo (title / notes / due_at / requester / project / status / subtasks) by id.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        notes: { type: 'string' },
        due_at: { description: 'Epoch ms or ISO 8601 string; null clears.' },
        requester: { type: 'string' },
        project: { type: 'string', description: 'Empty string clears.' },
        status: { type: 'string', enum: ['pending', 'waiting'] },
        blocked_reason: { type: 'string', description: 'Empty string clears.' },
        subtasks: {
          type: 'array',
          description: 'Replaces the whole step list.',
          items: {
            type: 'object',
            properties: { id: { type: 'string' }, text: { type: 'string' }, done: { type: 'boolean' } },
            required: ['text'],
          },
        },
      },
      required: ['id'],
    },
  },
  {
    name: 'todo_link_requirement',
    description:
      'Record which requirement (R1, R2, …) of your team handles a todo the user handed to the team, so the user sees its progress on the todo. Call it once, right after the requirement number exists. It changes nothing in Plane.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Todo id (from the hand-off message or todo_list).' },
        requirement: { type: 'string', description: 'Requirement number in your team, e.g. R1, R3.' },
      },
      required: ['id', 'requirement'],
    },
  },
  {
    name: 'todo_complete',
    description: 'Mark a todo done (or pending again with done=false) by id.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, done: { type: 'boolean', description: 'Defaults to true.' } },
      required: ['id'],
    },
  },
  {
    name: 'todo_delete',
    description: 'Delete a todo by id.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'email_snapshot_read',
    description:
      "Read unprocessed emails from the mailbox snapshot (refreshed automatically when older than 10 minutes). Call this first when scanning emails for tasks. The header names the mailbox owner (the user), the projects already on the todo list and the user's corrections of earlier scans; each email carries message_id, subject, sender, received_local, my_role (the user's place in the mail: to / cc / not_listed / sender / self / unknown), to / cc, automated, flagged, thread_todo (an existing todo of the same thread, with its project), latest_message (the new text) and quoted_history (older mail in the thread). Returns at most 15 per call: handle each one with todo_create (email_ref) or email_mark_skipped before calling again.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'email_mark_skipped',
    description:
      'Record emails returned by email_snapshot_read that need no new todo for the user, each with a reason, so later scans skip them and the user can review the decision. Pass message_id values verbatim.',
    inputSchema: {
      type: 'object',
      properties: {
        emails: {
          type: 'array',
          description: 'One entry per email (max 100 per call).',
          items: {
            type: 'object',
            properties: {
              message_id: { type: 'string' },
              reason: {
                type: 'string',
                enum: SKIP_REASONS,
                description:
                  "not_mine: the ask is someone else's; fyi: for information, nothing to do; automated: newsletter, notification or report; tracked: the thread already has a todo; other.",
              },
              owner: { type: 'string', description: 'For not_mine: whose task it is, e.g. "张三".' },
              note: { type: 'string', description: 'One short line on why, in the email language.' },
            },
            required: ['message_id', 'reason'],
          },
        },
      },
    },
  },
];

const TOOL_HANDLERS = {
  todo_list: toolTodoList,
  plane_item: toolPlaneItem,
  workbench_info: toolWorkbenchInfo,
  doc_standard: toolDocStandard,
  doc_library: toolDocLibrary,
  manual_run: toolManualRun,
  todo_create: toolTodoCreate,
  todo_update: toolTodoUpdate,
  todo_link_requirement: toolTodoLinkRequirement,
  todo_complete: toolTodoComplete,
  todo_delete: toolTodoDelete,
  email_snapshot_read: toolEmailSnapshotRead,
  email_mark_skipped: toolEmailMarkSkipped,
};

/**
 * A chat hands its model no more than 10,000 bytes of an answer and drops the middle of a longer
 * one, which is little more than 3,000 Chinese characters. So a long answer is given in parts, and
 * the model asks for the next one.
 */
const PART_MAX_BYTES = 9000;
/** Two calls at the same time must not take each other's parts. */
const KEPT_ANSWERS = 8;
/** Tools whose answers can be long. */
const LONG_TOOLS = new Set([
  'todo_list',
  'plane_item',
  'workbench_info',
  'doc_standard',
  'doc_library',
  'manual_run',
  'email_snapshot_read',
]);
const PART_PROPERTY = {
  type: 'string',
  description: 'Only to read on in a long answer: the number it names at its end, such as "3-2".',
};
/** Answer number to its parts. */
const longAnswers = new Map();
let answerCount = 0;

/** Text in pieces that fit, cut between lines, and inside a line only when it is too long itself. */
function partsOf(text) {
  const parts = [];
  let part = '';
  let size = 0;
  const add = (piece) => {
    const bytes = Buffer.byteLength(piece);
    if (part && size + bytes > PART_MAX_BYTES) {
      parts.push(part);
      part = '';
      size = 0;
    }
    part += piece;
    size += bytes;
  };
  for (const line of text.split(/(?<=\n)/)) {
    if (Buffer.byteLength(line) <= PART_MAX_BYTES) add(line);
    // Up to four bytes a character.
    else for (const piece of line.match(new RegExp(`.{1,${PART_MAX_BYTES / 4}}`, 'gsu'))) add(piece);
  }
  parts.push(part);
  return parts;
}

/** One part with the way to the next; `again` is how the tool is called for it. */
function partOf(answer, index) {
  const kept = longAnswers.get(answer);
  if (!kept || !kept.parts[index]) {
    throw new Error('this part is not at hand any more: make the call again without part');
  }
  const { parts, again } = kept;
  const at = `Part ${index + 1} of ${parts.length}`;
  const note =
    index === parts.length - 1
      ? `[${at}, the last one.]`
      : `[${at}. Read the rest before you go on: call ${again} part "${answer}-${index + 2}".]`;
  return `${parts[index].trimEnd()}\n\n${note}`;
}

/** Text as it is answered: whole, or its first part. */
function firstPartOf(name, params, text) {
  if (!LONG_TOOLS.has(name) || Buffer.byteLength(text) <= PART_MAX_BYTES) return text;
  const { required = [] } = TOOLS.find((tool) => tool.name === name).inputSchema;
  const again = [`${name} with`, ...required.map((key) => `${key} ${JSON.stringify(params[key])},`)].join(' ');
  answerCount += 1;
  longAnswers.set(answerCount, { parts: partsOf(text), again });
  longAnswers.delete(answerCount - KEPT_ANSWERS);
  return partOf(answerCount, 0);
}

/** The part of an earlier answer that a call asks for, or what the tool answers now. */
async function answerOf(name, params) {
  const wanted = LONG_TOOLS.has(name) && params.part ? /^(\d+)-(\d+)$/.exec(String(params.part).trim()) : null;
  if (wanted) return partOf(Number(wanted[1]), Number(wanted[2]) - 1);
  const result = await TOOL_HANDLERS[name](params);
  return firstPartOf(name, params, typeof result === 'string' ? result : JSON.stringify(result, null, 2));
}

/** A tool as the chat sees it. */
const shownTool = (tool) =>
  LONG_TOOLS.has(tool.name)
    ? {
        ...tool,
        inputSchema: { ...tool.inputSchema, properties: { ...tool.inputSchema.properties, part: PART_PROPERTY } },
      }
    : tool;

const send = (payload) => {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
};

const handleRequest = async (message) => {
  const { id, method, params } = message;
  if (method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'aionui-todo', version: '1.0.0' },
      },
    });
    return;
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return;
  if (method === 'ping') {
    send({ jsonrpc: '2.0', id, result: {} });
    return;
  }
  if (method === 'tools/list') {
    send({ jsonrpc: '2.0', id, result: { tools: TOOLS.filter((tool) => isOffered(tool.name)).map(shownTool) } });
    return;
  }
  if (method === 'tools/call') {
    const name = params && params.name;
    if (!isOffered(name) || !TOOL_HANDLERS[name]) {
      send({ jsonrpc: '2.0', id, error: { code: -32602, message: `unknown tool: ${name}` } });
      return;
    }
    const given = params.arguments || {};
    const reply = (text, isError) =>
      send({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text }], ...(isError ? { isError } : {}) },
      });
    try {
      reply(await answerOf(name, given), false);
    } catch (error) {
      reply(firstPartOf(name, given, `error: ${error && error.message ? error.message : String(error)}`), true);
    }
    return;
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } });
  }
};

const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on('line', (line) => {
  const text = line.trim();
  if (!text) return;
  let message;
  try {
    message = JSON.parse(text);
  } catch (error) {
    log(`ignoring malformed stdin line: ${error && error.message ? error.message : error}`);
    return;
  }
  handleRequest(message).catch((error) => {
    log(`request handler failed: ${error && error.stack ? error.stack : error}`);
  });
});

rl.on('close', () => process.exit(0));
log(`started (db=${dbPath || 'unset'}, snapshot=${snapshotPath || 'unset'})`);
