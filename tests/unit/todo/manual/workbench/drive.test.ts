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
import { createManualConversations, expertChat } from '@process/services/memory/manual/workbench/conversations';
import { createManualDrive } from '@process/services/memory/manual/workbench/drive';
import type { ManualOrder } from '@process/services/memory/manual';
import { makeXlsx } from '../../docLibrary/fixtures';
import {
  ANSWERS,
  EVENTS_CHAPTER,
  LIST_ROWS,
  FULL_DISPLAY_CHAPTER,
  makeProject,
  planFor,
  submitAll,
  translate,
  describeCode,
} from '../fixtures';

const PORT = ['红外口', 'C-1', '是', '通信', '', '', '可以通过红外口读数', ''];

let root: string;
let project: Awaited<ReturnType<typeof makeProject>>;
beforeEach(async () => {
  ended.mockClear();
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-workbench-'));
  project = await makeProject(root);
  await describeCode(root);
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const order = (change: Partial<ManualOrder> = {}): ManualOrder => ({
  list: path.join(root, 'list.xlsx'),
  types: ['单相', '三相'],
  output: path.join(root, 'out', 'Demo.docx'),
  review: false,
  ...change,
});

/** An agent that does what a message asks for, one unit per turn. */
function makeAgent(handIn: Record<string, unknown> = {}) {
  const chats: { name: string; units: string[]; archived: boolean }[] = [];
  const work = async (index: number, text: string): Promise<string> => {
    if (text.includes('定计划')) {
      const { output: _output, ...plan } = planFor(root);
      await project.call({ op: 'survey' });
      await project.call({ op: 'start', data: plan });
      return '';
    }
    const unit = /(?:read|check|write|review)-(?:all|[\d-]*\d)/.exec(text)![0];
    chats[index].units.push(unit);
    const answers: Record<string, unknown> = {
      ...ANSWERS,
      'write-1': FULL_DISPLAY_CHAPTER,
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
  createManualDrive({
    manual: project.service,
    conversations,
    t: translate,
    wait: async () => {},
    // One after the other; see parallel.test.ts for several at a time.
    chats: () => 1,
    ended,
  });
const ended = vi.fn();
const settled = (drive: ReturnType<typeof driveWith>, state: string) =>
  vi.waitFor(() => expect(drive.state(root)?.state).toBe(state), { timeout: 10_000 });

describe('reading the code through', () => {
  const FILES = ['src/display.c', 'src/event.c'];
  const said = (files: string[]) => files.map((file) => ({ path: file, text: `负责 ${file} 的事` }));
  beforeEach(async () => {
    await fs.rm(path.join(root, '.woody'), { recursive: true });
  });

  it('comes before the plan, and leaves a document and hints for whoever looks something up', async () => {
    const agent = makeAgent();
    const works = agent.conversations.turn.getMockImplementation()!;
    const begun: string[] = [];
    let files: string[] = [];
    agent.conversations.turn.mockImplementation((id, text) => {
      begun.push(drive.state(root)!.step!.kind);
      if (!text.includes('read-1')) return works(id, text);
      files = drive.state(root)!.step!.points;
      const data = { files: said(files), about: '电能表的软件', folders: [] };
      return {
        answer: project.call({ op: 'submit', unit: 'read-1', data }).then(() => ''),
        cancel: async () => {},
      };
    });
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'done');
    expect(begun.slice(0, 3)).toEqual(['read', 'plan', 'check']);
    expect(files).toEqual(expect.arrayContaining(FILES.slice(0, 1)));
    expect(await project.service.overview(root)).toMatchObject({ source: 'generated', total: files.length });
    expect(agent.chats[0]).toMatchObject({ name: '用户手册：通读代码', archived: true });
  });

  it('is left out when nobody gets it done: a manual is worth more than its hints', async () => {
    const agent = makeAgent({ 'read-1': { files: [] } });
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'done');
    expect(agent.chats[0].units).toEqual(['read-1', 'read-1', 'read-1']);
  });

  it('is left out when its document cannot be kept', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // A folder is in the way of the file.
    await fs.mkdir(path.join(root, '.woody/manual/overview.json'), { recursive: true });
    const agent = makeAgent();
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'done');
    expect(agent.chats[0].name).toBe('用户手册：定计划');
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it('is not done with a document of the user', async () => {
    const file = path.join(root, 'ours.md');
    await fs.writeFile(file, '- display.c：负责轮显');
    await project.service.setOverview(root, file);
    const agent = makeAgent();
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'done');
    expect(agent.chats[0].name).toBe('用户手册：定计划');
    expect((await project.service.overviewText(root)).text).toContain('负责轮显');
  });
});

describe('handing out the work on a manual', () => {
  it('goes from the plan to the files by itself, with a fresh chat for every chapter and every two pieces of a check', async () => {
    const agent = makeAgent();
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order({ review: true }));
    await settled(drive, 'done');
    expect(agent.chats.slice(0, 4).map(({ name }) => name)).toEqual([
      '用户手册：定计划',
      ...Array.from({ length: 2 }, () => '用户手册：核对 Display'),
      '用户手册：核对 Events',
    ]);
    const units = agent.chats.slice(1).map((chat) => chat.units);
    expect(units.slice(0, 2)).toEqual([['check-1-1', 'check-1-2'], ['check-1-3']]);
    expect(units.flat().slice(-4)).toEqual(['write-1', 'review-1', 'write-2', 'review-2']);
    expect(agent.chats.every(({ archived }) => archived)).toBe(true);
    // The user hears of it once, at the end.
    expect(ended.mock.calls).toEqual([['team', 'done']]);
  });

  it("keeps the user's choices, whatever the agent hands in, and builds the files itself", async () => {
    const drive = driveWith(makeAgent().conversations);
    drive.start('team', root, order());
    await settled(drive, 'done');
    const view = (await project.service.view(root))!;
    expect(view).toMatchObject({ types: ['单相', '三相'], checked: { done: 5, total: 5 } });
    expect(view.built).toMatchObject({ draft: false, problems: [] });
    await fs.access(view.built!.file);
  });

  it('gives a piece up after three tries and says so', async () => {
    const agent = makeAgent({ 'check-1-2': { results: [] } });
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'stuck');
    expect(agent.chats[1].units).toEqual(['check-1-1', 'check-1-2', 'check-1-2', 'check-1-2']);
    // The chat stays open, so the user can see why.
    expect(agent.chats.map(({ archived }) => archived)).toEqual([true, false]);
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
    await settled(drive, 'done');
    expect(parts).toEqual([]);
  });

  it('goes on without a review that never comes, and tells the user', async () => {
    const agent = makeAgent({ 'review-1': { problems: 'none' } });
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order({ review: true }));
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
    await settled(drive, 'done');
    expect(agent.conversations.turn.mock.calls.length).toBeGreaterThan(5);
    agent.conversations.turn.mockImplementation(works);

    agent.conversations.open.mockRejectedValue(new Error('manualRun.noExpert'));
    drive.start('team', root, order({ restart: true }));
    await settled(drive, 'failed');
    expect(drive.state(root)?.message).toBe('manualRun.noExpert');
    expect(ended.mock.calls).toEqual([
      ['team', 'done'],
      ['team', 'failed'],
    ]);
  });

  describe('when the model service refuses', () => {
    const refusedWith = (code: string) => () => ({
      answer: Promise.reject(new HiddenTurnError('failed', 'The model provider rejected the request', code)),
      cancel: async () => {},
    });
    const waits: number[] = [];
    const driveWaiting = (conversations: ReturnType<typeof makeAgent>['conversations']) => {
      waits.length = 0;
      const wait = async (ms: number) => void waits.push(ms);
      const t = (...[key, values]: Parameters<typeof translate>) =>
        key.startsWith('conversation.') ? key : translate(key, values);
      return createManualDrive({ manual: project.service, conversations, t, wait, chats: () => 1 });
    };

    it('stops at once when only the user can help, and says what to do', async () => {
      const agent = makeAgent();
      agent.conversations.turn.mockImplementation(refusedWith('USER_LLM_PROVIDER_AUTH_FAILED'));
      const drive = driveWaiting(agent.conversations);
      drive.start('team', root, order());
      await settled(drive, 'failed');

      expect(agent.conversations.turn).toHaveBeenCalledTimes(1);
      expect(drive.state(root)?.message).toBe('conversation.agentError.codes.USER_LLM_PROVIDER_AUTH_FAILED.body');
    });

    it('waits for a service that is away longer than for an agent that does not get on', async () => {
      const agent = makeAgent();
      const refused = refusedWith('USER_LLM_PROVIDER_RATE_LIMITED');
      for (let time = 0; time < 5; time++) agent.conversations.turn.mockImplementationOnce(refused);
      const drive = driveWaiting(agent.conversations);
      drive.start('team', root, order());
      await settled(drive, 'done');

      expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(12.5 * 60_000);
    });

    it('gives up when the service stays away', async () => {
      const agent = makeAgent();
      agent.conversations.turn.mockImplementation(refusedWith('USER_LLM_PROVIDER_NETWORK_ERROR'));
      const drive = driveWaiting(agent.conversations);
      drive.start('team', root, order());
      await settled(drive, 'failed');

      expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(25 * 60_000);
      expect(drive.state(root)?.message).toBe('conversation.agentError.codes.USER_LLM_PROVIDER_NETWORK_ERROR.title');
    });
  });

  it('keeps the manual in work when the user goes on with it after a new one could not be planned', async () => {
    const agent = makeAgent();
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'done');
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
    await settled(drive, 'done');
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
    await settled(drive, 'done');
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
    // Nobody has to be told what they did themselves.
    expect(ended).not.toHaveBeenCalled();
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

describe('changing a chapter of a finished manual', () => {
  const finish = async (answers: Record<string, unknown> = {}) => {
    const agent = makeAgent(answers);
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'done');
    return { agent, drive };
  };

  it('writes only that chapter again, with the words of the user, and renews the file', async () => {
    const { agent, drive } = await finish();
    const before = (await project.service.view(root))!;
    expect(before.chapters).toEqual([
      { id: 'C2', title: 'Display' },
      { id: 'C5', title: 'Events' },
    ]);
    const first = agent.chats.length;
    let asked = '';
    const works = agent.conversations.turn.getMockImplementation()!;
    agent.conversations.turn.mockImplementation((id, text) => {
      const seen = project.call({ op: 'next' }).then((reply) => void (asked = reply.text));
      const { answer, cancel } = works(id, text);
      return { answer: seen.then(() => answer), cancel };
    });
    const wishes = { C5: 'Say less about the cover.', C2: '  ' };
    await drive.decide('team', root, () => project.service.revise(root, wishes));
    await settled(drive, 'done');
    expect(agent.chats.slice(first).flatMap(({ units }) => units)).toEqual(['write-2']);
    expect(asked).toContain('the user wants this to be otherwise: Say less about the cover.');
    const after = (await project.service.view(root))!;
    expect(after.built!.file).toBe(before.built!.file);
    // It is done: the next change does not bring it up again.
    expect(await fs.readFile(path.join(root, '.woody', 'manual', 'run.json'), 'utf8')).not.toContain('Say less');
  });

  it('is refused without a wish, for a chapter that is not written, and before the check is done', async () => {
    await finish();
    await expect(project.service.revise(root, { C2: ' ' })).rejects.toThrow('manualRun.notWritten');
    await expect(project.service.revise(root, { C4: 'More.' })).rejects.toThrow('manualRun.notWritten');
    await project.call({ op: 'start', list: 'list.xlsx', data: { ...planFor(root), restart: true } });
    await project.call({ op: 'start', list: 'list.xlsx', restart: true, data: planFor(root) });
    await expect(project.service.revise(root, { C2: 'More.' })).rejects.toThrow('manualRun.notWritten');
  });

  it('tells when the file was changed by hand since, and then writes beside it', async () => {
    const { drive } = await finish();
    const view = () => project.service.view(root);
    expect((await view())!.edited).toBe(false);
    const { file } = (await view())!.built!;
    await fs.appendFile(file, ' ');
    expect((await view())!.edited).toBe(true);
    const mine = await fs.readFile(file);
    await drive.decide('team', root, () => project.service.revise(root, { C5: 'Shorter.' }));
    await settled(drive, 'done');
    const now = (await view())!;
    expect(now).toMatchObject({ edited: false });
    expect(now.built!.file).not.toBe(file);
    expect(await fs.readFile(file)).toEqual(mine);
    // A file that is gone holds no changes to lose.
    await fs.appendFile(now.built!.file, ' ');
    await fs.rm(now.built!.file);
    expect((await view())!.edited).toBe(false);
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
    await project.call({ op: 'submit', unit: 'write-1', data: FULL_DISPLAY_CHAPTER });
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
    await project.call({ op: 'submit', unit: 'write-1', data: FULL_DISPLAY_CHAPTER });
    expect(await project.service.step(root)).toMatchObject({ kind: 'write', unit: 'write-2' });
  });
});

describe('what the user can look at in the workbench', () => {
  it('shows each difference with what the manual does, and the chapters with their sources', async () => {
    await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
    await expect(project.service.decided(root, { decisions: {}, chapters: {} })).rejects.toThrow('notChecked');
    await submitAll(project);
    const { differences, chapters } = await project.service.questions(root);
    expect(differences.map(({ ref, suggested }) => [ref, suggested])).toEqual([
      ['R2', 'code'],
      ['T2:4', 'code'],
      ['R6', 'omit'],
      ['E1', 'code'],
      ['R7', 'omit'],
    ]);
    expect(chapters.find(({ id }) => id === 'C2')).toMatchObject({ source: 'generated', module: 'Display' });
  });

  it('names the row of a table, not just the table', async () => {
    await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
    await submitAll(project);
    const { differences } = await project.service.questions(root);
    expect(differences.find(({ ref }) => ref === 'T2:4')!.title).toMatch(/ · .*Cover opened/);
  });

  it('takes the cover along with the decisions, and asks again about what was left', async () => {
    const [product, version] = planFor(root).cover;
    await project.call({ op: 'start', list: 'list.xlsx', data: { ...planFor(root), cover: [product] } });
    await submitAll(project);
    const { cover } = await project.service.questions(root);
    expect(cover).toEqual([product, { from: 'Version 0.9', to: 'Version 0.9', left: true }]);
    await project.service.decided(root, { decisions: {}, chapters: {}, cover: [product] });
    expect((await project.service.questions(root)).cover).toEqual(cover);
    await project.service.decided(root, { decisions: {}, chapters: {}, cover: [product, version] });
    expect((await project.service.questions(root)).cover).toEqual([product, version]);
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
    const { differences } = await project.service.questions(root);
    expect(differences.flatMap(({ ref, decision }) => (decision ? [ref] : []))).toEqual(['E1']);
  });

  it('counts what is still to look at until the user has gone through it', async () => {
    const drive = driveWith(makeAgent().conversations);
    drive.start('team', root, order());
    await settled(drive, 'done');
    const view = async () => (await project.service.view(root))!;
    expect(await view()).toMatchObject({ differences: 4, fresh: 4 });
    const { built } = await view();
    await project.service.looked(root);
    // Nothing was wanted otherwise, so nothing is built again.
    expect(await view()).toMatchObject({ differences: 4, fresh: 0, built });
  });

  it('writes only the chapter again in which the user wants something otherwise', async () => {
    const agent = makeAgent({ 'write-1': FULL_DISPLAY_CHAPTER });
    const drive = driveWith(agent.conversations);
    drive.start('team', root, order());
    await settled(drive, 'done');
    const first = agent.chats.length;
    const decisions = { 'T2:4': { choice: 'requirement' as const, value: '' } };
    await drive.decide('team', root, () => project.service.decided(root, { decisions, chapters: {} }));
    await settled(drive, 'done');
    expect(agent.chats.slice(first).flatMap(({ units }) => units)).toEqual(['write-2']);
    expect((await project.service.view(root))!.fresh).toBe(0);
  });

  it('takes a draft of an earlier version, that waited for decisions, as not finished', async () => {
    const drive = driveWith(makeAgent().conversations);
    drive.start('team', root, order());
    await settled(drive, 'done');
    const file = path.join(root, '.woody', 'manual', 'run.json');
    const run = JSON.parse(await fs.readFile(file, 'utf8'));
    run.built.draft = true;
    run.written.C2.facts.R2 = 'both values';
    await fs.writeFile(file, JSON.stringify(run));
    expect(await project.service.view(root)).toMatchObject({ built: null, written: { done: 1, total: 2 } });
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

  it('takes ticks about a row for no types, and has every row of them checked', async () => {
    const list = path.join(root, 'list.xlsx');
    const events = [
      ['日志', '事件代码', 'Name', '单相', '是否记录', '默认使能'],
      ['Standard', 1, 'Power down', '√', '√', '√'],
      ['Standard', 2, 'Power up', '√', null, '√'],
      ['Fraud', 40, 'Cover opened', null, '√', null],
    ];
    await fs.writeFile(list, makeXlsx([...LIST_ROWS.slice(0, 2), { name: '事件列表', rows: events }]));
    expect((await project.service.listInfo(list)).types).toEqual(['单相', '三相']);
    await project.call({ op: 'start', list: 'list.xlsx', data: planFor(root) });
    for (const unit of ['check-1-1', 'check-1-2', 'check-1-3', 'check-2-1'] as const) {
      // oxlint-disable-next-line no-await-in-loop -- in the order an agent works
      await project.call({ op: 'submit', unit, data: ANSWERS[unit] });
    }
    const { text } = await project.call({ op: 'next' });
    expect(text).toContain('是否记录, 默认使能: a tick means yes, an empty cell no');
    expect(text).toContain('T2:3 ');
    // The list ticks it for no type of the product.
    expect(text).not.toContain('T2:4 ');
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
    const clock = { wait: async () => {}, now: () => 0 };
    const conversations = createManualConversations(request as never, clock, (id) => expertChat(request as never, id));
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

describe('a turn the model service refused', () => {
  const turnWith = (content: unknown, type = 'tips', then: object[] = []) => {
    let sent = false;
    const request = (async (method: string, url: string) => {
      if (method === 'POST') {
        sent = true;
        return { turn_id: 'turn', msg_id: 'message' };
      }
      if (url.includes('/messages'))
        return {
          items: [{ id: 'message' }, { id: 'error', status: 'error', type, content }, ...then],
          has_more_after: false,
        };
      return { runtime: { is_processing: false, can_send_message: true, ...(sent ? { turn_id: 'turn' } : {}) } };
    }) as unknown as Request;
    return startHiddenTurn(request, 'chat', 'go', { wait: async () => {}, timeoutMs: 1000, now: () => 0 }).answer;
  };

  it('says with which code, whether the content is text or not', async () => {
    const content = { content: 'refused', error: { code: 'USER_LLM_PROVIDER_AUTH_FAILED' } };
    const wanted = { reason: 'failed', message: 'refused', code: 'USER_LLM_PROVIDER_AUTH_FAILED' };

    await expect(turnWith(content)).rejects.toMatchObject(wanted);
    await expect(turnWith(JSON.stringify(content))).rejects.toMatchObject(wanted);
  });

  it.each(['tool_call', 'tool_group', 'acp_tool_call'])(
    'is not one in which only a tool was refused, as %s: the agent goes on from there',
    async (type) => {
      const refused = { name: 'ExecCommand', status: 'error', output: 'Tool denied' };
      const answer = { id: 'answer', type: 'text', status: 'finish', content: { content: 'done' } };
      await expect(turnWith(refused, type, [answer])).resolves.toBe('done');
    }
  );

  it('has no code when the content tells none', async () => {
    await expect(turnWith('broken {')).rejects.toMatchObject({ reason: 'failed', code: '' });
  });
});
