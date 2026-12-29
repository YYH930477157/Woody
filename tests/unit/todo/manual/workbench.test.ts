/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HiddenTurnError, startHiddenTurn, type Request } from '@process/services/memory/hiddenTurn';
import { createManualConversations } from '@process/services/memory/manual/workbench/conversations';
import { createManualDrive } from '@process/services/memory/manual/workbench/drive';
import type { ManualOrder } from '@process/services/memory/manual';
import { makeXlsx } from '../docLibrary/fixtures';
import {
  ANSWERS,
  DISPLAY_CHAPTER,
  EVENTS_CHAPTER,
  LIST_ROWS,
  OPEN_DISPLAY_CHAPTER,
  makeProject,
  planFor,
  submitAll,
  translate,
} from './fixtures';

const PORT = ['红外口', 'C-1', '是', '通信', '', '', '可以通过红外口读数', ''];

let root: string;
let project: Awaited<ReturnType<typeof makeProject>>;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-workbench-'));
  project = await makeProject(root);
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const order = (change: Partial<ManualOrder> = {}): ManualOrder => ({
  list: path.join(root, 'list.xlsx'),
  types: ['单相'],
  output: path.join(root, 'out', 'Demo.docx'),
  review: false,
  ...change,
});

/** An agent that does what a message asks for, one unit per turn. */
function makeAgent(handIn: Record<string, unknown> = {}) {
  const chats: { name: string; units: string[]; archived: boolean }[] = [];
  const work = async (index: number, text: string): Promise<string> => {
    if (text.includes('定计划')) {
      const { types: _types, output: _output, ...plan } = planFor(root);
      await project.call({ op: 'survey' });
      await project.call({ op: 'start', data: plan });
      return '';
    }
    const unit = /(?:check|write|review)-[\d-]*\d/.exec(text)![0];
    chats[index].units.push(unit);
    const answers: Record<string, unknown> = {
      ...ANSWERS,
      'write-1': DISPLAY_CHAPTER,
      'write-2': EVENTS_CHAPTER,
      'review-1': { problems: [] },
      'review-2': { problems: [] },
      ...handIn,
    };
    if (answers[unit]) await project.call({ op: 'submit', unit, data: answers[unit] });
    return '';
  };
  return {
    chats,
    conversations: {
      open: vi.fn(async (_team: string, name: string) => `c${chats.push({ name, units: [], archived: false }) - 1}`),
      turn: vi.fn((id: string, text: string, _onConfirmations?: (count: number) => void) => ({
        answer: work(Number(id.slice(1)), text),
        cancel: async () => {},
      })),
      archive: vi.fn(async (id: string) => {
        chats[Number(id.slice(1))].archived = true;
      }),
    },
  };
}
const driveWith = (conversations: ReturnType<typeof makeAgent>['conversations']) =>
  createManualDrive({ manual: project.service, conversations, t: translate, wait: async () => {} });
const settled = (drive: ReturnType<typeof driveWith>, state: string) =>
  vi.waitFor(() => expect(drive.state(root)?.state).toBe(state), { timeout: 10_000 });

