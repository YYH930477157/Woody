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
import type { Progress, Project } from '../../../packages/manual-app/src/shared/types';
import { detail, drive, part, point } from './fixtures';

const mocks = vi.hoisted(() => ({ progress: vi.fn(), code: vi.fn(), resume: vi.fn(), pause: vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key) }),
}));
vi.mock('@/common', () => ({
  ipcBridge: { manualRun: { resume: { invoke: mocks.resume }, stop: { invoke: mocks.pause } } },
}));
vi.mock('../../../packages/manual-app/src/shared/calls', () => ({
  projectCalls: { progress: { invoke: mocks.progress }, code: { invoke: mocks.code } },
}));
vi.mock('@renderer/pages/team/Workbench/DocsTab/ManualRun/DecisionDrawer', () => ({ default: (): null => null }));
vi.mock('@renderer/pages/team/Workbench/DocsTab/ManualRun/UpdateModal', () => ({ default: (): null => null }));
vi.mock('../../../packages/manual-app/src/renderer/pages/Work/Finish', () => ({ default: () => <p>finish</p> }));

import CodePane from '../../../packages/manual-app/src/renderer/pages/Work/CodePane';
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
  const show = async (state: Partial<ManualState>, now: ManualDetail | null = detail('1', part('C7'))) => {
    const progress: Progress = {
      state: { template: { builtin: 'zh' }, run: { built: null } as never, drive: null, ...state },
      detail: now,
      doing: null,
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

  it('offers to start when nothing is written yet', async () => {
    const { onWrite } = await show({ run: null }, null);
    fireEvent.click(await screen.findByTestId('work-start'));

    expect(onWrite).toHaveBeenCalled();
  });
});
