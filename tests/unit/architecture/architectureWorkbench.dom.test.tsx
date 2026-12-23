/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CodebaseMemoryInspection,
  CodebaseMemoryStatus,
  CodebaseMemorySymbolInspection,
} from '@/common/types/codebaseMemory/types';

const api = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  start: vi.fn(),
  cancel: vi.fn(),
  include: vi.fn(),
  architecture: vi.fn(),
  openLens: vi.fn(),
  saveExperts: vi.fn(),
  repairExperts: vi.fn(),
  resetExperts: vi.fn(),
  openExpertsFile: vi.fn(),
  moduleCards: vi.fn(),
  inspect: vi.fn(),
  inspectSymbol: vi.fn(),
  readFileSnippet: vi.fn(),
  listDirs: vi.fn(),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    codebaseMemory: Object.fromEntries(Object.entries(api).map(([key, invoke]) => [key, { invoke }])),
  },
}));

vi.mock('@arco-design/web-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@arco-design/web-react')>()),
  Message: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
}));

import { ArchitectureWorkbench } from '@/renderer/pages/architecture';

const readyStatus: CodebaseMemoryStatus = {
  repoPath: 'D:/meter',
  config: { version: 1, enabled: true, mode: 'full' },
  available: true,
  phase: 'succeeded',
  log: '',
  updatedAt: 1000,
};

const sampleInspection: CodebaseMemoryInspection = {
  repoPath: 'D:/meter',
  indexedAt: 1000,
  summary: {
    indexedFiles: 3,
    okFiles: 2,
    partialFiles: 1,
    unreadableFiles: 0,
    skippedFiles: 3,
    driftCount: 1,
    tasksCount: 1,
    tablesCount: 1,
  },
  files: [
    {
      path: 'app/billing.c',
      dir: 'app',
      status: 'partial',
      drift: 'M',
      functionsCount: 2,
      expertIds: ['profile'],
      shared: false,
      partialRanges: [{ start: 12, end: 14 }],
      symbols: [{ name: 'tProfile_capture', line: 10 }],
    },
    {
      path: 'drv/nvm.c',
      dir: 'drv',
      status: 'ok',
      functionsCount: 1,
      expertIds: [],
      shared: false,
      symbols: [{ name: 'NVM_Write', line: 5 }],
    },
    {
      path: 'drv/proto_obj/',
      dir: 'drv',
      status: 'skipped',
      functionsCount: 0,
      expertIds: [],
      shared: false,
      skipReason: 'ignored',
      symbols: [],
    },
  ],
  skippedFolders: [{ path: 'drv/proto_obj', files: 3 }],
  tasks: [
    {
      id: 'vMainTask@app/mtask.c:10',
      name: 'vMainTask',
      file: 'app/mtask.c',
      line: 10,
      site: 'app/mtask.c:10',
      waits: ['vTaskDelay'],
      tables: ['secondList'],
    },
  ],
  tables: [
    {
      name: 'secondList',
      file: 'app/mtask.c',
      line: 20,
      taskIds: ['vMainTask@app/mtask.c:10'],
      entries: [
        {
          seq: 1,
          fn: 'tProfile_capture',
          file: 'app/billing.c',
          line: 10,
          expertIds: ['profile'],
          cond: '#ifdef CFG_LP',
        },
      ],
    },
  ],
  graph: {
    nodes: [
      { id: 'expert:profile', label: '曲线专家', kind: 'expert', filesCount: 1, functionsCount: 2, cardState: 'stale' },
      { id: 'unowned:drv/', label: 'drv/', kind: 'unowned', filesCount: 1, functionsCount: 1 },
    ],
    edges: [
      {
        id: 'edge-1',
        from: 'expert:profile',
        to: 'unowned:drv/',
        kind: 'call',
        count: 1,
        samples: ['tProfile_capture (app/billing.c:10) → NVM_Write (drv/nvm.c:5)'],
      },
    ],
  },
  unownedDirs: [{ path: 'drv/', filesCount: 1, sampleFiles: ['drv/nvm.c'] }],
  experts: [{ id: 'profile', name: '曲线专家', summary: 'Billing', paths: ['app/billing.c'] }],
  shared: ['app/mtask.c'],
  cardStates: { profile: 'stale' },
};

