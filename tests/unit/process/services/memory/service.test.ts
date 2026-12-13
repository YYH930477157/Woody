import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryService } from '@process/services/memory/service';
import { legacyMemoryDirectory, memoryDirectory } from '@process/services/memory/paths';

type Row = { id: string; type: string; source?: string; modified_at: number; extra: Record<string, unknown> };
type Message = { id: string; msg_id: string; position: string; type: string; hidden: boolean; content: unknown };

// Polling observes state transitions and must remain sequential.
/* eslint-disable no-await-in-loop */
let root: string;
let clock: number;
const MINUTE = 60_000;

/** A small AionCore: conversations, hidden turns that finish after a few polls, cancel. */
function backend(answer: () => string) {
  const rows = new Map<string, Row>();
  const messages = new Map<string, Message[]>();
  const turns = new Map<string, { turnId: string; polls: number; cancelled: boolean }>();
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  let pollsPerTurn = 2;
  const request = async <T>(method: string, requestPath: string, body?: unknown): Promise<T> => {
    calls.push({ method, path: requestPath, body });
    const [route, query = ''] = requestPath.split('?');
    if (method === 'GET' && route === '/api/conversations')
      return { items: [...rows.values()].toSorted((a, b) => b.modified_at - a.modified_at) } as T;
    const match = /^\/api\/conversations\/([^/]+)(\/messages|\/cancel)?$/.exec(route);
    if (!match) throw new Error(`Unexpected ${method} ${requestPath}`);
    const id = decodeURIComponent(match[1]);
    const row = rows.get(id);
    if (!row) throw new Error('404');
    const turn = turns.get(id);
    if (!match[2] && method === 'GET') {
      if (turn && !turn.cancelled && turn.polls > 0 && --turn.polls === 0) {
        const list = messages.get(id) ?? [];
        list.push({
          id: `a${list.length}`,
          msg_id: `a${list.length}`,
          position: 'left',
          type: 'text',
          hidden: false,
          content: { content: answer() },
        });
        messages.set(id, list);
        row.modified_at = clock;
      }
      const processing = Boolean(turn && !turn.cancelled && turn.polls > 0);
      return {
        ...row,
        runtime: {
          is_processing: processing,
          can_send_message: !processing,
          turn_id: processing ? turn?.turnId : null,
        },
      } as T;
    }
    if (match[2] === '/messages' && method === 'POST') {
      const list = messages.get(id) ?? [];
      const msgId = `h${list.length}`;
      list.push({
        id: msgId,
        msg_id: msgId,
        position: 'right',
        type: 'text',
        hidden: (body as { hidden?: boolean }).hidden === true,
        content: { content: (body as { content: string }).content },
      });
      messages.set(id, list);
      turns.set(id, { turnId: `t-${msgId}`, polls: pollsPerTurn, cancelled: false });
      return { turn_id: `t-${msgId}`, msg_id: msgId } as T;
    }
    if (match[2] === '/messages' && method === 'GET') {
      const anchor = new URLSearchParams(query).get('anchor_message_id');
      const list = messages.get(id) ?? [];
      if (!anchor) return { items: list } as T;
      const start = list.findIndex((message) => message.msg_id === anchor);
      return { items: start < 0 ? [] : list.slice(start), newest_cursor: null, has_more_after: false } as T;
    }
    if (match[2] === '/cancel') {
      if (turn) turn.cancelled = true;
      return {} as T;
    }
    throw new Error(`Unexpected ${method} ${requestPath}`);
  };
  return {
    request,
    calls,
    rows,
    say(id: string, content: string) {
      const list = messages.get(id) ?? [];
      const msgId = `u${list.length}`;
      list.push({ id: msgId, msg_id: msgId, position: 'right', type: 'text', hidden: false, content });
      messages.set(id, list);
    },
    hiddenSends: () => calls.filter((call) => call.method === 'POST' && call.path.endsWith('/messages')),
    slowTurns: (polls: number) => {
      pollsPerTurn = polls;
    },
  };
}

