/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ManualDetail, ManualDrive } from '@/common/types/todo/manualRun';
import type { Request } from '@process/services/memory/hiddenTurn';
import type { ManualConversations } from '@process/services/memory/manual/workbench/conversations';
import { doingOf, type ChatMessage } from '../../../packages/manual-app/src/main/work/activity';
import { guardedConversations } from '../../../packages/manual-app/src/main/work/gatekeeper';
import { changesOf, createWatcher } from '../../../packages/manual-app/src/main/work/watcher';
import type { Project } from '../../../packages/manual-app/src/shared/types';
import { detail, drive, paragraph, part, point } from './fixtures';

describe('what a chat asks for', () => {
  const answered = async (asked: { call_id: string; command_type?: string }[]) => {
    const request = vi.fn(async (method: string) => (method === 'GET' ? asked : null));
    let count: ((pending: number) => void) | undefined;
    const turn: ManualConversations['turn'] = (_id, _text, onConfirmations) => {
      count = onConfirmations;
      return { answer: Promise.resolve(''), cancel: async () => {} };
    };
    guardedConversations(request as unknown as Request, { turn } as ManualConversations).turn('chat', 'go');
    count!(0);
    expect(request).not.toHaveBeenCalled();
    count!(asked.length);
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(asked.length + 1));
    return request.mock.calls.slice(1).map((call) => (call as unknown[])[2]);
  };

  it('is allowed when it reads or hands in', async () => {
    expect(await answered([{ call_id: '1', command_type: 'mcp' }])).toEqual([
      { msg_id: '1', data: { value: 'proceed_always' }, always_allow: true },
    ]);
  });

  it('is refused when it runs programs, changes files or is unknown', async () => {
    const asked = [{ call_id: '1', command_type: 'exec' }, { call_id: '2', command_type: 'edit' }, { call_id: '3' }];

    for (const answer of await answered(asked)) expect(answer).toMatchObject({ data: { value: 'cancel' } });
  });
});

describe('what a chat is doing', () => {
  let code: string;
  beforeEach(() => {
    code = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-doing-'));
    fs.writeFileSync(path.join(code, 'a.c'), 'one\ntwo\nthree\nfour');
  });
  afterEach(() => fs.rmSync(code, { recursive: true, force: true }));
  const call = (name: string, args: object, more: object = { status: 'completed' }): ChatMessage => ({
    id: name,
    type: 'tool_call',
    content: JSON.stringify({ name, args, ...more }),
  });

  it('is shown with the lines it reads', async () => {
    const doing = await doingOf(code, drive(), [
      call('Read', { file_path: path.join(code, 'a.c'), offset: 2, limit: 2 }),
    ]);

    expect(doing.values).toEqual({ title: '计量功能', file: 'a.c', from: 2, to: 3 });
    expect(doing.code).toMatchObject({ title: 'a.c', first: 2, lines: ['two', 'three'] });
  });

  it('is shown with what a search found, without the way to the project', async () => {
    const output = `${path.join(code, 'src', 'a.c')}:12:int energy;\n`;
    const doing = await doingOf(code, drive(), [call('Grep', { pattern: 'energy' }, { output })]);

    expect(doing.kind).toBe('search');
    expect(doing.code!.lines).toEqual(['src/a.c:12:int energy;']);
  });

  it.each([
    ['next', 'check', 'take'],
    ['submit', 'check', 'hand'],
    ['survey', 'plan', 'plan'],
    ['submit', 'write', 'write'],
  ] as const)('op %s of a %s is told as %s', async (op, step, kind) => {
    const at = drive({ step: { kind: step, title: '', position: 1, total: 1 } });

    expect((await doingOf(code, at, [call('manual_run', { op }, { status: 'running' })])).kind).toBe(kind);
  });

  it('is waiting when the last try failed', async () => {
    const doing = await doingOf(code, drive({ message: 'x'.repeat(200) }), [call('Read', { file_path: 'a.c' })]);

    expect(doing.kind).toBe('retry');
    expect(String(doing.values.message)).toHaveLength(81);
  });

  it('is thinking when its messages say nothing', async () => {
    const broken: ChatMessage = { id: '1', type: 'tool_call', content: '{"name":' };

    expect((await doingOf(code, drive(), [{ id: '2', type: 'text', content: 'hm' }])).kind).toBe('think');
    expect((await doingOf(code, drive(), [broken])).kind).toBe('think');
  });
});