const symbolResult: CodebaseMemorySymbolInspection = {
  query: 'tProfile_capture',
  matches: [
    {
      name: 'tProfile_capture',
      file: 'app/billing.c',
      line: 10,
      kind: 'Function',
      expertIds: ['profile'],
      status: 'partial',
    },
  ],
  active: {
    name: 'tProfile_capture',
    file: 'app/billing.c',
    line: 10,
    endLine: 20,
    kind: 'Function',
    expertIds: ['profile'],
    status: 'partial',
    callers: [{ name: 'secondList_run', file: 'app/mtask.c', line: 24, kind: 'CALLS', expertIds: [] }],
    callees: [{ name: 'NVM_Write', file: 'drv/nvm.c', line: 5, kind: 'CALLS', expertIds: [] }],
    snippet: [{ ln: 10, text: 'void tProfile_capture(void) {}', hl: true }],
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  api.get.mockResolvedValue(readyStatus);
  api.inspect.mockResolvedValue(sampleInspection);
  api.readFileSnippet.mockResolvedValue({
    path: 'app/billing.c',
    totalLines: 20,
    lines: [
      { ln: 10, text: 'void tProfile_capture(void) {' },
      { ln: 12, text: '#ifdef METER_TOU_V2', hl: true },
    ],
  });
  api.inspectSymbol.mockResolvedValue(symbolResult);
  api.include.mockResolvedValue(readyStatus);
  api.saveExperts.mockResolvedValue({ file: 'D:/meter/.woody/experts.json', saved: null, cards: [], business: false });
  api.moduleCards.mockResolvedValue({ modules: [], experts: [] });
  api.start.mockResolvedValue(readyStatus);
  api.save.mockImplementation(async ({ repoPath, config }) => ({ ...readyStatus, repoPath, config }));
  api.listDirs.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
});