const workspace = 'E:\\firmware';
function service(api: ReturnType<typeof backend>, overrides: Partial<Parameters<typeof createMemoryService>[0]> = {}) {
  return createMemoryService({
    request: api.request,
    appData: path.join(root, 'appdata'),
    statePath: path.join(root, 'state', 'memory.json'),
    trash: async (target) => fs.rmSync(target),
    env: {},
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
    ...overrides,
  });
}
const directory = () => memoryDirectory(workspace, path.join(root, 'appdata'), {});
const aionrs = (id: string, modified: number, extra: Record<string, unknown> = {}): Row => ({
  id,
  type: 'aionrs',
  modified_at: modified,
  extra: { workspace, ...extra },
});
const firstMessage = '报警阈值 SensorLimit 在 config.c 有默认值。';
const ANSWER = JSON.stringify({
  memories: [
    {
      action: 'add',
      evidence: firstMessage,
      file: 'alarm-threshold',
      type: 'project',
      name: '报警阈值',
      description: '过流阈值存在 EEPROM',
      body: 'SensorLimit 在 config.c 有默认值。',
    },
  ],
});

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'woody-memory-service-'));
  clock = 10_000_000;
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('distilling memories when a conversation goes quiet', () => {
  it('does not promote text from a recalled block to a user decision', async () => {
    const api = backend(() => ANSWER);
    api.rows.set('c', aionrs('c', clock));
    api.say('c', `继续\n[[WOODY_MEMORY]]\n${firstMessage}\n[[/WOODY_MEMORY]]`);
    const mem = service(api);
    expect(await mem.distill('c')).toMatchObject({ added: 0, proposed: 1 });
    expect((await mem.recall('c', '报警阈值')).names).toEqual([]);
  });
  it.each(['不要改成 30A', '先别改成 30A', '之前说改成 30A', '改成 20A'])(
    'does not auto-apply an unsupported model update for %s',
    async (text) => {
      let answer = ANSWER;
      const api = backend(() => answer);
      api.rows.set('c', aionrs('c', clock));
      const mem = service(api);
      api.say('c', firstMessage);
      await mem.distill('c');
      api.say('c', text);
      answer = JSON.stringify({
        memories: [
          {
            action: 'update',
            type: 'project',
            name: '报警阈值',
            file: 'alarm-threshold.md',
            evidence: '改成',
            body: '30A',
          },
        ],
      });
      expect((await mem.distill('c')).proposed).toBe(1);
      const [note] = (await mem.list(workspace)).entries;
      expect(note.body).toContain('SensorLimit');
      expect(note.proposals?.[0].body).toBe('30A');
    }
  );
  it('requires explicit migration even for two workspaces mapping to one old directory', async () => {
    const mem = service(backend(() => ANSWER));
    const a = 'E:/项目/商城';
    const b = 'E:/项目/财务';
    const old = legacyMemoryDirectory(a, path.join(root, 'appdata'), {});
    fs.mkdirSync(old, { recursive: true });
    fs.writeFileSync(path.join(old, 'pay.md'), 'pay');
    const legacy = (await mem.list(a)).legacy![0];
    await expect(mem.importLegacy(a, 'pay.md', 'wrong')).rejects.toThrow('memory.conflict');
    await mem.importLegacy(a, 'pay.md', legacy.version!);
    expect((await mem.list(a)).entries[0].body).toBe('pay');
    expect((await mem.list(b)).entries).toEqual([]);
  });
  it('imports all remaining legacy notes and skips notes already present in the new folder', async () => {
    const mem = service(backend(() => ANSWER));
    const project = 'E:/项目/商城';
    const old = legacyMemoryDirectory(project, path.join(root, 'appdata'), {});
    fs.mkdirSync(old, { recursive: true });
    fs.writeFileSync(path.join(old, 'existing.md'), '---\nname: Existing\ndescription: d1\n---\n\nsame body\n');
    fs.writeFileSync(path.join(old, 'fresh.md'), '---\nname: Fresh\ndescription: d2\n---\n\nnew body\n');
    await mem.save(project, { name: 'Existing', description: 'd1', body: 'same body' });

    expect(await mem.importAllLegacy(project)).toEqual({ imported: 1, skipped: 0 });
    expect((await mem.list(project)).entries.map((e) => e.name).toSorted()).toEqual(['Existing', 'Fresh']);
    expect(await mem.importAllLegacy(project)).toEqual({ imported: 0, skipped: 0 });
  });
  it('protects a manual correction even if distillation proposes an update', async () => {
    const api = backend(() =>
      JSON.stringify({
        memories: [{ file: 'manual.md', name: 'Manual', action: 'update', type: 'project', body: 'overwritten' }],
      })
    );
    api.rows.set('c', aionrs('c', clock));
    const mem = service(api);
    await mem.save(workspace, { name: 'Manual', description: '', body: 'protected' });
    expect((await mem.distill('c')).conflicts).toBe(1);
    expect((await mem.list(workspace)).entries[0].body).toBe('protected');
  });
  it('updates an untouched extraction but preserves external corrections made before the next turn', async () => {
    let answer = ANSWER;
    const api = backend(() => answer);
    const mem = service(api);
    api.rows.set('c', aionrs('c', clock));
    api.say('c', firstMessage);
    await mem.distill('c');
    answer = JSON.stringify({
      memories: [
        {
          file: 'alarm-threshold.md',
          name: 'Alarm',
          action: 'update',
          type: 'project',
          body: 'updated',
          evidence: '改成 updated',
        },
      ],
    });
    api.say('c', '改成 updated');
    expect((await mem.distill('c')).updated).toBe(1);
    const saved = (await mem.list(workspace)).entries[0];
    fs.appendFileSync(path.join(directory(), saved.file), 'external edit');
    await expect(mem.remove(workspace, saved.file, saved.version)).rejects.toThrow('memory.conflict');
    expect((await mem.distill('c')).conflicts).toBe(1);
    expect((await mem.list(workspace)).entries[0]).toMatchObject({ body: 'updated\nexternal edit', origin: 'manual' });
  });
  it('keeps questions pending even when the model says update, confirms B and retrieves A only on request', async () => {
    let answer = ANSWER;
    const api = backend(() => answer);
    api.rows.set('c', aionrs('c', clock));
    const mem = service(api);
    api.say('c', firstMessage);
    await mem.distill('c');
    const change = (evidence: string, body: string, action = 'update') => {
      api.say('c', evidence);
      answer = JSON.stringify({
        memories: [
          {
            action,
            file: 'alarm-threshold.md',
            type: 'project',
            name: '报警阈值',
            body,
            evidence,
            explanation: '客户变更',
          },
        ],
      });
    };
    change('如果改成 30A 会怎样？', '30A');
    expect((await mem.distill('c')).proposed).toBe(1);
    const a = (await mem.list(workspace)).entries[0];
    expect(a.proposals?.[0].kind).toBe('pending');
    expect(a.body).toContain('SensorLimit');
    expect((await mem.recall('c', '报警阈值')).block).not.toContain('30A');
    change('确认改成 30A', '30A');
    expect((await mem.distill('c')).updated).toBe(1);
    const b = (await mem.list(workspace)).entries[0];
    expect(b.proposals).toBeUndefined();
    const current = await mem.recall('c', '报警阈值');
    expect(current.block).toContain('30A');
    expect(current.block).not.toContain('SensorLimit');
    mem.acknowledge('c', current.receipt!);
    const trace = await mem.recall('c', '报警阈值变更历史');
    expect(trace.block).toContain('SensorLimit');
    expect(trace.block).toContain('客户变更');
    change('取消报警阈值', '30A', 'retire');
    expect((await mem.distill('c')).retired).toBe(1);
    const notice = await mem.recall('c', '下一步');
    expect(notice.block).toContain('withdrawn');
    expect(notice.block).not.toContain('30A');
    mem.acknowledge('c', notice.receipt!);
    expect((await mem.recall('c', '报警阈值')).names).toEqual([]);
  });
  it('keeps expired or unconfirmed requirements out of extraction and the vector index', async () => {
    const api = backend(() =>
      JSON.stringify({
        memories: [{ action: 'pending', type: 'project', name: 'Draft', file: 'draft', body: 'speculative' }],
      })
    );
    api.rows.set('c', aionrs('c', clock));
    let indexed: string[] = [];
    const mem = service(api, {
      semantic: {
        sync: async (_w, notes) => {
          indexed = notes.map((n) => n.name);
        },
        search: async () => new Map(),
      },
    });
    await mem.setSettings({ autoDistill: true, autoRecall: true, semantic: true });
    await mem.save(workspace, { name: 'Obsolete', body: 'past', description: '', expiresAt: 1 });
    await mem.distill('c');
    await mem.refresh(workspace);
    expect(indexed).toEqual([]);
    expect(JSON.stringify(api.hiddenSends()[0].body)).not.toContain('Obsolete');
    expect((await mem.recall('c', 'Draft')).names).toEqual([]);
    const draft = (await mem.list(workspace)).entries.find((n) => n.name === 'Draft')!;
    await mem.review({ workspace, action: 'approve', file: draft.file, version: draft.version! });
    await mem.refresh(workspace);
    expect(indexed).toEqual(['Draft']);
  });
  it('waits five quiet minutes, distills once, and leaves older and foreign conversations alone', async () => {
    const api = backend(() => ANSWER);
    const memory = service(api);
    await memory.getSettings(); // first run: everything before now is left alone
    api.rows.set('old', aionrs('old', clock - 10 * MINUTE));
    api.rows.set('chat', aionrs('chat', clock + 1000));
    api.say('chat', firstMessage);
    api.rows.set('telegram', { ...aionrs('telegram', clock + 1000), source: 'telegram' });
    api.rows.set('acp', { ...aionrs('acp', clock + 1000), type: 'acp' });
    api.rows.set('cron', aionrs('cron', clock + 1000, { cron_job_id: 'job' }));

    clock += 2 * MINUTE;
    await memory.tick();
    expect(api.hiddenSends()).toHaveLength(0);

    clock += 4 * MINUTE;
    await memory.tick();
    const sends = api.hiddenSends();
    expect(sends.map((call) => call.path)).toEqual(['/api/conversations/chat/messages']);
    expect(sends[0].body).toMatchObject({ hidden: true });
    expect((sends[0].body as { content: string }).content).toContain('Existing memories (MEMORY.md):\n(none yet)');
    expect(fs.readFileSync(path.join(directory(), 'MEMORY.md'), 'utf8')).toBe(
      '- [报警阈值](alarm-threshold.md) — 过流阈值存在 EEPROM\n'
    );

    // The hidden turn changed the conversation; that alone is no new activity.
    clock += 10 * MINUTE;
    await memory.tick();
    expect(api.hiddenSends()).toHaveLength(1);
    // New activity, then quiet again: distilled again, now with the index in the prompt.
    api.rows.get('chat')!.modified_at = clock;
    clock += 6 * MINUTE;
    await memory.tick();
    expect(api.hiddenSends()).toHaveLength(2);
    expect((api.hiddenSends()[1].body as { content: string }).content).toContain('- [报警阈值](alarm-threshold.md)');
  });

  it('writes nothing from an answer that is not JSON, and does not ask again until there is news', async () => {
    const api = backend(() => 'Sorry, nothing to add.');
    const memory = service(api);
    await memory.getSettings();
    api.rows.set('chat', aionrs('chat', clock + 1000));
    clock += 6 * MINUTE;
    await memory.tick();
    await memory.tick();
    expect(api.hiddenSends()).toHaveLength(1);
    expect(fs.existsSync(directory())).toBe(false);
    await expect(memory.distill('chat')).rejects.toThrow(/not JSON/);
  });

  it('can be switched off, and the switch survives a restart', async () => {
    const api = backend(() => ANSWER);
    const memory = service(api);
    expect(await memory.setSettings({ autoDistill: false, autoRecall: true })).toEqual({
      autoDistill: false,
      autoRecall: true,
    });
    api.rows.set('chat', aionrs('chat', clock + 1000));
    clock += 6 * MINUTE;
    await memory.tick();
    expect(api.hiddenSends()).toHaveLength(0);
    expect(await service(api).getSettings()).toEqual({ autoDistill: false, autoRecall: true });
  });
});

