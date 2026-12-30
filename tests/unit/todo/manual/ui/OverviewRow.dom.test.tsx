/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';
import type { ManualOverview } from '@/common/types/todo/manualRun';

const mocks = vi.hoisted(() => ({
  overview: vi.fn(),
  overviewText: vi.fn(),
  setOverview: vi.fn(),
  open: vi.fn(),
  showItem: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: object) =>
      `${key.replace('team.workbench.docs.manualDrive.', '')}${values ? ` ${JSON.stringify(values)}` : ''}`,
  }),
}));
vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return { ...actual, Message: { ...actual.Message, success: mocks.success, error: mocks.error } };
});
vi.mock('@/common', () => ({
  ipcBridge: {
    manualRun: {
      overview: { invoke: mocks.overview },
      overviewText: { invoke: mocks.overviewText },
      setOverview: { invoke: mocks.setOverview },
    },
    dialog: { showOpen: { invoke: mocks.open } },
    shell: { showItemInFolder: { invoke: mocks.showItem } },
  },
}));

import OverviewRow from '@/renderer/pages/team/Workbench/DocsTab/ManualRun/OverviewRow';

const known = (over: Partial<ManualOverview> = {}): ManualOverview => ({
  file: 'D:\\code\\.woody\\code-overview.md',
  source: 'generated',
  name: '',
  described: 12,
  total: 12,
  reading: null,
  updated_at: 0,
  ...over,
});
const show = async (overview: ManualOverview | null) => {
  mocks.overview.mockResolvedValue(overview);
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <OverviewRow team_id='t' />
    </SWRConfig>
  );
  return screen.findByTestId('manual-overview');
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.setOverview.mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('what is known about the files of the code', () => {
  it.each([
    ['none', null],
    ['generated', known()],
    ['partly', known({ described: 5 })],
    ['imported', known({ source: 'imported', name: 'a.md', described: 9 })],
    ['importedPlain', known({ source: 'imported', name: 'a.md', described: 0 })],
    ['edited', known({ source: 'edited' })],
  ])('is said in plain words: %s', async (says, overview) => {
    expect((await show(overview)).textContent?.split(' ')[0]).toBe(`overview.${says}`);
  });

  it('has nothing to look at or read again before there is a document', async () => {
    await show(null);
    expect(screen.queryByTestId('manual-overview-open')).toBeNull();
    expect(screen.queryByTestId('manual-overview-again')).toBeNull();
    expect(screen.getByTestId('manual-overview-import')).toBeEnabled();
  });

  it('comes from a document the user has', async () => {
    await show(null);
    mocks.open.mockResolvedValue(['D:\\a.md']);
    mocks.overview.mockResolvedValue(known({ source: 'imported', name: 'a.md' }));
    fireEvent.click(screen.getByTestId('manual-overview-import'));
    await waitFor(() => expect(screen.getByTestId('manual-overview')).toHaveAttribute('data-source', 'imported'));
    expect(mocks.setOverview).toHaveBeenCalledWith({ team_id: 't', file: 'D:\\a.md' });
  });

  it('stays as it is when the user chooses no document, or one that cannot be read', async () => {
    await show(known());
    mocks.open.mockResolvedValueOnce(undefined);
    fireEvent.click(screen.getByTestId('manual-overview-import'));
    await waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1));
    expect(mocks.setOverview).not.toHaveBeenCalled();

    mocks.open.mockResolvedValueOnce(['D:\\a.zip']);
    mocks.setOverview.mockRejectedValue(new Error('manualRun.overviewUnreadable'));
    fireEvent.click(screen.getByTestId('manual-overview-import'));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('errors.overviewUnreadable'));
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it('is only given up after a question', async () => {
    await show(known({ source: 'edited' }));
    fireEvent.click(screen.getByTestId('manual-overview-again'));
    expect(mocks.setOverview).not.toHaveBeenCalled();
    fireEvent.click(
      (await screen.findByText('overview.againConfirm'))
        .closest('.arco-popconfirm')!
        .querySelector('.arco-btn-primary')!
    );
    await waitFor(() => expect(mocks.setOverview).toHaveBeenCalledWith({ team_id: 't', file: null }));
  });

  it('can be read, and found in its folder', async () => {
    mocks.overviewText.mockResolvedValue({
      text: '# 软件架构\n\n> 自动写的\n\n## `src/`\n\n- `display.c`: 负责轮显\n\n| 文件 | 说明 |\n| --- | --- |\n| `relay.c` | 负责跳闸 |',
      entries: [],
    });
    await show(known());
    fireEvent.click(screen.getByTestId('manual-overview-open'));
    const text = within(await screen.findByTestId('manual-overview-text'));
    expect((await text.findByText('display.c')).tagName).toBe('CODE');
    expect(text.queryByText(/[#>`]/)).toBeNull();
    expect(text.getAllByRole('row').map(({ textContent }) => textContent)).toEqual(['文件说明', 'relay.c负责跳闸']);
    mocks.showItem.mockResolvedValue(undefined);
    fireEvent.click(screen.getByTestId('manual-overview-folder'));
    expect(mocks.showItem).toHaveBeenCalledWith('D:\\code\\.woody\\code-overview.md');
  });
});