describe('handing out the work on a manual', () => {
  it('stops for the decisions, with a fresh chat per module that is put away afterwards', async () => {
    const agent = makeAgent();
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'waiting');
    expect(agent.chats.map(({ name }) => name)).toEqual([
      '用户手册：定计划',
      '用户手册：核对 Display',
      '用户手册：核对 Events',
    ]);
    expect(agent.chats[1].units).toEqual(['check-1-1', 'check-1-2', 'check-1-3']);
    expect(agent.chats.every(({ archived }) => archived)).toBe(true);
    // The user's choices hold, whatever the agent hands in.
    expect(await project.service.view(root)).toMatchObject({ types: ['单相'], checked: { done: 5, total: 5 } });
  });

  it('writes and reviews every chapter after the decisions, and builds the files itself', async () => {
    const agent = makeAgent();
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order({ review: true }));
    await settled(drive, 'waiting');
    await project.service.decided(root, { decisions: { R2: { choice: 'code', value: '' } }, chapters: {} });
    drive.start('team', root);
    await settled(drive, 'done');
    expect(agent.chats.slice(3).flatMap(({ units }) => units)).toEqual(['write-1', 'review-1', 'write-2', 'review-2']);
    const { built } = (await project.service.view(root))!;
    expect(built).toMatchObject({ draft: true, problems: [] });
    await fs.access(built!.file);
  });

  it('gives a piece up after three tries and says so', async () => {
    const agent = makeAgent({ 'check-1-2': { results: [] } });
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'stuck');
    expect(agent.chats[1].units).toEqual(['check-1-1', 'check-1-2', 'check-1-2', 'check-1-2']);
    // The chat stays open, so the user can see why.
    expect(agent.chats[1].archived).toBe(false);
    expect(agent.conversations.turn.mock.calls.at(-1)![1]).toContain('还没有完成');
  });

  it('takes as many turns as it needs while each one gets further', async () => {
    const [items] = [ANSWERS['check-1-1'] as { results: object[]; extra: object[] }];
    const agent = makeAgent();
    const works = agent.conversations.turn.getMockImplementation()!;
    // The first turns hand in nothing, then one entry, then nothing again.
    const parts = [{ results: [] }, { results: [] }, { results: [items.results[0]] }, { results: [] }, { results: [] }];
    agent.conversations.turn.mockImplementation((id, text) => {
      if (!text.includes('check-1-1') || parts.length === 0) return works(id, text);
      const data = parts.shift();
      return {
        answer: project.call({ op: 'submit', unit: 'check-1-1', data }).then(() => ''),
        cancel: async () => {},
      };
    });
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'waiting');
    expect(parts).toEqual([]);
  });

  it('goes on without a review that never comes, and tells the user', async () => {
    const agent = makeAgent({ 'review-1': { problems: 'none' } });
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order({ review: true }));
    await settled(drive, 'waiting');
    await project.service.decided(root, { decisions: { R2: { choice: 'code', value: '' } }, chapters: {} });
    drive.start('team', root);
    await settled(drive, 'done');
    expect((await project.service.view(root))!.built!.notes.join()).toContain('没有复核成功，请自己看一遍：Display');
  });

  it('tries again when the model service failed, and tells when no chat can be opened', async () => {
    const agent = makeAgent();
    const works = agent.conversations.turn.getMockImplementation()!;
    agent.conversations.turn.mockImplementationOnce(() => ({
      answer: Promise.reject(new HiddenTurnError('failed', '429 busy')),
      cancel: async () => {},
    }));
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'waiting');
    expect(agent.conversations.turn.mock.calls.length).toBeGreaterThan(5);
    agent.conversations.turn.mockImplementation(works);

    agent.conversations.open.mockRejectedValue(new Error('manualRun.noExpert'));
    drive.start('team', root, order({ restart: true }));
    await settled(drive, 'failed');
    expect(drive.state(root)?.message).toBe('manualRun.noExpert');
  });

  it('keeps the manual in work when the user goes on with it after a new one could not be planned', async () => {
    const agent = makeAgent();
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'waiting');
    const before = await project.service.view(root);

    agent.conversations.open.mockRejectedValueOnce(new Error('manualRun.noExpert'));
    drive.start('team', root, order({ restart: true, output: path.join(root, 'out', 'New.docx') }));
    await settled(drive, 'failed');
    // An agent the user talks to does not get what was chosen for the other one.
    expect((await project.call({ op: 'survey', list: 'list.xlsx' })).text).not.toContain('already chose the types');
    await project.service.decided(root, { decisions: { R2: { choice: 'code', value: '' } }, chapters: {} });
    drive.start('team', root);
    await settled(drive, 'done');
    expect(await project.service.view(root)).toMatchObject({ output: before!.output, checked: before!.checked });
  });

  it('lets nothing start while decisions are being saved', async () => {
    const agent = makeAgent();
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'waiting');
    let saved = () => {};
    const deciding = drive.decide('team', root, async () => {
      await new Promise<void>((resolve) => (saved = resolve));
      await project.service.decided(root, { decisions: {}, chapters: {} });
    });
    expect(() => drive.start('other', root)).toThrow('manualRun.running');
    saved();
    await deciding;
    expect(drive.state(root)?.state).toBe('running');
    await drive.stop(root);
    await expect(drive.decide('team', root, () => Promise.reject(new Error('unreadable')))).rejects.toThrow(
      'unreadable'
    );
    expect(() => drive.start('team', root)).not.toThrow();
    await drive.stop(root);
  });

  it('tells when the agent waits for an approval', async () => {
    const agent = makeAgent();
    let finish = () => {};
    agent.conversations.turn.mockImplementationOnce((_id, _text, onConfirmations) => {
      onConfirmations?.(1);
      return { answer: new Promise<string>((resolve) => (finish = () => resolve(''))), cancel: async () => {} };
    });
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await vi.waitFor(() => expect(drive.state(root)?.approval).toBe(true));
    finish();
    await settled(drive, 'waiting');
    expect(drive.state(root)?.approval).toBe(false);
  });

  it('stops when asked and cannot be started twice', async () => {
    const agent = makeAgent();
    let cancelled = () => {};
    agent.conversations.turn.mockImplementation(() => ({
      answer: new Promise<string>((_, reject) => {
        cancelled = () => reject(new HiddenTurnError('cancelled'));
      }),
      cancel: async () => cancelled(),
    }));
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await vi.waitFor(() => expect(agent.conversations.turn).toHaveBeenCalled());
    expect(() => drive.start('team', root)).toThrow('manualRun.running');
    // Another team of the same project works on the same manual.
    expect(() => drive.start('other', `${root}${path.sep}`)).toThrow('manualRun.running');
    await drive.stop(root);
    expect(drive.state(root)?.state).toBe('stopped');
  });
});