describe('recalling memories before a message is sent', () => {
  it('warns a previous team recipient on the next send and keeps the change pending until acknowledged', async () => {
    const api = backend(() => ANSWER);
    api.rows.set('agent', aionrs('agent', clock, { team_id: 'dev' }));
    const alerts: string[][] = [];
    const mem = service(api, { onChange: (event) => alerts.push(event.recipients) });
    const a = await mem.save(workspace, { name: 'UART', description: '', body: '9600', shareTeam: true });
    const receipt = await mem.recall('agent', 'UART', true);
    mem.acknowledge('agent', receipt.receipt!);
    const b = await mem.save(workspace, { ...a, body: '115200' });
    expect(alerts.at(-1)).toEqual(['agent']);
    const request = { workspace, file: b.file, version: b.version! };
    expect((await mem.history(request)).recipients[0].conversationId).toBe('agent');
    const next = await service(api).recall('agent', 'continue', true);
    expect(next.block).toContain('115200');
    expect(next.block).not.toContain('9600');
    const again = await mem.recall('agent', 'continue', true);
    mem.acknowledge('agent', again.receipt!);
    expect((await mem.history(request)).recipients).toEqual([]);
    expect((await mem.recall('agent', 'continue', true)).block).toBe('');
  });
  it('isolates agent-specific experience and only shares selected notes with team conversations', async () => {
    const api = backend(() => ANSWER);
    const mem = service(api);
    api.rows.set('one', aionrs('one', clock, { team_id: 'dev' }));
    api.rows.set('two', aionrs('two', clock, { team_id: 'dev' }));
    await mem.save(workspace, { name: 'personal', description: '', body: 'UART private' });
    await mem.save(workspace, { name: 'member', description: '', body: 'UART isolated', agentConversation: 'one' });
    await mem.save(workspace, { name: 'shared', description: '', body: 'UART team', shareTeam: true });
    expect((await mem.list(workspace, 'one')).entries.map((e) => e.name)).toContain('member');
    expect((await mem.list(workspace, 'two')).entries.map((e) => e.name)).not.toContain('member');
    expect(await mem.search(workspace, 'isolated', 'two')).toEqual([]);
    expect(await mem.search(workspace, 'isolated')).toEqual([]);
    expect((await mem.recall('one', 'UART', true)).names.toSorted()).toEqual(['member', 'shared']);
    expect((await mem.recall('two', 'UART', true)).names).toEqual(['shared']);
    expect((await mem.recall('one', 'UART')).block).toBe('');
  });
  it('links functions to experts and suspends stale constraints until reviewed', async () => {
    const api = backend(() => ANSWER);
    let stale = false;
    const mem = service(api, {
      codeStatus: async (repoPath) => ({
        repoPath,
        config: { version: 1, enabled: true, mode: 'full' },
        available: true,
        log: '',
        phase: stale ? 'stale' : 'succeeded',
        architecture: {
          file: 'doc',
          generatedAt: 0,
          modules: [{ id: 'uart', functions: ['readPacket'], files: ['uart.c'], tables: [], experts: ['comm'] }],
        },
      }),
    });
    api.rows.set('one', aionrs('one', clock));
    await mem.save(workspace, { name: 'rule', body: 'limited', description: '', links: 'comm' });
    expect((await mem.recall('one', 'readPacket')).names).toEqual(['rule']);
    stale = true;
    expect((await mem.recall('one', 'readPacket')).names).toEqual([]);
    expect((await mem.list(workspace)).entries[0].stale).toBe(true);
  });
  it('suspends notes when an associated source file is changed or deleted', async () => {
    const api = backend(() => ANSWER);
    const mem = service(api);
    const source = path.join(root, 'app.ts');
    fs.writeFileSync(source, 'old');
    const note = await mem.save(root, { name: 'App', body: 'Rule', description: '', links: 'app.ts' });
    expect((await mem.list(root)).entries[0].stale).toBe(false);
    fs.utimesSync(source, new Date(), new Date(note.updatedAt + 10000));
    expect((await mem.list(root)).entries[0].stale).toBe(true);
    fs.unlinkSync(source);
    expect((await mem.list(root)).entries[0].stale).toBe(true);
  });
  it('keeps unconfirmed recall available for retries and notices external edits', async () => {
    const api = backend(() => ANSWER);
    api.rows.set('c', aionrs('c', clock));
    const mem = service(api);
    const item = await mem.save(workspace, { name: 'EEPROM', description: '', body: 'original' });
    const send = () => mem.recall('c', 'EEPROM');
    const first = await send();
    mem.acknowledge('other', first.receipt!);
    expect((await send()).names).toEqual(['EEPROM']);
    mem.acknowledge('c', first.receipt!);
    expect((await send()).names).toEqual([]);
    fs.appendFileSync(path.join(directory(), item.file), 'revision');
    expect((await send()).block).toContain('revision');
  });
  it('merges semantic-only matches and falls back to lexical on outage', async () => {
    const api = backend(() => ANSWER);
    api.rows.set('c', aionrs('c', clock));
    let outage = false;
    const mem = service(api, {
      semantic: {
        sync: async () => {},
        search: async () => {
          if (outage) throw new Error('offline');
          return new Map([['uart.md', 0.91]]);
        },
      },
    });
    await mem.save(workspace, { name: 'UART', description: '', body: '异步接收' });
    expect((await mem.recall('c', '串口')).names).toEqual([]);
    await mem.setSettings({ autoRecall: true, autoDistill: false, semantic: true });
    expect((await mem.recall('c', '串口')).names).toEqual(['UART']);
    outage = true;
    expect((await mem.recall('c', '如何配置 UART')).names).toEqual(['UART']);
  });
  it('adds related memories once per conversation, and nothing for other agents or when switched off', async () => {
    const api = backend(() => ANSWER);
    const memory = service(api);
    api.rows.set('chat', aionrs('chat', clock));
    api.rows.set('acp', { ...aionrs('acp', clock), type: 'acp' });
    await memory.save(workspace, {
      name: '报警阈值',
      description: '过流阈值存在 EEPROM',
      type: 'project',
      body: 'SensorLimit 在 config.c。',
    });

    const first = await memory.recall('chat', '过流报警阈值要改成多少？');
    expect(first.names).toEqual(['报警阈值']);
    memory.acknowledge('chat', first.receipt!);
    expect(first.block).toContain('SensorLimit 在 config.c。');
    expect((await memory.recall('chat', '过流报警阈值再改一次')).block).toBe('');
    expect((await memory.recall('acp', '过流报警阈值')).block).toBe('');

    await memory.setSettings({ autoDistill: true, autoRecall: false });
    expect((await service(api).recall('chat', '过流报警阈值')).block).toBe('');
  });

  it('recalls an updated memory again in the same conversation and serializes concurrent state saves', async () => {
    const api = backend(() => ANSWER);
    const memory = service(api);
    api.rows.set('chat', aionrs('chat', clock));
    const saved = await memory.save(workspace, {
      name: '报警阈值',
      description: '过流阈值存在 EEPROM',
      type: 'project',
      body: '初版阈值 10A。',
    });

    const first = await memory.recall('chat', '过流报警阈值');
    expect(first.block).toContain('初版阈值 10A。');
    memory.acknowledge('chat', first.receipt!);
    expect((await memory.recall('chat', '过流报警阈值')).block).toBe('');

    await memory.save(workspace, {
      file: saved.file,
      name: '报警阈值',
      description: '过流阈值存在 EEPROM',
      type: 'project',
      body: '更新后阈值 15A。',
    });
    expect((await memory.recall('chat', '过流报警阈值')).block).toContain('更新后阈值 15A。');

    await Promise.all([
      memory.setSettings({ autoDistill: false, autoRecall: true }),
      memory.setSettings({ autoDistill: true, autoRecall: true }),
    ]);
    expect(await service(api).getSettings()).toEqual({ autoDistill: true, autoRecall: true });
  });

  it('stops a distill running in the conversation before the user message goes out', async () => {
    const api = backend(() => ANSWER);
    api.slowTurns(1000);
    // Polls yield to the event loop here, so the user's message can arrive mid-turn.
    const memory = service(api, {
      wait: async (ms) => {
        clock += ms;
        await new Promise((resolve) => setTimeout(resolve, 1));
      },
    });
    api.rows.set('chat', aionrs('chat', clock));
    const distilling = memory.distill('chat');
    // Let the hidden message go out.
    for (let attempt = 0; attempt < 20 && !api.hiddenSends().length; attempt++)
      await new Promise((resolve) => setTimeout(resolve, 5));
    expect(api.hiddenSends()).toHaveLength(1);
    await memory.recall('chat', '新问题');
    expect(api.calls.some((call) => call.method === 'POST' && call.path === '/api/conversations/chat/cancel')).toBe(
      true
    );
    await expect(distilling).rejects.toThrow(/cancelled|busy/);
    expect(fs.existsSync(directory())).toBe(false);
  });
});
