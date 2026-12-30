/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import type { ManualDetail, ManualState } from '@/common/types/todo/manualRun';
import type { Progress, Project, Working } from '../../../packages/manual-app/src/shared/types';
import { detail, drive, part, point } from './fixtures';

const mocks = vi.hoisted(() => ({
  overviewText: vi.fn(),
  progress: vi.fn(),
  code: vi.fn(),
  resume: vi.fn(),
  pause: vi.fn(),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key) }),
}));
vi.mock('@/common', () => ({
  ipcBridge: {
    manualRun: {
      resume: { invoke: mocks.resume },
      stop: { invoke: mocks.pause },
      overviewText: { invoke: mocks.overviewText },
    },
  },
}));
vi.mock('../../../packages/manual-app/src/shared/calls', () => ({
  projectCalls: { progress: { invoke: mocks.progress }, code: { invoke: mocks.code } },
}));
vi.mock('@renderer/pages/team/Workbench/DocsTab/ManualRun/DecisionDrawer', () => ({ default: (): null => null }));
vi.mock('@renderer/pages/team/Workbench/DocsTab/ManualRun/UpdateModal', () => ({ default: (): null => null }));
vi.mock('../../../packages/manual-app/src/renderer/pages/Work/Finish', () => ({ default: () => <p>finish</p> }));

import CodePane from '../../../packages/manual-app/src/renderer/pages/Work/Stage/CodePane';
import Work from '../../../packages/manual-app/src/renderer/pages/Work';

const PROJECT: Project = {
  id: 'p',
  name: 'DM-1',
  code: 'C:\\code',
  requirements: '',
  output: 'C:\\out',
  created_at: 0,
  opened_at: 0,
  spent_ms: 0,
};
const inCache = (children: React.ReactNode) => (
  <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>{children}</SWRConfig>
);

beforeEach(() => {
  vi.clearAllMocks();
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as never;
  mocks.code.mockResolvedValue({ title: 'src/a.c', first: 6, lines: ['int a;', 'int b;'], hit: 1 });
});
afterEach(cleanup);