describe('updating a manual', () => {
  const list = () => path.join(root, 'list.xlsx');
  const input = () => ({ list: list(), output: path.join(root, 'out', 'V2.docx'), cover: [] });

  it('gives new modules a place, checks and writes what changed, and builds a new file', async () => {
    const seen = { file: 'src/display.c', line: 2, seen: 'BACKLIGHT_SECONDS 10' };
    const place = { modules: [{ name: 'Port', from: ['通信'], chapter: 'C4' }] };
    const port = { markdown: 'The values can be read at the front port.', covers: ['R8'] };
    const answers: Record<string, unknown> = {
      place,
      'check-3-1': { results: [{ refs: ['R8'], verdict: 'match', details: {}, evidence: [seen] }] },
      'write-3': port,
    };
    const agent = makeAgent(answers);
    const works = agent.conversations.turn.getMockImplementation()!;
    agent.conversations.turn.mockImplementation((id, text) =>
      text.includes('unit: place')
        ? { answer: project.call({ op: 'submit', unit: 'place', data: place }).then(() => ''), cancel: async () => {} }
        : works(id, text)
    );
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'waiting');
    const decisions = { R2: { choice: 'code' as const, value: '' }, 'T2:4': { choice: 'code' as const, value: '' } };
    await drive.decide('team', root, () => project.service.decided(root, { decisions, chapters: {} }));
    await settled(drive, 'done');
    const first = agent.chats.length;
    const { file } = (await project.service.view(root))!.built!;

    await fs.writeFile(list(), makeXlsx(LIST_ROWS.with(0, { ...LIST_ROWS[0], rows: [...LIST_ROWS[0].rows, PORT] })));
    await drive.decide('team', root, () => project.service.update(root, input()));
    await settled(drive, 'done');
    expect(agent.chats.slice(first).map(({ name }) => name)).toEqual([
      '用户手册：安排新增内容',
      '用户手册：核对 Port',
      '用户手册：编写 Relay',
    ]);
    const { built } = (await project.service.view(root))!;
    expect(built!.file).not.toBe(file);
    await fs.access(file);
  });
});