describe('what was done', () => {
  it('is told once for every answer, with its place', () => {
    const before = detail('1', part('C7'));
    const after = detail('2', part('C7', { points: [point('Q1', 'told'), point('Q2', 'unclear')] }));

    expect(changesOf(before, after)).toEqual([
      { key: 'found', values: { question: 'Q1 问题', file: 'src/a.c', line: 7, title: '第C7章' } },
      { key: 'unclear', values: { question: 'Q2 问题', title: '第C7章' } },
    ]);
    expect(changesOf(after, after)).toEqual([]);
  });

  it('is told for a chapter that was written, sent back and finished', () => {
    const points = [point('Q1', 'told')];
    const at = (needs: 'write' | 'review' | 'nothing', remarks: string[] = []) =>
      detail(needs, part('C7', { needs, points, remarks }));
    const keys = (before: ManualDetail, after: ManualDetail) => changesOf(before, after).map(({ key }) => key);

    expect(keys(at('write'), at('review'))).toEqual(['written']);
    expect(keys(at('review'), at('write', ['unclear']))).toEqual(['corrected']);
    expect(keys(at('review'), at('nothing'))).toEqual(['finished']);
  });
});

describe('the watcher', () => {
  const PROJECT: Project = {
    id: 'p',
    name: 'DM-1',
    code: 'C:\\code',
    requirements: '',
    output: 'C:\\out',
    created_at: 0,
    opened_at: 0,
    spent_ms: 1000,
  };
  const setUp = () => {
    const world = { time: 0, drive: null as ManualDrive | null, detail: detail('1', part('C7')) };
    const saveSpent = vi.fn();
    const watcher = createWatcher({
      request: (async () => ({ items: [] })) as unknown as Request,
      manual: { detail: async (_code, known) => (known === world.detail.stamp ? null : world.detail) },
      drive: { state: () => world.drive },
      stateOf: async () => ({ template: { builtin: 'zh' }, run: {} as never, drive: world.drive }),
      saveSpent,
      now: () => world.time,
    });
    watcher.follow(PROJECT);
    return { world, watcher, saveSpent };
  };
  afterEach(() => vi.useRealTimers());

  it('counts only the time of the work, and not the time the computer slept', async () => {
    vi.useFakeTimers();
    const { world, watcher } = setUp();
    world.time = 50_000;
    await watcher.tick();
    world.drive = drive();
    await watcher.tick();
    world.time += 2_000;
    await watcher.tick();
    world.time += 3_600_000;
    await watcher.tick();

    expect((await watcher.progress(PROJECT)).spent_ms).toBe(1000 + 2_000 + 5_000);
    watcher.dispose();
  });

  it('tells the last answers before the end, and keeps the time', async () => {
    vi.useFakeTimers();
    const { world, watcher, saveSpent } = setUp();
    world.drive = drive();
    await watcher.tick();
    world.time += 1_000;
    await watcher.tick();
    world.detail = detail('2', part('C7', { needs: 'nothing', blocks: [paragraph('text')] }));
    world.drive = drive({ state: 'done', step: null });
    await watcher.tick();

    const { log, doing } = await watcher.progress(PROJECT);
    expect(log.map(({ key }) => key)).toEqual(['done', 'finished', 'answered', 'started']);
    expect(doing).toBeNull();
    expect(saveSpent).toHaveBeenLastCalledWith('p', 2_000);
    watcher.dispose();
  });

  it('sends the chapters only when they changed', async () => {
    vi.useFakeTimers();
    const { watcher } = setUp();

    expect((await watcher.progress(PROJECT)).detail?.stamp).toBe('1');
    expect((await watcher.progress(PROJECT, '1')).detail).toBeNull();
    watcher.dispose();
  });
});
