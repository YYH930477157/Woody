/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { PlaneConfigView } from '@/common/types/todo/planeTypes';
import type { WorkbenchSettings } from '@/common/types/todo/workbench';
import type { WorkbenchEntry } from '@/renderer/pages/todo/workbench/useWorkbenches';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  showOpen: vi.fn(),
  planeConfig: vi.fn(),
  error: vi.fn(),
  workbenches: [] as WorkbenchEntry[],
}));
vi.mock('@/common', () => ({
  ipcBridge: {
    workbench: { save: { invoke: mocks.save } },
    plane: { config: { invoke: mocks.planeConfig } },
    dialog: { showOpen: { invoke: mocks.showOpen } },
    shell: { openFile: { invoke: vi.fn() } },
  },
}));
vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  return { ...actual, Message: { ...actual.Message, success: vi.fn(), error: mocks.error } };
});
vi.mock('@/renderer/pages/todo/workbench/useWorkbenches', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/renderer/pages/todo/workbench/useWorkbenches')>();
  return {
    ...actual,
    useWorkbenches: () => ({ workbenches: mocks.workbenches, workbenchOf: vi.fn(), refresh: vi.fn() }),
  };
});
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
}));

import WorkbenchSettingsModal from '@/renderer/pages/team/Workbench/WorkbenchSettingsModal';
import { SWRConfig } from 'swr';
import { toWorkbench } from '@/renderer/pages/todo/workbench/useWorkbenches';

beforeEach(() => {
  mocks.planeConfig.mockResolvedValue({ connections: [], encryption_available: true });
  mocks.workbenches = [];
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const team = { id: 'team-1', name: '北辰 A1', workspace: 'D:/work', assistants: [] } as unknown as TTeam;
const other = { id: 'team-2', name: '天枢平台', workspace: 'D:/ts', assistants: [] } as unknown as TTeam;
const settings = (requirements_dir: string | null): WorkbenchSettings => ({
  team_id: 'team-1',
  aliases: [],
  plane_projects: [],
  requirements_dir,
  updated_at: requirements_dir ? 2 : 1,
});

describe('workbench settings', () => {
  it('keeps an alias typed before the requirement folder was chosen', async () => {
    mocks.save.mockResolvedValue(settings('D:\reqs'));
    const { rerender } = render(
      <WorkbenchSettingsModal workbench={toWorkbench(team, [settings(null)])} visible onClose={vi.fn()} />
    );
    const input = screen.getByTestId('workbench-aliases').querySelector('input')!;
    fireEvent.change(input, { target: { value: 'BC-A1' } });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
    expect(await screen.findByText('BC-A1')).toBeInTheDocument();

    // Choosing the folder saves it at once; the reloaded settings arrive while the dialog is open.
    rerender(<WorkbenchSettingsModal workbench={toWorkbench(team, [settings('D:\reqs')])} visible onClose={vi.fn()} />);
    expect(screen.getByText('BC-A1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'team.workbench.settings.save' }));
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({
        team_id: 'team-1',
        aliases: ['BC-A1'],
        plane_projects: [],
        name: '北辰 A1',
      })
    );
  });

  const connection = (projects: { id: string; name: string; identifier: string }[]) =>
    ({
      connections: [
        {
          id: 'c1',
          name: '内网 Plane',
          url: '',
          base_url: '',
          workspace_slug: 'w',
          has_token: true,
          active: true,
          user: null,
          last_sync_at: 1,
          last_sync_error: null,
          last_sync_count: 0,
          projects,
        },
      ],
      encryption_available: true,
    }) as PlaneConfigView;

  // A fresh SWR cache per test, so one test's Plane list does not leak into the next.
  const renderModal = (workbench: WorkbenchEntry) =>
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <WorkbenchSettingsModal workbench={workbench} visible onClose={vi.fn()} />
      </SWRConfig>
    );

  it('binds a Plane project from the last sync, and will not take one bound to another workbench', async () => {
    mocks.planeConfig.mockResolvedValue(
      connection([
        { id: 'p-bc', name: '北辰电表', identifier: 'BCDB' },
        { id: 'p-ts', name: 'TS 平台', identifier: 'TS' },
      ])
    );
    const tsProject = { connection_id: 'c1', project_id: 'p-ts', name: 'TS 平台', identifier: 'TS' };
    mocks.workbenches = [
      toWorkbench(other, [
        { team_id: 'team-2', aliases: [], plane_projects: [tsProject], requirements_dir: null, updated_at: 1 },
      ]),
    ];
    mocks.save.mockResolvedValue(settings(null));
    renderModal(toWorkbench(team, [settings(null)]));

    fireEvent.click(screen.getByTestId('workbench-plane-projects'));
    const options = await waitFor(() => {
      const found = [...document.querySelectorAll('.arco-select-option')];
      if (found.length < 2) throw new Error('Plane projects not listed yet');
      return found;
    });
    const taken = options.find((option) => option.textContent?.startsWith('TS 平台'));
    expect(taken?.className).toContain('disabled');
    expect(taken?.textContent).toContain('team.workbench.settings.planeTaken');
    fireEvent.click(options.find((option) => option.textContent === '北辰电表 (BCDB)')!);

    fireEvent.click(screen.getByRole('button', { name: 'team.workbench.settings.save' }));
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
          plane_projects: [{ connection_id: 'c1', project_id: 'p-bc', name: '北辰电表', identifier: 'BCDB' }],
        })
      )
    );
  });

  it('searches the Plane projects by characters that are not adjacent and binds the one found', async () => {
    mocks.planeConfig.mockResolvedValue(
      connection([
        { id: 'p-ts', name: '天枢平台', identifier: 'TSPT' },
        { id: 'p-bc', name: '北辰电表二期', identifier: 'BCDB2' },
        { id: 'p-zh', name: 'Zhenghe M2', identifier: 'ZHM2' },
      ])
    );
    mocks.save.mockResolvedValue(settings(null));
    renderModal(toWorkbench(team, [settings(null)]));

    const field = screen.getByTestId('workbench-plane-projects');
    fireEvent.click(field);
    await waitFor(() => {
      if (document.querySelectorAll('.arco-select-option').length < 3) throw new Error('Plane projects not listed yet');
    });
    fireEvent.change(field.querySelector('input')!, { target: { value: '北电' } });
    const options = await waitFor(() => {
      const found = [...document.querySelectorAll('.arco-select-option')];
      if (found.length !== 1) throw new Error(`still ${found.length} options`);
      return found;
    });
    expect(options[0].textContent).toBe('北辰电表二期 (BCDB2)');
    fireEvent.click(options[0]);

    fireEvent.click(screen.getByRole('button', { name: 'team.workbench.settings.save' }));
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
          plane_projects: [{ connection_id: 'c1', project_id: 'p-bc', name: '北辰电表二期', identifier: 'BCDB2' }],
        })
      )
    );
  });

  it('says how to connect Plane when there is no connection', async () => {
    renderModal(toWorkbench(team, [settings(null)]));
    expect(await screen.findByTestId('workbench-plane-none')).toHaveTextContent(
      'team.workbench.settings.planeNotConnected'
    );
  });

  it('says why saving failed when another workbench took the project meanwhile', async () => {
    mocks.save.mockRejectedValue(new Error('workbench.planeProjectTaken'));
    renderModal(toWorkbench(team, [settings(null)]));
    fireEvent.click(screen.getByRole('button', { name: 'team.workbench.settings.save' }));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('team.workbench.settings.planeTakenError'));
  });
});
