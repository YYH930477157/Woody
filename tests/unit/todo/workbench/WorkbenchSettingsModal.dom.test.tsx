/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { WorkbenchSettings } from '@/common/types/todo/workbench';

const mocks = vi.hoisted(() => ({ save: vi.fn(), showOpen: vi.fn() }));
vi.mock('@/common', () => ({
  ipcBridge: {
    workbench: { save: { invoke: mocks.save } },
    dialog: { showOpen: { invoke: mocks.showOpen } },
    shell: { openFile: { invoke: vi.fn() } },
  },
}));
vi.mock('@arco-design/web-react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@arco-design/web-react')>();
  return { ...actual, Message: { ...actual.Message, success: vi.fn(), error: vi.fn() } };
});
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
}));

import WorkbenchSettingsModal from '@/renderer/pages/team/Workbench/WorkbenchSettingsModal';
import { toWorkbench } from '@/renderer/pages/todo/workbench/useWorkbenches';

afterEach(cleanup);

const team = { id: 'team-1', name: '北辰 A1', workspace: 'D:/work', assistants: [] } as unknown as TTeam;
const settings = (requirements_dir: string | null): WorkbenchSettings => ({
  team_id: 'team-1',
  aliases: [],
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
      expect(mocks.save).toHaveBeenCalledWith({ team_id: 'team-1', aliases: ['BC-A1'], name: '北辰 A1' })
    );
  });
});