describe('ArchitectureWorkbench', () => {
  it('renders health coverage, highlights partial source snippet, and allows including skipped folders', async () => {
    render(<ArchitectureWorkbench repoPath='D:/meter' />);
    expect(await screen.findByTestId('arch-health-view')).toBeInTheDocument();
    expect(screen.getByTestId('arch-drift-badge')).toBeInTheDocument();
    expect(await screen.findByText('#ifdef METER_TOU_V2')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('arch-kpi-skipped'));
    fireEvent.click(screen.getByTestId('arch-file-row-drv/proto_obj/'));
    fireEvent.click(await screen.findByTestId('arch-include-skipped'));
    await waitFor(() => expect(api.include).toHaveBeenCalledWith({ repoPath: 'D:/meter', folder: 'drv/proto_obj' }));
  });

  it('switches to module graph & experts and saves shared files and unowned folder assignments', async () => {
    render(<ArchitectureWorkbench repoPath='D:/meter' />);
    await screen.findByTestId('arch-health-view');

    fireEvent.click(screen.getByText('conversation.codebaseMemory.workbench.tabs.deps'));
    expect(await screen.findByTestId('arch-module-graph-svg')).toBeInTheDocument();
    expect(screen.getByTestId('arch-edge-detail')).toHaveTextContent('tProfile_capture (app/billing.c:10)');

    // Add obis_table.c to shared
    const sharedInput = screen.getByTestId('arch-shared-input');
    fireEvent.change(sharedInput.querySelector('input') ?? sharedInput, {
      target: { value: 'app/dlms/obis_table.c' },
    });
    fireEvent.click(screen.getByTestId('arch-shared-add'));
    await waitFor(() =>
      expect(api.saveExperts).toHaveBeenCalledWith({
        repoPath: 'D:/meter',
        file: {
          version: 1,
          experts: sampleInspection.experts,
          shared: ['app/mtask.c', 'app/dlms/obis_table.c'],
        },
      })
    );

    // Switch to "By folder" and assign drv/ to shared
    fireEvent.click(screen.getByTestId('arch-editor-mode-folders'));
    fireEvent.click(screen.getByTestId('arch-assign-shared-drv/'));
    await waitFor(() =>
      expect(api.saveExperts).toHaveBeenLastCalledWith({
        repoPath: 'D:/meter',
        file: {
          version: 1,
          experts: sampleInspection.experts,
          shared: ['app/mtask.c', 'drv/'],
        },
      })
    );
  });

  it('says that the calls could not be read instead of claiming there are none', async () => {
    api.inspect.mockResolvedValue({
      ...sampleInspection,
      graph: { nodes: sampleInspection.graph.nodes, edges: [], callsError: 'query failed' },
    });
    render(<ArchitectureWorkbench repoPath='D:/meter' />);
    await screen.findByTestId('arch-health-view');
    fireEvent.click(screen.getByText('conversation.codebaseMemory.workbench.tabs.deps'));

    expect(await screen.findByTestId('arch-calls-error')).toBeInTheDocument();
    expect(screen.queryByText('conversation.codebaseMemory.workbench.deps.noCrossModuleEdges')).not.toBeInTheDocument();
  });

  it('labels the start-up path in the interface language', async () => {
    api.inspect.mockResolvedValue({
      ...sampleInspection,
      tasks: [{ id: 'boot', name: 'main', boot: true, file: '', line: 1, site: 'main', waits: [], tables: [] }],
    });
    render(<ArchitectureWorkbench repoPath='D:/meter' />);
    await screen.findByTestId('arch-health-view');
    fireEvent.click(screen.getByText('conversation.codebaseMemory.workbench.tabs.flow'));

    expect(await screen.findByText('conversation.codebaseMemory.workbench.flow.bootPath')).toBeInTheDocument();
  });

  it('traces callers and callees in the symbol inspector when clicking a task flow entry', async () => {
    render(<ArchitectureWorkbench repoPath='D:/meter' />);
    await screen.findByTestId('arch-health-view');

    fireEvent.click(screen.getByText('conversation.codebaseMemory.workbench.tabs.flow'));
    expect(await screen.findByTestId('arch-flow-view')).toBeInTheDocument();
    fireEvent.click(screen.getByText('tProfile_capture'));

    expect(await screen.findByTestId('arch-symbol-view')).toBeInTheDocument();
    await waitFor(() =>
      expect(api.inspectSymbol).toHaveBeenCalledWith({ repoPath: 'D:/meter', query: 'tProfile_capture' })
    );
    expect(await screen.findByText('secondList_run')).toBeInTheDocument();
    expect(screen.getAllByText('NVM_Write').length).toBeGreaterThan(0);
  });

  it('opens the visual scan-scope modal from the workbench toolbar and replaces saved exclusions cleanly', async () => {
    api.get.mockResolvedValue({
      ...readyStatus,
      config: { version: 1, enabled: true, mode: 'full', workers: 2, excludePaths: ['source/old_lib'] },
    });
    api.listDirs.mockResolvedValue([
      { path: 'source', depth: 1, autoExcluded: false },
      { path: 'source/old_lib', depth: 2, autoExcluded: false },
      { path: 'source/thirdparty', depth: 2, autoExcluded: true, autoReason: 'thirdparty' },
    ]);

    render(<ArchitectureWorkbench repoPath='D:/meter' />);
    await screen.findByTestId('arch-health-view');

    fireEvent.click(screen.getByTestId('arch-scope-config-btn'));
    expect(await screen.findByTestId('codebase-dir-row-source/old_lib')).toBeInTheDocument();

    // Re-check source/old_lib to clear it from excludePaths
    fireEvent.click(screen.getByTestId('codebase-dir-check-source/old_lib'));
    fireEvent.click(screen.getByTestId('codebase-scope-save'));

    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        repoPath: 'D:/meter',
        config: { version: 1, enabled: true, mode: 'full', workers: 2 },
      })
    );
  });
});