describe('the code beside the answers', () => {
  it('goes with one question at a time', async () => {
    const chapter = part('C7', { points: [point('Q1', 'told'), point('Q2', 'told', 9), point('Q3', 'none')] });
    const at = (id: string) => ({
      scene: { kind: 'answer' as const, part: 'C7', point: id },
      next: null,
      isHidden: () => false,
      ticked: () => 0,
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pane = (id: string) => inCache(<CodePane id='p' part={chapter} doing={null} playback={at(id)} />);
    const { rerender } = render(pane('Q1'));
    await waitFor(() => expect(screen.getByText('int b;')).toHaveAttribute('data-hit'));
    rerender(pane('Q2'));
    rerender(pane('Q3'));

    expect(screen.queryAllByText(/^Q\d 问题$/).map((asked) => asked.textContent)).toEqual(['Q3 问题']);
    expect(screen.getByText('manualApp.work.code.nowhere')).toBeInTheDocument();
    expect(errors.mock.calls.flat().join(' ')).not.toContain('same key');
    errors.mockRestore();
  });
});

describe('the page of a manual', () => {
  const show = async (
    state: Partial<ManualState>,
    now: ManualDetail | null = detail('1', part('C7')),
    working: Working[] = []
  ) => {
    const progress: Progress = {
      state: { template: { builtin: 'zh' }, run: { built: null } as never, drive: null, ...state },
      detail: now,
      working,
      log: [{ id: 1, at: 61_000, key: 'started', values: {} }],
      spent_ms: 61_000,
      percent: 12,
    };
    mocks.progress.mockResolvedValue(progress);
    const [onFolders, onModel, onWrite] = [vi.fn(), vi.fn(), vi.fn()];
    render(inCache(<Work project={PROJECT} onFolders={onFolders} onModel={onModel} onWrite={onWrite} />));
    await waitFor(() => expect(mocks.progress).toHaveBeenCalled());
    return { onFolders, onModel, onWrite };
  };

  it('says why it halted, and leads to the model and on with the work', async () => {
    mocks.resume.mockResolvedValue(undefined);
    const { onModel } = await show({ drive: drive({ state: 'failed', message: '服务商拒绝了 API Key。' }) });

    expect(await screen.findByTestId('work-why')).toHaveTextContent('服务商拒绝了 API Key。');
    fireEvent.click(screen.getByTestId('work-model'));
    expect(onModel).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('work-resume'));
    await waitFor(() => expect(mocks.resume).toHaveBeenCalledWith({ team_id: 'p' }));
  });

  it('names the chapter, the step and what was done', async () => {
    await show({ drive: drive() });

    expect(await screen.findByTestId('work-title')).toHaveTextContent('第C7章');
    expect(screen.getByTestId('lcd')).toHaveAttribute('aria-label', expect.stringContaining('12'));
    expect(screen.getByTestId('log')).toHaveTextContent('1:01manualApp.log.started');
    expect(screen.getByTestId('tasks')).toHaveTextContent('Q1 问题');
  });

  it('shows the chats that work at the same time, and brings the one pressed to the front', async () => {
    const chat = (id: number, about: string, file: string): Working => ({
      id,
      part: about,
      title: '',
      points: ['Q1'],
      doing: { kind: 'read', values: { file }, code: null },
    });
    const chats = [chat(1, 'C7', 'energy.c'), chat(2, 'C8', 'display.c')];
    await show({ drive: drive() }, detail('1', part('C7'), part('C8'), part('C9')), chats);

    const cards = await screen.findAllByTestId('chat');
    expect(cards.map((card) => card.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
    expect(screen.getByTestId('work-title')).toHaveTextContent('第C7章');
    fireEvent.click(cards[1]);
    expect(screen.getByTestId('work-title')).toHaveTextContent('第C8章');
    // Both are being checked; the third chapter waits.
    const label = (id: string) => screen.getByTestId(`task-${id}`).querySelector('small')?.textContent?.split(' ')[0];
    expect(['C7', 'C8', 'C9'].map(label)).toEqual([
      'manualApp.work.tasks.now.check',
      'manualApp.work.tasks.now.check',
      'manualApp.work.tasks.wait',
    ]);
  });

  it('tells chats at the same chapter apart by what they look for', async () => {
    const chat = (id: number, points: string[]): Working => {
      return { id, part: 'C7', title: '', points, doing: { kind: 'think', values: {}, code: null } };
    };
    const chapter = part('C7', { points: [point('Q1'), point('Q2'), point('Q3', 'told')] });
    await show({ drive: drive() }, detail('1', chapter), [chat(1, ['Q1']), chat(2, ['Q2']), chat(3, ['Q3'])]);

    const cards = (await screen.findAllByTestId('chat')).map(({ textContent }) => textContent);
    expect(cards).toHaveLength(3);
    expect(cards[0]).toContain('Q1');
    expect(cards[1]).toContain('Q2');
    expect(cards[2]).toContain('manualApp.work.chats.done');
  });

  it('shows no cards for a single chat', async () => {
    const one: Working = {
      id: 1,
      part: 'C7',
      title: '',
      points: [],
      doing: { kind: 'think', values: {}, code: null },
    };
    await show({ drive: drive() }, undefined, [one]);

    await screen.findByTestId('work-title');
    expect(screen.queryByTestId('chats')).toBeNull();
  });

  it('shows the files being read through, and what each turned out to be for', async () => {
    const step = { kind: 'read' as const, title: '', position: 1, total: 2, part: '', points: ['src/a.c'] };
    const overview = {
      file: 'C:\\a.md',
      source: 'generated' as const,
      name: '',
      described: 900,
      total: 1500,
      reading: { done: 1, total: 3 },
      updated_at: 0,
    };
    mocks.overviewText.mockResolvedValue({ text: '', entries: [{ files: ['src/b.c'], text: '负责结算' }] });
    const chat: Working = {
      id: 1,
      part: '',
      title: '',
      points: ['src/a.c'],
      doing: { kind: 'purpose', values: {}, code: null },
    };
    // What is known of the manual before says nothing about this one.
    await show({ drive: drive({ step }), overview }, detail('1', part('C7')), [chat]);

    expect(await screen.findByTestId('purpose')).toHaveTextContent('src/b.c负责结算');
    expect(screen.getByTestId('stage-reading')).toHaveTextContent('src/a.c');
    expect(screen.getByTestId('work-title')).toHaveTextContent('manualApp.work.reading.headline');
    expect(screen.getByTestId('task-files')).toHaveTextContent('{"done":1,"total":3}');
    expect(screen.getByTestId('action')).toHaveTextContent('manualApp.doing.purpose');
  });

  it('offers to start when nothing is written yet', async () => {
    const { onWrite } = await show({ run: null }, null);
    fireEvent.click(await screen.findByTestId('work-start'));

    expect(onWrite).toHaveBeenCalled();
  });
});
