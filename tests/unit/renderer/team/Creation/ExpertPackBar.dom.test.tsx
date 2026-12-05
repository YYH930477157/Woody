/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BUILTIN_EXPERT_PACKS, type ExpertPackEntry } from '@/common/types/team/expertPack';

const { messageSuccessMock, messageErrorMock } = vi.hoisted(() => ({
  messageSuccessMock: vi.fn(),
  messageErrorMock: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts ? `${key}:${JSON.stringify(opts)}` : key),
  }),
}));

vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: {
      ...actual.Message,
      success: (...args: unknown[]) => messageSuccessMock(...args),
      error: (...args: unknown[]) => messageErrorMock(...args),
    },
  };
});

import ExpertPackBar from '@/renderer/pages/team/WorkflowPresets/ModuleExperts/ExpertPackBar';

const packs: ExpertPackEntry[] = BUILTIN_EXPERT_PACKS.map((manifest, index) => ({
  source: index === 0 ? 'project' : 'builtin',
  manifest,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ExpertPackBar', () => {
  it('applies the selected domain pack and exports .woody/pack.json with feedback', async () => {
    const onApplyPack = vi.fn();
    const onExportPack = vi.fn().mockResolvedValueOnce('E:/proj/.woody/pack.json');

    render(
      <ExpertPackBar
        packs={packs}
        activePackId={packs[0].manifest.id}
        canExport
        disabled={false}
        onApplyPack={onApplyPack}
        onExportPack={onExportPack}
      />
    );

    await userEvent.click(screen.getByTestId('team-experts-pack-apply'));
    expect(onApplyPack).toHaveBeenCalledWith(packs[0].manifest.id);

    await userEvent.click(screen.getByTestId('team-experts-pack-export'));
    expect(onExportPack).toHaveBeenCalledTimes(1);
    expect(messageSuccessMock).toHaveBeenCalled();
  });

  it('reports an error toast when exporting fails', async () => {
    const onExportPack = vi.fn().mockRejectedValueOnce(new Error('disk full'));

    render(
      <ExpertPackBar packs={packs} canExport disabled={false} onApplyPack={vi.fn()} onExportPack={onExportPack} />
    );

    await userEvent.click(screen.getByTestId('team-experts-pack-export'));
    expect(messageErrorMock).toHaveBeenCalledWith(expect.stringContaining('disk full'));
  });
});
