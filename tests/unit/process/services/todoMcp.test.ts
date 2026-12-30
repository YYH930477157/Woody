import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface, type Interface } from 'node:readline';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

type McpReply = {
  result: {
    tools?: {
      name: string;
      description?: string;
      inputSchema: { properties: { status?: { enum: string[] }; images?: { type: string } } };
    }[];
    content?: { text: string }[];
    isError?: boolean;
  };
};

let child: ChildProcessWithoutNullStreams;
let lines: Interface;
let todoDir: string;
let requestId = 0;

function startServer(env: NodeJS.ProcessEnv = {}): void {
  child = spawn(process.execPath, [path.resolve('resources/bundled-mcp/todo-mcp/index.js')], {
    env: { ...process.env, AIONUI_TODO_DIR: todoDir, AIONUI_TODO_EMAIL_SCRIPT: '', ...env },
    windowsHide: true,
  });
  lines = createInterface({ input: child.stdout });
}

async function stopServer(): Promise<void> {
  const exited = once(child, 'exit');
  child.stdin.end();
  await exited;
  lines.close();
}

beforeEach(() => {
  todoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aionui-todo-mcp-test-'));
  startServer();
});

afterEach(async () => {
  await stopServer();
  fs.rmSync(todoDir, { recursive: true, force: true });
});