describe('a turn that is stopped', () => {
  it('is cancelled also while its message is still on the way', async () => {
    let arrive = (_: { turn_id: string; msg_id: string }) => {};
    const calls: string[] = [];
    const request = (async (method: string, url: string) => {
      calls.push(`${method} ${url}`);
      if (url.endsWith('/messages')) return new Promise((resolve) => (arrive = resolve));
      return { runtime: { is_processing: false, can_send_message: true } };
    }) as Request;
    const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const turn = startHiddenTurn(request, 'c1', 'check', { wait, timeoutMs: 60_000, now: Date.now });
    await vi.waitFor(() => expect(calls).toContain('POST /api/conversations/c1/messages'));
    const stopped = turn.cancel();
    arrive({ turn_id: 't1', msg_id: 'm1' });
    await stopped;
    expect(calls).toContain('POST /api/conversations/c1/cancel');
    await expect(turn.answer).rejects.toThrow('cancelled');
  });

  it('is cancelled when its id comes after nobody waits any more', async () => {
    let arrive = (_: { turn_id: string; msg_id: string }) => {};
    const calls: string[] = [];
    const request = (async (method: string, url: string) => {
      calls.push(`${method} ${url}`);
      if (url.endsWith('/messages')) return new Promise((resolve) => (arrive = resolve));
      return { runtime: { is_processing: false, can_send_message: true } };
    }) as Request;
    const turn = startHiddenTurn(request, 'c1', 'check', { wait: async () => {}, timeoutMs: 60_000, now: Date.now });
    await vi.waitFor(() => expect(calls).toContain('POST /api/conversations/c1/messages'));
    await turn.cancel();
    expect(calls).not.toContain('POST /api/conversations/c1/cancel');
    arrive({ turn_id: 't1', msg_id: 'm1' });
    await expect(turn.answer).rejects.toThrow('cancelled');
    expect(calls.filter((call) => call.endsWith('/cancel'))).toHaveLength(1);
  });
});

describe('a second reader', () => {
  const toReview = async () => {
    project.service.setDriven(root, true);
    project.service.order(root, order({ review: true }));
    await project.call({ op: 'start', data: planFor(root) });
    await submitAll(project);
    await project.call({ op: 'decide', skip: true });
    await project.call({ op: 'submit', unit: 'write-1', data: OPEN_DISPLAY_CHAPTER });
  };
  const report = (quote: string) =>
    project.call({ op: 'submit', unit: 'review-1', data: { problems: [{ quote, why: 'R2 says 5 seconds' }] } });

  it('gets the text with its facts and must quote it', async () => {
    await toReview();
    expect(await project.service.step(root)).toMatchObject({ kind: 'review', unit: 'review-1' });
    const { text } = await project.call({ op: 'next', unit: 'review-1' });
    expect(text).toContain('**8 seconds** each');
    expect(text).toContain('R2 D-1 轮显');
    expect((await report('9 seconds each')).text).toContain('not in the chapter');
  });

  it('sends the chapter back once, and only once', async () => {
    await toReview();
    await report('**8 seconds** each');
    expect(await project.service.step(root)).toMatchObject({ kind: 'write', unit: 'write-1' });
    expect((await project.call({ op: 'next' })).text).toContain('a second reader: "**8 seconds** each": R2 says');
    await project.call({ op: 'submit', unit: 'write-1', data: OPEN_DISPLAY_CHAPTER });
    expect(await project.service.step(root)).toMatchObject({ kind: 'write', unit: 'write-2' });
  });
});

describe('what the workbench asks the user', () => {
  it('shows the differences first that wait for the user, and the chapters with their sources', async () => {
    await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
    await expect(project.service.decided(root, { decisions: {}, chapters: {} })).rejects.toThrow('notChecked');
    await submitAll(project);
    const { differences, chapters } = await project.service.questions(root);
    expect(differences.map(({ ref, suggested }) => [ref, suggested])).toEqual([
      ['R2', null],
      ['E1', null],
      ['T2:4', null],
      ['R6', 'omit'],
      ['R7', 'omit'],
    ]);
    expect(chapters.find(({ id }) => id === 'C2')).toMatchObject({ source: 'generated', module: 'Display' });
  });

  it('leaves out decisions about unknown entries and texts without words', async () => {
    await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
    await submitAll(project);
    await project.service.decided(root, {
      decisions: {
        R99: { choice: 'code', value: '' },
        R2: { choice: 'value', value: ' ' },
        E1: { choice: 'omit', value: '' },
      },
      chapters: { C4: 'delete' },
    });
    expect(await project.service.view(root)).toMatchObject({ decided: true, undecided: 2 });
  });

  it('reads the types of a list for the start dialog', async () => {
    expect(await project.service.listInfo(path.join(root, 'list.xlsx'))).toEqual({
      sheet: '需求',
      sheets: ['需求'],
      entries: 6,
      modules: 2,
      names: ['显示', '事件'],
      types: ['单相', '三相'],
    });
  });
});

