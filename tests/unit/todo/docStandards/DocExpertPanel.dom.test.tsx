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

const mocks = vi.hoisted(() => ({ manual: vi.fn(), send: vi.fn(), success: vi.fn(), error: vi.fn() }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return { ...actual, Message: { ...actual.Message, success: mocks.success, error: mocks.error } };
});
vi.mock('@/common', () => ({
  ipcBridge: {
    team: { sendMessageToAgent: { invoke: mocks.send } },
    shell: { openFile: { invoke: vi.fn() } },
    manualRun: { state: { invoke: mocks.manual }, changed: { on: () => () => {} } },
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
  it('sends the manual task to the expert, naming the standard', async () => {
    mocks.send.mockResolvedValue({});
    renderPanel();
    fireEvent.click(screen.getByTestId('workbench-doc-manual'));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
    const { input, slot_id } = mocks.send.mock.calls[0][0];
    expect(slot_id).toBe('slot-doc');
    expect(input).toContain('team.workbench.docs.task.standard');
  });

  it('cannot start a manual before the requirement folder is chosen', () => {
    renderPanel({ ...workbench, settings: { ...workbench.settings, requirements_dir: null } });
    expect((screen.getByTestId('workbench-doc-manual') as HTMLButtonElement).disabled).toBe(true);
  });

  it('says so when the task cannot be sent', async () => {
    mocks.send.mockRejectedValue(new Error('offline'));
    renderPanel();
    fireEvent.click(screen.getByTestId('workbench-doc-manual'));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('team.workbench.docs.sendFailed'));
  });

  it('offers a new manual only while none is in work: that one has its own card', async () => {
    const drive = { state: 'running', step: null, conversation_id: null, approval: false, message: '' };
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