async function request(method: string, params?: unknown): Promise<McpReply> {
  const response = once(lines, 'line');
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: ++requestId, method, params })}\n`);
  const [line] = await response;
  return JSON.parse(line as string) as McpReply;
}

async function readBody(incoming: IncomingMessage): Promise<{ identifier?: string }> {
  let raw = '';
  for await (const chunk of incoming) raw += String(chunk);
  return JSON.parse(raw) as { identifier?: string };
}

async function callTool(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const reply = await request('tools/call', { name, arguments: args });
  return reply.result.content![0].text;
}

function writeSnapshot(emails: Array<{ message_id: string; subject: string }>, fetchedAt = Date.now()): void {
  fs.writeFileSync(
    path.join(todoDir, 'emails.json'),
    JSON.stringify({ fetched_at: fetchedAt, source: 'test', emails })
  );
}

/** Restart the server with a fake Outlook export that records its -Days argument. */
async function restartWithEmailScript(): Promise<string> {
  const marker = path.join(todoDir, 'fetched.marker');
  const script = path.join(todoDir, 'fetch-outlook.ps1');
  fs.writeFileSync(
    script,
    [
      'param([string]$OutFile, [int]$Days)',
      `Set-Content -LiteralPath '${marker}' -Value $Days`,
      '$now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()',
      `$json = '{"fetched_at":' + $now + ',"source":"test","emails":[{"message_id":"new@test","subject":"New"}]}'`,
      '[System.IO.File]::WriteAllText($OutFile, $json)',
    ].join('\r\n')
  );
  await stopServer();
  startServer({ AIONUI_TODO_EMAIL_SCRIPT: script });
  return marker;
}

describe('bundled Todo MCP', () => {
  it('advertises and applies the waiting status filter', async () => {
    const reply = await request('tools/list');
    expect(
      reply.result.tools?.find((tool) => tool.name === 'todo_list')?.inputSchema.properties.status?.enum
    ).toContain('waiting');
    await request('tools/call', { name: 'todo_create', arguments: { title: 'Waiting task', status: 'waiting' } });
    await request('tools/call', { name: 'todo_create', arguments: { title: 'Active task' } });

    const filtered = await request('tools/call', { name: 'todo_list', arguments: { status: 'waiting' } });

    expect(filtered.result.content?.[0].text).toContain('Waiting task');
    expect(filtered.result.content?.[0].text).not.toContain('Active task');
  });

  it('offers and runs only the tools a program asks for', async () => {
    await stopServer();
    startServer({ AIONUI_TODO_TOOLS: 'manual_run, doc_standard' });

    const names = (await request('tools/list')).result.tools?.map((tool) => tool.name);
    expect(names?.toSorted()).toEqual(['doc_standard', 'manual_run']);
    const refused = (await request('tools/call', { name: 'todo_create', arguments: { title: 'Not here' } })) as {
      error?: { message: string };
    };
    expect(refused.error?.message).toBe('unknown tool: todo_create');
  });

  it('removes the waiting reason from the persisted item when marked pending', async () => {
    const created = await request('tools/call', {
      name: 'todo_create',
      arguments: { title: 'Reply', status: 'waiting', blocked_reason: 'Approval' },
    });
    const { todo } = JSON.parse(created.result.content![0].text) as { todo: { id: string } };

    await request('tools/call', { name: 'todo_complete', arguments: { id: todo.id, done: false } });

    const stored = JSON.parse(fs.readFileSync(path.join(todoDir, 'todo.json'), 'utf8')) as {
      todos: { status: string; completed_at: number | null; blocked_reason?: string }[];
    };
    expect(stored.todos[0]).toMatchObject({ status: 'pending', completed_at: null });
    expect(stored.todos[0].blocked_reason).toBeUndefined();
  });

  it('keeps one spelling per project and filters the list by it', async () => {
    const created = JSON.parse(await callTool('todo_create', { title: 'Firmware review', project: '  Virgo   06 ' }));
    await callTool('todo_create', { title: 'Other work' });

    expect(created.todo.project).toBe('Virgo 06');
    const listed = await callTool('todo_list', { project: 'Virgo 06' });
    expect(listed).toContain('Firmware review');
    expect(listed).not.toContain('Other work');
    // A workbench and its agents may spell the project differently.
    expect(await callTool('todo_list', { project: 'virgo06' })).toContain('Firmware review');
    expect(await callTool('todo_list', { project: 'Ｖｉｒｇｏ-06' })).toContain('Firmware review');
    expect(await callTool('todo_list', { project: 'Virgo 07' })).not.toContain('Firmware review');

    await callTool('todo_update', { id: created.todo.id, project: '' });
    expect(readStoreFile().todos[0]).not.toHaveProperty('project');
  });

  it('reports a missing item without creating a todo', async () => {
    const reply = await request('tools/call', { name: 'todo_complete', arguments: { id: 'missing', done: false } });

    expect(JSON.parse(reply.result.content![0].text)).toEqual({ updated: false, reason: 'not found' });
  });

  it('leaves Plane work items to the app, which writes them back to Plane', async () => {
    const created = JSON.parse(await callTool('todo_create', { title: 'Plane item' }));
    const stored = readStoreFile();
    stored.todos[0] = {
      ...stored.todos[0],
      source: 'plane',
      plane_ref: { connection_id: 'c1', issue_id: 'i1', project_id: 'p1', identifier: 'BC-1' },
    };
    fs.writeFileSync(path.join(todoDir, 'todo.json'), JSON.stringify(stored));

    const updated = JSON.parse(await callTool('todo_update', { id: created.todo.id, title: 'Renamed' }));
    const completed = JSON.parse(await callTool('todo_complete', { id: created.todo.id, done: true }));
    const deleted = JSON.parse(await callTool('todo_delete', { id: created.todo.id }));

    expect(updated).toMatchObject({ updated: false, reason: expect.stringContaining('Plane work item') });
    expect(completed).toMatchObject({ updated: false, reason: expect.stringContaining('Plane work item') });
    expect(deleted).toMatchObject({ deleted: false, reason: expect.stringContaining('Plane work item') });
    expect(readStoreFile().todos[0]).toMatchObject({ title: 'Plane item', status: 'pending' });
  });

  it('links a handed-off todo (including a Plane work item) to a requirement and upper-cases the key', async () => {
    const tools = (await request('tools/list')).result.tools?.map((tool) => tool.name);
    expect(tools).toContain('todo_link_requirement');

    const local = JSON.parse(await callTool('todo_create', { title: 'Local handed todo' }));
    const plane = JSON.parse(await callTool('todo_create', { title: 'Plane handed todo' }));
    const stored = readStoreFile();
    stored.todos[0] = {
      ...stored.todos[0],
      handoff: { team_id: 'team-1', team_name: '北辰 A1', at: 1000 },
    };
    stored.todos[1] = {
      ...stored.todos[1],
      source: 'plane',
      plane_ref: { connection_id: 'c1', issue_id: 'i1', project_id: 'p1', identifier: 'BC-1' },
      handoff: { team_id: 'team-1', team_name: '北辰 A1', at: 2000 },
    };
    fs.writeFileSync(path.join(todoDir, 'todo.json'), JSON.stringify(stored));

    const linkedLocal = JSON.parse(await callTool('todo_link_requirement', { id: local.todo.id, requirement: ' r3 ' }));
    const linkedPlane = JSON.parse(await callTool('todo_link_requirement', { id: plane.todo.id, requirement: 'R12' }));

    expect(linkedLocal).toMatchObject({
      linked: true,
      todo: { id: local.todo.id, handoff: { team_id: 'team-1', requirement_key: 'R3', linked_at: expect.any(Number) } },
    });
    expect(linkedPlane).toMatchObject({
      linked: true,
      todo: {
        id: plane.todo.id,
        handoff: { team_id: 'team-1', requirement_key: 'R12', linked_at: expect.any(Number) },
      },
    });
    expect(readStoreFile().todos[0].handoff?.requirement_key).toBe('R3');
    expect(readStoreFile().todos[1].handoff?.requirement_key).toBe('R12');
  });

  it('refuses todo_link_requirement for unhanded, missing or malformed requirement keys', async () => {
    const unhanded = JSON.parse(await callTool('todo_create', { title: 'Not handed off' }));

    const noHandoff = JSON.parse(await callTool('todo_link_requirement', { id: unhanded.todo.id, requirement: 'R1' }));
    const missing = JSON.parse(await callTool('todo_link_requirement', { id: 'missing', requirement: 'R1' }));
    const invalidKey = await request('tools/call', {
      name: 'todo_link_requirement',
      arguments: { id: unhanded.todo.id, requirement: 'X1' },
    });

    expect(noHandoff).toEqual({ linked: false, reason: 'this todo was not handed to a team' });
    expect(missing).toEqual({ linked: false, reason: 'not found' });
    expect(invalidKey.result.isError).toBe(true);
  });
});

describe('bundled Todo MCP email snapshot', () => {
  it('stops returning emails once they are marked skipped', async () => {
    writeSnapshot([
      { message_id: 'm1', subject: 'Newsletter' },
      { message_id: 'm2', subject: 'Report' },
    ]);

    const marked = JSON.parse(await callTool('email_mark_skipped', { message_ids: ['m1', 'm1', 'unknown'] }));
    const text = await callTool('email_snapshot_read');

    expect(marked).toEqual({ marked: 1, already_processed: 0, unknown: ['unknown'] });
    expect(text).toContain('"m2"');
    expect(text).not.toContain('"m1"');
  });

  it('reaches emails beyond the first batch after the batch is handled', async () => {
    writeSnapshot(Array.from({ length: 16 }, (_, index) => ({ message_id: `m${index}`, subject: `S${index}` })));

    const first = await callTool('email_snapshot_read');
    await callTool('email_mark_skipped', { message_ids: Array.from({ length: 15 }, (_, index) => `m${index}`) });
    const second = await callTool('email_snapshot_read');

    expect(first).toContain('1 more unprocessed email(s) remain');
    expect(first).not.toContain('"m15"');
    expect(second).toContain('"m15"');
    expect(second).toContain('No more unprocessed emails');
  });

  it('reads a fresh snapshot without rerunning the email export', async () => {
    const marker = await restartWithEmailScript();
    writeSnapshot([{ message_id: 'm1', subject: 'Fresh' }]);

    const text = await callTool('email_snapshot_read');

    expect(text).toContain('"m1"');
    expect(fs.existsSync(marker)).toBe(false);
  });

  it.runIf(process.platform === 'win32')(
    'refreshes a stale snapshot through the email export before reading',
    async () => {
      const marker = await restartWithEmailScript();
      writeSnapshot([{ message_id: 'old', subject: 'Old' }], 0);

      const text = await callTool('email_snapshot_read');

      expect(text).toContain('"new@test"');
      expect(text).not.toContain('"old"');
      expect(fs.readFileSync(marker, 'utf8').trim()).toBe('3');
      const store = JSON.parse(fs.readFileSync(path.join(todoDir, 'todo.json'), 'utf8')) as {
        last_scan_status: string;
      };
      expect(store.last_scan_status).toBe('snapshot-ok');
    },
    60_000
  );
});

type PresentedEmail = {
  message_id: string;
  my_role: string;
  to?: string;
  automated?: boolean;
  thread_todo?: { id: string; title: string; project?: string };
  latest_message: string;
  quoted_history?: string;
};

const ME = { name: '李国强', address: 'lgq@corp.com' };
const ZHANG = { name: '张三', address: 'zs@corp.com' };

function writeMailbox(emails: Array<Record<string, unknown>>): void {
  fs.writeFileSync(
    path.join(todoDir, 'emails.json'),
    JSON.stringify({
      fetched_at: Date.now(),
      source: 'test',
      mailbox: { names: [ME.name], addresses: ['/o=Corp/cn=Recipients/cn=lgq', ME.address] },
      emails: emails.map((email) => ({ subject: 'Subject', received_at: 1_700_000_000_000, ...email })),
    })
  );
}

function readStoreFile(): {
  todos: Array<{
    id: string;
    source?: string;
    email_ref?: { thread_id?: string; subject?: string };
    plane_ref?: Record<string, unknown>;
    handoff?: { team_id: string; team_name: string; at: number; requirement_key?: string; linked_at?: number };
  }>;
  skipped_emails?: Array<Record<string, unknown>>;
} {
  return JSON.parse(fs.readFileSync(path.join(todoDir, 'todo.json'), 'utf8'));
}

async function readBatch(): Promise<{ header: string; emails: Map<string, PresentedEmail> }> {
  const text = await callTool('email_snapshot_read');
  const start = text.indexOf('\n[');
  const emails = JSON.parse(text.slice(start + 1)) as PresentedEmail[];
  return { header: text.slice(0, start), emails: new Map(emails.map((email) => [email.message_id, email])) };
}

describe('bundled Todo MCP email ownership', () => {
  it("states the user's role in each email", async () => {
    writeMailbox([
      { message_id: 'to-me', from_name: '王经理', to: [ME], cc: [] },
      { message_id: 'cc-me', from_name: '王经理', to: [ZHANG], cc: [ME] },
      { message_id: 'exchange', from_name: '王经理', to: [{ name: '', address: '/O=Corp/cn=Recipients/cn=lgq' }] },
      { message_id: 'via-list', from_name: '王经理', to: [{ name: 'All Staff', address: 'all@corp.com' }], cc: [] },
      { message_id: 'sent', from_name: ME.name, from_address: ME.address, to: [ZHANG], cc: [] },
      { message_id: 'note-to-self', from_name: ME.name, from_address: ME.address, to: [ME], cc: [] },
      { message_id: 'old-export', from_name: '王经理' },
    ]);

    const { header, emails } = await readBatch();

    expect(header).toContain('Mailbox owner ("me"): 李国强, lgq@corp.com');
    expect(Object.fromEntries([...emails].map(([id, email]) => [id, email.my_role]))).toEqual({
      'to-me': 'to',
      'cc-me': 'cc',
      exchange: 'to',
      'via-list': 'not_listed',
      sent: 'sender',
      'note-to-self': 'self',
      'old-export': 'unknown',
    });
    expect(emails.get('cc-me')?.to).toBe('张三');
    expect(emails.get('to-me')?.to).toBe('李国强 (me)');
  });

  it('separates the newest message from the quoted thread', async () => {
    writeMailbox([
      {
        message_id: 'reply',
        to: [ME],
        body_preview:
          '张三，请周五前提交测试报告。\r\n\r\n发件人: 李国强 <lgq@corp.com>\r\n发送时间: 2026年10月18日 10:00\r\n主题: 测试\r\n\r\n请大家确认排期。',
      },
      {
        message_id: 'outlook-en',
        to: [ME],
        body_preview:
          'Please review the draft.\n________________________________\nFrom: Tom\nSent: Monday\nFix the build.',
      },
      { message_id: 'plain', to: [ME], body_preview: 'No history here.' },
    ]);

    const { emails } = await readBatch();

    expect(emails.get('reply')?.latest_message).toBe('张三，请周五前提交测试报告。');
    expect(emails.get('reply')?.quoted_history).toContain('请大家确认排期');
    expect(emails.get('outlook-en')?.latest_message).toBe('Please review the draft.');
    expect(emails.get('outlook-en')?.quoted_history).toContain('Fix the build.');
    expect(emails.get('plain')?.latest_message).toBe('No history here.');
    expect(emails.get('plain')?.quoted_history).toBeUndefined();
  });

  it('flags mailing-list and no-reply mail as automated', async () => {
    writeMailbox([
      { message_id: 'list', to: [ME], list_headers: ['List-Unsubscribe: <mailto:u@news.com>'] },
      { message_id: 'noreply', to: [ME], from_address: 'no-reply@system.com' },
      { message_id: 'person', to: [ME], from_address: 'wang@corp.com', list_headers: ['Auto-Submitted: no'] },
    ]);

    const { emails } = await readBatch();

    expect(emails.get('list')?.automated).toBe(true);
    expect(emails.get('noreply')?.automated).toBe(true);
    expect(emails.get('person')?.automated).toBeUndefined();
  });

  it('logs why emails were skipped and keeps the log through later writes', async () => {
    writeMailbox([
      { message_id: 'theirs', subject: 'RE: 样机反馈', from_name: '王经理', to: [ZHANG], cc: [ME], thread_id: 'T1' },
      { message_id: 'legacy', subject: 'Digest', from_address: 'news@x.com', to: [ME] },
    ]);

    const marked = JSON.parse(
      await callTool('email_mark_skipped', {
        emails: [{ message_id: 'theirs', reason: 'not_mine', owner: '张三', note: '王经理让张三整理' }],
        message_ids: ['legacy'],
      })
    );
    await callTool('todo_create', { title: 'Unrelated' });

    expect(marked).toEqual({ marked: 2, already_processed: 0, unknown: [] });
    expect(readStoreFile().skipped_emails).toEqual([
      expect.objectContaining({
        message_id: 'theirs',
        subject: 'RE: 样机反馈',
        from: '王经理',
        thread_id: 'T1',
        reason: 'not_mine',
        owner: '张三',
        note: '王经理让张三整理',
        by: 'scan',
      }),
      expect.objectContaining({ message_id: 'legacy', from: 'news@x.com', reason: 'other' }),
    ]);
  });

  it('links later mail of a thread to the todo already made from it', async () => {
    writeMailbox([{ message_id: 'first', subject: '评审方案', from_name: '王经理', to: [ME], thread_id: 'T9' }]);
    const created = JSON.parse(
      await callTool('todo_create', { title: '评审方案', email_ref: { message_id: 'first' } })
    );
    writeMailbox([
      { message_id: 'reply', subject: 'RE: 评审方案', to: [ME], thread_id: 'T9' },
      { message_id: 'other', subject: '别的事', to: [ME], thread_id: 'T2' },
    ]);

    const { emails } = await readBatch();

    expect(readStoreFile().todos[0].email_ref).toMatchObject({ subject: '评审方案', thread_id: 'T9' });
    expect(emails.get('reply')?.thread_todo).toMatchObject({ id: created.todo.id, title: '评审方案' });
    expect(emails.get('other')?.thread_todo).toBeUndefined();
  });

  it('lists the projects in use and gives later mail of a thread its project', async () => {
    writeMailbox([{ message_id: 'first', subject: 'Virgo 06 样机反馈', to: [ME], thread_id: 'T5' }]);
    await callTool('todo_create', { title: '回复样机反馈', project: 'Virgo 06', email_ref: { message_id: 'first' } });
    await callTool('todo_create', { title: '准备评审', project: 'Aries 2' });
    writeMailbox([{ message_id: 'reply', subject: 'RE: Virgo 06 样机反馈', to: [ME], thread_id: 'T5' }]);

    const { header, emails } = await readBatch();

    const projectsLine = header.split('\n').find((line) => line.startsWith('Projects already on the todo list'));
    expect(projectsLine).toContain('Virgo 06');
    expect(projectsLine).toContain('Aries 2');
    expect(emails.get('reply')?.thread_todo).toMatchObject({ project: 'Virgo 06' });

    const later = JSON.parse(
      await callTool('todo_create', { title: '确认新版本', email_ref: { message_id: 'reply' } })
    );
    expect(later.todo.project).toBe('Virgo 06');
  });

  it("shows the user's corrections to later scans, newest first", async () => {
    fs.writeFileSync(
      path.join(todoDir, 'todo.json'),
      JSON.stringify({
        version: 1,
        todos: [],
        processed_message_ids: [],
        scan_feedback: [
          { verdict: 'not_mine', subject: '周报汇总', from: '王经理', owner: '张三', at: 1 },
          { verdict: 'mine', subject: '审批单', from: 'OA', at: 2 },
        ],
      })
    );
    writeMailbox([{ message_id: 'm1', to: [ME] }]);

    const { header } = await readBatch();

    expect(header).toContain(`NOT the user's todo: "周报汇总" from 王经理 (it is 张三's)`);
    expect(header).toContain(`IS the user's todo (an earlier scan skipped it): "审批单" from OA`);
    expect(header.indexOf('审批单')).toBeLessThan(header.indexOf('周报汇总'));
  });

  it('reads a Plane work item through Woody, which keeps the token', async () => {
    const seen: { auth?: string; body: unknown }[] = [];
    const woody = createServer((incoming, response) => {
      void readBody(incoming).then((body) => {
        seen.push({ auth: incoming.headers.authorization, body });
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(
          JSON.stringify(
            body.identifier === 'BC-404'
              ? { text: 'Plane has no such work item, or the user cannot see it.', error: true }
              : { text: 'BC-2 · defect · 显示屏偶发花屏' }
          )
        );
      });
    });
    await new Promise<void>((resolve) => woody.listen(0, '127.0.0.1', resolve));
    const address = woody.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      // Without Woody's endpoint the tool says so instead of failing silently.
      const offline = await request('tools/call', { name: 'plane_item', arguments: { identifier: 'BC-2' } });
      expect(offline.result.isError).toBe(true);
      expect(offline.result.content![0].text).toContain('Woody did not pass');

      await stopServer();
      startServer({ AIONUI_TODO_RPC_PORT: String(port), AIONUI_TODO_RPC_TOKEN: 'secret-for-test' });
      const listedTools = (await request('tools/list')).result.tools!;
      const planeTool = listedTools.find((tool) => tool.name === 'plane_item');
      expect(planeTool?.inputSchema.properties.images?.type).toBe('boolean');
      expect(planeTool?.description).toContain('[image n]');

      expect(await callTool('plane_item', { identifier: ' BC-2 ', url: '' })).toBe('BC-2 · defect · 显示屏偶发花屏');
      expect(seen[0]).toEqual({
        auth: 'Bearer secret-for-test',
        body: { action: 'plane_item', identifier: 'BC-2' },
      });

      expect(await callTool('plane_item', { identifier: 'BC-2', images: true })).toBe('BC-2 · defect · 显示屏偶发花屏');
      expect(seen[1]).toEqual({
        auth: 'Bearer secret-for-test',
        body: { action: 'plane_item', identifier: 'BC-2', images: true },
      });

      await callTool('plane_item', { identifier: 'BC-2', images: false });
      expect(seen[2]).toEqual({
        auth: 'Bearer secret-for-test',
        body: { action: 'plane_item', identifier: 'BC-2' },
      });

      const missing = await request('tools/call', { name: 'plane_item', arguments: { identifier: 'BC-404' } });
      expect(missing.result).toMatchObject({ isError: true });
      expect(missing.result.content![0].text).toContain('no such work item');

      const empty = await request('tools/call', { name: 'plane_item', arguments: {} });
      expect(empty.result.content![0].text).toContain('METER-12');
      expect(seen).toHaveLength(4);
    } finally {
      await new Promise<void>((resolve) => woody.close(() => resolve()));
    }
  });

  it('asks Woody for the document standard of a kind, and refuses unknown kinds itself', async () => {
    const seen: unknown[] = [];
    const woody = createServer((incoming, response) => {
      void readBody(incoming).then((body) => {
        seen.push(body);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ text: 'Document standard for the user manual (manual)' }));
      });
    });
    await new Promise<void>((resolve) => woody.listen(0, '127.0.0.1', resolve));
    const address = woody.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      await stopServer();
      startServer({ AIONUI_TODO_RPC_PORT: String(port), AIONUI_TODO_RPC_TOKEN: 'secret-for-test' });
      const tools = (await request('tools/list')).result.tools!.map((tool) => tool.name);
      expect(tools).toContain('doc_standard');

      expect(await callTool('doc_standard', { kind: ' manual ' })).toBe(
        'Document standard for the user manual (manual)'
      );
      const unknown = await request('tools/call', { name: 'doc_standard', arguments: { kind: 'spec' } });
      expect(unknown.result.isError).toBe(true);
      expect(unknown.result.content![0].text).toContain('give kind: manual (user manual)');
      expect(seen).toEqual([{ action: 'doc_standard', kind: 'manual' }]);
    } finally {
      await new Promise<void>((resolve) => woody.close(() => resolve()));
    }
  });

  it('forwards doc_library calls with the session workspace, dropping bad numbers', async () => {
    const seen: unknown[] = [];
    const woody = createServer((incoming, response) => {
      void readBody(incoming).then((body) => {
        seen.push(body);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ text: 'Document library search: 冻结' }));
      });
    });
    await new Promise<void>((resolve) => woody.listen(0, '127.0.0.1', resolve));
    const address = woody.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const workspace = path.join(todoDir, 'meter-project');
    try {
      await stopServer();
      startServer({
        AIONUI_TODO_RPC_PORT: String(port),
        AIONUI_TODO_RPC_TOKEN: 'secret-for-test',
        AIONUI_WORKSPACE: workspace,
      });
      const tools = (await request('tools/list')).result.tools!.map((tool) => tool.name);
      expect(tools).toContain('doc_library');

      expect(await callTool('doc_library', { op: 'search', query: ' 冻结 ', k: 4, chunk: '', around: false })).toBe(
        'Document library search: 冻结'
      );
      expect(await callTool('doc_library', { op: 'read', doc: 'd1', chunk: -1, around: 'x' })).toBe(
        'Document library search: 冻结'
      );
      const bad = await request('tools/call', { name: 'doc_library', arguments: { op: 'drop' } });
      expect(bad.result.isError).toBe(true);
      expect(seen).toEqual([
        { action: 'doc_library', op: 'search', query: '冻结', k: 4, workspace },
        { action: 'doc_library', op: 'read', doc: 'd1', workspace },
      ]);
    } finally {
      await new Promise<void>((resolve) => woody.close(() => resolve()));
    }
  });

  it('forwards manual_run calls, also when the data comes as JSON text', async () => {
    const seen: unknown[] = [];
    const woody = createServer((incoming, response) => {
      void readBody(incoming).then((body) => {
        seen.push(body);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ text: 'Not saved: R12', error: true }));
      });
    });
    await new Promise<void>((resolve) => woody.listen(0, '127.0.0.1', resolve));
    const address = woody.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const workspace = path.join(todoDir, 'meter-project');
    try {
      await stopServer();
      startServer({
        AIONUI_TODO_RPC_PORT: String(port),
        AIONUI_TODO_RPC_TOKEN: 'secret-for-test',
        AIONUI_WORKSPACE: workspace,
      });
      const submit = (data: unknown) =>
        request('tools/call', {
          name: 'manual_run',
          arguments: { op: 'submit', unit: ' check-1-1 ', data, skip: false },
        });
      const refused = await submit({ results: [] });
      expect(refused.result).toMatchObject({ isError: true, content: [{ text: 'error: Not saved: R12' }] });
      await submit('{"results": []}');
      expect((await submit('{results')).result.isError).toBe(true);
      expect((await request('tools/call', { name: 'manual_run', arguments: { op: 'drop' } })).result.isError).toBe(
        true
      );
      const sent = { action: 'manual_run', op: 'submit', unit: 'check-1-1', data: { results: [] }, workspace };
      expect(seen).toEqual([sent, sent]);
    } finally {
      await new Promise<void>((resolve) => woody.close(() => resolve()));
    }
  });

  describe('long answers', () => {
    // More than a chat hands on in one piece, and one line that is too long by itself.
    const long = [
      ...Array.from({ length: 300 }, (_, at) => `第 ${at} 行：显示模式的说明`),
      '长'.repeat(5000),
      '完',
    ].join('\n');
    const PART = /\n\n\[Part (\d+) of (\d+)(?:\. .* part "([\d-]+)"\.|, the last one\.)\]$/;
    let woody: ReturnType<typeof createServer>;

    beforeEach(async () => {
      woody = createServer((_incoming, reply) => {
        reply.setHeader('content-type', 'application/json');
        reply.end(JSON.stringify({ text: long }));
      }).listen(0, '127.0.0.1');
      await once(woody, 'listening');
      await stopServer();
      startServer({
        AIONUI_TODO_RPC_PORT: String((woody.address() as AddressInfo).port),
        AIONUI_TODO_RPC_TOKEN: 'secret-token',
      });
    });
    afterEach(() => void woody.close());

    it('come in parts that a chat hands on whole, with nothing lost', async () => {
      const texts: string[] = [];
      let part: string | undefined;
      do {
        // oxlint-disable-next-line no-await-in-loop -- each part names the next
        const text = await callTool('manual_run', { op: 'next', ...(part ? { part } : {}) });
        expect(Buffer.byteLength(text)).toBeLessThan(9_500);
        part = PART.exec(text)?.[3];
        texts.push(text.replace(PART, ''));
      } while (part);

      expect(texts.length).toBeGreaterThan(2);
      expect(texts.join('').replaceAll('\n', '')).toBe(long.replaceAll('\n', ''));
    });

    it('say how to go on with the tool that gave them', async () => {
      expect(await callTool('manual_run', { op: 'next', unit: 'write-2' })).toContain(
        'Read the rest before you go on: call manual_run with op "next", part "1-2".'
      );
    });

    it('do not mix up the parts of two calls', async () => {
      const [, first] = PART.exec(await callTool('manual_run', { op: 'survey' }))!.slice(2);
      await callTool('doc_library', { op: 'read', doc: 'spec' });

      expect(await callTool('manual_run', { op: 'survey', part: first })).toContain('[Part 2 of');
      expect(first).toBe('1-2');
    });

    it('ask for the call again when a part is not kept any more', async () => {
      expect(await callTool('manual_run', { op: 'next', part: '7-2' })).toBe(
        'error: this part is not at hand any more: make the call again without part'
      );
    });
  });

  it('asks Woody for the workbench of its workspace, or of the name given', async () => {
    const seen: unknown[] = [];
    const woody = createServer((incoming, response) => {
      void readBody(incoming).then((body) => {
        seen.push(body);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ text: 'Workbench: 北辰 A1' }));
      });
    });
    await new Promise<void>((resolve) => woody.listen(0, '127.0.0.1', resolve));
    const address = woody.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const workspace = path.join(todoDir, 'beichen-a1');
    try {
      await stopServer();
      startServer({
        AIONUI_TODO_RPC_PORT: String(port),
        AIONUI_TODO_RPC_TOKEN: 'secret-for-test',
        AIONUI_WORKSPACE: workspace,
      });
      const tools = (await request('tools/list')).result.tools!.map((tool) => tool.name);
      expect(tools).toContain('workbench_info');

      expect(await callTool('workbench_info')).toBe('Workbench: 北辰 A1');
      expect(await callTool('workbench_info', { name: ' 北辰A1 ' })).toBe('Workbench: 北辰 A1');
      expect(seen).toEqual([
        { action: 'workbench', workspace },
        { action: 'workbench', name: '北辰A1', workspace },
      ]);
    } finally {
      await new Promise<void>((resolve) => woody.close(() => resolve()));
    }
  });

  it('puts the workbench list Woody gives into the email scan header', async () => {
    const seen: unknown[] = [];
    const directory = "The user's workbenches, one per project.\n- 北辰 A1 — also called: BC-A1";
    const woody = createServer((incoming, response) => {
      void readBody(incoming).then((body) => {
        seen.push(body);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ text: directory }));
      });
    });
    await new Promise<void>((resolve) => woody.listen(0, '127.0.0.1', resolve));
    const address = woody.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      await stopServer();
      startServer({ AIONUI_TODO_RPC_PORT: String(port), AIONUI_TODO_RPC_TOKEN: 'secret-for-test' });
      writeMailbox([{ message_id: 'm1', subject: 'BC-A1 样机反馈', to: [ME] }]);

      const { header } = await readBatch();

      expect(header).toContain('- 北辰 A1 — also called: BC-A1');
      expect(seen).toEqual([{ action: 'workbench_directory' }]);
    } finally {
      await new Promise<void>((resolve) => woody.close(() => resolve()));
    }
  });

  it('still reads the email batch when Woody cannot give the workbench list', async () => {
    const woody = createServer((_incoming, response) => {
      response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: 'backend down' }));
    });
    await new Promise<void>((resolve) => woody.listen(0, '127.0.0.1', resolve));
    const address = woody.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      await stopServer();
      startServer({ AIONUI_TODO_RPC_PORT: String(port), AIONUI_TODO_RPC_TOKEN: 'secret-for-test' });
      writeMailbox([{ message_id: 'm1', subject: '评审方案', to: [ME] }]);

      const { header, emails } = await readBatch();

      expect(header).not.toContain('workbenches');
      expect(emails.has('m1')).toBe(true);
    } finally {
      await new Promise<void>((resolve) => woody.close(() => resolve()));
    }
  });
});