describe('the chats that write a manual', () => {
  const team = {
    id: 't1',
    name: 'Demo',
    workspace: 'D:\\demo',
    assistants: [
      {
        slot_id: 's1',
        assistant_id: 'woody-doc-specialist',
        conversation_id: 'c1',
        role: 'teammate',
        context_reset: { supported: true, availability: 'ready' },
      },
    ],
  };
  const chat = {
    model: { provider_id: 'p1', model: 'm1' },
    extra: { session_mode: 'default', mcp_servers: ['codebase'], session_files: { work_dir: 'w' } },
  };
  const servers = [
    { id: 's-todo', name: 'aionui-todo', enabled: true },
    { id: 's-code', name: 'codebase', enabled: true },
    { id: 's-mail', name: 'mail', enabled: true },
  ];
  const backend = (over: Record<string, unknown> = {}) => {
    const answers: Record<string, unknown> = {
      'GET /api/teams/t1': team,
      'GET /api/conversations/c1': chat,
      'GET /api/mcp/servers': servers,
      'POST /api/conversations': { id: 'new' },
      ...over,
    };
    const request = vi.fn(async (method: string, url: string, _body?: unknown) => answers[`${method} ${url}`]);
    const conversations = createManualConversations(request as never, { wait: async () => {}, now: () => 0 });
    return { request, conversations };
  };

  it('work with the rights and tools the team member has, and no more', async () => {
    const { request, conversations } = backend();
    expect(await conversations.open('t1', 'Check')).toBe('new');
    expect(request).toHaveBeenLastCalledWith('POST', '/api/conversations', {
      name: 'Check',
      model: chat.model,
      assistant: {
        id: 'woody-doc-specialist',
        conversation_overrides: { permission: 'default', mcp_ids: ['s-todo', 's-code'] },
      },
      extra: { workspace: 'D:\\demo', custom_workspace: true, session_files: { work_dir: 'w' } },
    });
  });

  it.each([
    ['the mode of the team when the chat has none', { session_mode: 'auto_edit' }, {}, 'auto_edit'],
    ['asking first for a member that may not write', { session_mode: 'yolo' }, { mode: 'readonly' }, 'default'],
  ])('use %s', async (_, change, write_policy, permission) => {
    const member = { ...team.assistants[0], ...('mode' in write_policy ? { write_policy } : {}) };
    const { request, conversations } = backend({
      'GET /api/teams/t1': { ...team, ...change, assistants: [member] },
      'GET /api/conversations/c1': { ...chat, extra: {} },
    });
    await conversations.open('t1', 'Check');
    expect(request.mock.lastCall![2]).toMatchObject({ assistant: { conversation_overrides: { permission } } });
  });

  it.each([
    [true, 0],
    [false, 1],
  ])('are put away only when nothing runs there (running: %s)', async (is_processing, archived) => {
    const { request, conversations } = backend({ 'GET /api/conversations/c1': { runtime: { is_processing } } });
    await conversations.archive('c1');
    expect(request.mock.calls.filter(([, url]) => url.endsWith('/archive'))).toHaveLength(archived);
  });

  it('are not opened without the expert or without the todo tools', async () => {
    const noExpert = backend({ 'GET /api/teams/t1': { ...team, assistants: [] } });
    await expect(noExpert.conversations.open('t1', 'x')).rejects.toThrow('manualRun.noExpert');
    const noTools = backend({ 'GET /api/mcp/servers': [{ ...servers[0], enabled: false }] });
    await expect(noTools.conversations.open('t1', 'x')).rejects.toThrow('manualRun.noTools');
  });
});
