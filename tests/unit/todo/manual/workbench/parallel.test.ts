/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HiddenTurnError } from '@process/services/memory/hiddenTurn';
import type { ManualConversations } from '@process/services/memory/manual/workbench/conversations';
import { createManualDrive } from '@process/services/memory/manual/workbench/drive';
import {
  ANSWERS,
  EVENTS_CHAPTER,
  FULL_DISPLAY_CHAPTER,
  makeProject,
  planFor,
  translate,
  describeCode,
} from '../fixtures';

/** Several chats check at the same time: each turn here lasts until the test ends it. */

type Turn = { chat: string; unit: string; done: () => Promise<void>; fail: (code: string) => void };
const HANDED: Record<string, unknown> = { ...ANSWERS, 'write-1': FULL_DISPLAY_CHAPTER, 'write-2': EVENTS_CHAPTER };

let root: string;
let project: Awaited<ReturnType<typeof makeProject>>;
let turns: Turn[];
let archived: string[];
let waited: number;
let clock: number;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-parallel-'));
  project = await makeProject(root);
  await describeCode(root);
  [turns, archived, waited, clock] = [[], [], 0, 0];
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const plan = async (): Promise<string> => {
  const { output: _output, ...data } = planFor(root);
  await project.call({ op: 'start', data });
  return '';
};
function start(chats?: number) {
  let opened = 0;
  const conversations: ManualConversations = {
    open: async () => `c${opened++}`,
    archive: async (id) => void archived.push(id),
    turn: (chat, text) => {
      if (text.includes('定计划')) return { answer: plan(), cancel: async () => {} };
      const unit = /(?:read|check|write)-(?:all|[\d-]*\d)/.exec(text)![0];
      let [resolve, reject] = [(_: string) => {}, (_: Error) => {}];
      const answer = new Promise<string>((...ends) => ([resolve, reject] = ends));
      const turn: Turn = {
        chat,
        unit,
        done: async () => {
          await project.call({ op: 'submit', unit, data: HANDED[unit] });
          end(() => resolve(''));
        },
        fail: (code) => end(() => reject(new HiddenTurnError('failed', code, `USER_LLM_PROVIDER_${code}`))),
      };
      const end = (settle: () => void) => {
        turns = turns.filter((other) => other !== turn);
        settle();
      };
      turns.push(turn);
      return { answer, cancel: async () => end(() => reject(new HiddenTurnError('cancelled'))) };
    },
  };
  const drive = createManualDrive({
    manual: project.service,
    conversations,
    t: (key, values) => (key.startsWith('conversation.') ? key : translate(key, values)),
    wait: async (ms) => void (waited += ms),
    now: () => clock,
    ...(chats ? { chats: () => chats } : {}),
  });
  const list = path.join(root, 'list.xlsx');
  drive.start('team', root, { list, types: [], output: path.join(root, 'out', 'Demo.docx'), review: false });
  return drive;
}
const units = () => turns.map(({ unit }) => unit).toSorted();
const turnFor = (unit: string) => turns.find((turn) => turn.unit === unit)!;
const working = (...expected: string[]) => vi.waitFor(() => expect(units()).toEqual(expected), { timeout: 5_000 });
/** Ends one turn after the other until nothing is open, and tells what was going on each time. */
const finish = async (drive: ReturnType<typeof start>): Promise<string[][]> => {
  const seen: string[][] = [];
  while (drive.state(root)?.state === 'running') {
    // oxlint-disable-next-line no-await-in-loop -- the next turn begins when this one ends
    await vi.waitFor(() => expect(turns.length > 0 || drive.state(root)?.state !== 'running').toBe(true));
    seen.push(units());
    // oxlint-disable-next-line no-await-in-loop -- as above
    await turns[0]?.done();
    // oxlint-disable-next-line no-await-in-loop -- lets the drive begin what is next
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return seen;
};

describe('checking with several chats at once', () => {
  it('gives each a piece of its own, those of other chapters first, and shows all of them', async () => {
    const drive = start();
    await working('check-1-1', 'check-1-3', 'check-2-1');
    const state = drive.state(root)!;
    expect(state.step).toMatchObject({ kind: 'check', part: 'C2' });
    expect(state.others.map(({ step }) => step!.part)).toEqual(['C5', 'C2']);
    const chats = [state, ...state.others].map(({ conversation_id }) => conversation_id);
    expect(new Set(chats).size).toBe(3);
    await drive.stop(root);
  });

  it('writes only when everything is checked, one chapter after the other', async () => {
    const drive = start();
    await working('check-1-1', 'check-1-3', 'check-2-1');
    const seen = await finish(drive);
    expect(drive.state(root)).toMatchObject({ state: 'done', others: [] });
    expect(seen.filter((open) => open.some((unit) => unit.startsWith('write')))).toEqual([['write-1'], ['write-2']]);
    expect(seen.every((open) => new Set(open).size === open.length && open.length <= 3)).toBe(true);
  });

  it('goes on in the same chat with the piece that needs what was read there', async () => {
    const drive = start();
    await working('check-1-1', 'check-1-3', 'check-2-1');
    const { chat, done } = turnFor('check-1-1');
    await done();
    await working('check-1-2', 'check-1-3', 'check-2-1');
    expect(turnFor('check-1-2').chat).toBe(chat);
    expect(archived).not.toContain(chat);
    await drive.stop(root);
  });

  it('uses as many as the user wants', async () => {
    const drive = start(1);
    await working('check-1-1');
    expect(Math.max(...(await finish(drive)).map((open) => open.length))).toBe(1);
  });

  it('gets along with fewer when the service has too many requests, and hands the piece to another chat', async () => {
    const drive = start();
    await working('check-1-1', 'check-1-3', 'check-2-1');
    const { chat, fail } = turnFor('check-1-3');
    fail('RATE_LIMITED');
    await vi.waitFor(() => expect(archived).toContain(chat));
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(units()).toEqual(['check-1-1', 'check-2-1']);
    // The others go on, so there is nothing to wait for.
    expect(waited).toBe(0);
    await turnFor('check-2-1').done();
    await vi.waitFor(() => expect(turns).toHaveLength(2));
    // After a while it is tried again.
    clock = 11 * 60_000;
    await turnFor('check-1-1').done();
    await vi.waitFor(() => expect(turns).toHaveLength(3));
    await finish(drive);
    expect(drive.state(root)!.state).toBe('done');
  });

  it('waits for the service when even one chat is too many', async () => {
    const drive = start();
    await working('check-1-1', 'check-1-3', 'check-2-1');
    for (const turn of turns) turn.fail('RATE_LIMITED');
    await vi.waitFor(() => expect(waited).toBe(30_000));
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    await drive.stop(root);
  });

  it('begins nothing more when only the user can help, lets the others finish and keeps the chat that says why', async () => {
    const drive = start();
    await working('check-1-1', 'check-1-3', 'check-2-1');
    const { chat, fail } = turnFor('check-2-1');
    fail('BILLING_REQUIRED');
    await vi.waitFor(() => expect(drive.state(root)!.message).toContain('BILLING_REQUIRED'));
    expect(drive.state(root)!.state).toBe('running');
    await turnFor('check-1-1').done();
    await turnFor('check-1-3').done();
    await vi.waitFor(() => expect(drive.state(root)!.state).toBe('failed'));
    expect(turns).toEqual([]);
    expect(drive.state(root)).toMatchObject({ conversation_id: chat, others: [] });
    expect(archived).not.toContain(chat);
    // What the others found is kept.
    expect((await project.service.view(root))!.checked.done).toBe(2);
  });

  it('stops all of them when asked', async () => {
    const drive = start();
    await working('check-1-1', 'check-1-3', 'check-2-1');
    await drive.stop(root);
    expect(turns).toEqual([]);
    expect(drive.state(root)).toMatchObject({ state: 'stopped', others: [] });
  });
});

describe('reading the code through with several chats', () => {
  it('lets one of them, not a new one, say what all of it is together', async () => {
    await fs.rm(path.join(root, '.woody'), { recursive: true });
    for (let index = 0; index < 40; index++) {
      // oxlint-disable-next-line no-await-in-loop -- a few small files
      await fs.writeFile(path.join(root, 'src', `part${index}.c`), `int part${index};\n`);
    }
    const drive = start();
    await working('read-1', 'read-2');
    const said = (points: string[]) => ({
      files: points.map((file) => ({ path: file, text: `负责 ${file} 的事` })),
      about: '电能表的软件',
    });
    const [front, other] = [drive.state(root)!, drive.state(root)!.others[0]];
    HANDED['read-1'] = said(front.step!.points);
    HANDED['read-2'] = said(other.step!.points);
    HANDED['read-all'] = said([]);
    const chats = turns.map(({ chat }) => chat);
    await turnFor('read-1').done();
    await turnFor('read-2').done();
    await working('read-all');
    expect(chats).toContain(turnFor('read-all').chat);
    await turnFor('read-all').done();
    await working('check-1-1', 'check-1-3', 'check-2-1');
    await drive.stop(root);
  });
});

describe('what an agent asks for while others work', () => {
  it('is its own unit, or it hears that it has to name it', async () => {
    const drive = start();
    await working('check-1-1', 'check-1-3', 'check-2-1');
    const { text, error } = await project.call({ op: 'next' });
    expect(error).toBe(true);
    expect(text).toContain('the one your message names');
    expect((await project.call({ op: 'next', unit: 'check-2-1' })).text).toContain('Unit check-2-1');
    await turnFor('check-2-1').done();
    expect((await project.call({ op: 'next', unit: 'check-2-1' })).text).toContain('check-2-1 is done');
    await drive.stop(root);
  });
});
