/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SWRConfig } from 'swr';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { WorkbenchEntry } from '@/renderer/pages/todo/workbench/useWorkbenches';

const mocks = vi.hoisted(() => ({ manual: vi.fn(), success: vi.fn(), error: vi.fn() }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return { ...actual, Message: { ...actual.Message, success: mocks.success, error: mocks.error } };
});
vi.mock('@/common', () => ({
  ipcBridge: {
    shell: { openFile: { invoke: vi.fn() } },
    manualRun: {
      state: { invoke: mocks.manual },
      changed: { on: () => () => {} },
      areas: { invoke: async () => [{ name: '显示', called: { zh: '显示', en: 'Display' } }] },
      builds: { invoke: async () => ({ current: null, choices: [] }) },
    },
    workbench: { documents: { invoke: async () => null } },
  },
}));
vi.mock('@renderer/pages/team/components/teamCreateModelResolver', () => ({
  resolveDefaultTeamAgentModel: vi.fn(),
}));

import { DocExpertPanel } from '@/renderer/pages/team/Workbench/DocsTab';

const team = {
  id: 'team-1',
  name: '北辰 A1',
  workspace: 'D:\\work\\beichen-a1',
  assistants: [{ slot_id: 'slot-doc', assistant_id: 'woody-doc-specialist', assistant_name: '文档专家' }],
} as unknown as TTeam;
const workbench: WorkbenchEntry = {
  team,
  settings: { team_id: 'team-1', aliases: [], requirements_dir: 'D:\\需求', updated_at: 0 },
  names: ['北辰 A1'],
};

const renderPanel = (entry: WorkbenchEntry = workbench) =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <MemoryRouter initialEntries={['/team/team-1']}>
        <Routes>
          <Route
            path='/team/:id'
            element={
              <DocExpertPanel workbench={entry} outputs={undefined} outputsLoading={false} onOpenMember={vi.fn()} />
            }
          />
          <Route path='/settings/doc-standards' element={<div data-testid='standards-page' />} />
        </Routes>
      </MemoryRouter>
    </SWRConfig>
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the documentation expert on the workbench', () => {
  it('opens the start dialog also for a workbench without any requirement documents', async () => {
    mocks.manual.mockResolvedValue({ template: { builtin: 'zh' }, run: null, drive: null });
    renderPanel({ ...workbench, settings: { ...workbench.settings, requirements_dir: null } });
    const button = screen.getByTestId('workbench-doc-manual') as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    expect(await screen.findByTestId('manual-start-basis')).toBeTruthy();
  });

  it('cannot start a manual for a team without a project folder', async () => {
    mocks.manual.mockResolvedValue(null);
    renderPanel({ ...workbench, team: { ...team, workspace: '' } });
    await waitFor(() => expect(mocks.manual).toHaveBeenCalled());
    expect((screen.getByTestId('workbench-doc-manual') as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers a new manual only while none is in work: that one has its own card', async () => {
    const drive = {
      state: 'running',
      id: 1,
      step: null,
      conversation_id: null,
      approval: false,
      message: '',
      others: [],
    };
    mocks.manual.mockResolvedValue({ template: true, run: null, drive });
    renderPanel();
    await screen.findByTestId('manual-run');
    expect(screen.queryByTestId('workbench-doc-manual')).toBeNull();
  });

  it('opens the document standards from the panel', async () => {
    renderPanel();
    fireEvent.click(screen.getByTestId('workbench-doc-standards'));
    expect(await screen.findByTestId('standards-page')).toBeTruthy();
  });
});
