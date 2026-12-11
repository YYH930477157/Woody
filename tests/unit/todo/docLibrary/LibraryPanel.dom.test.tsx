/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';
import type { TTeam } from '@/common/types/team/teamTypes';
import type { DocLibraryState, DocRecord } from '@/common/types/todo/docLibrary';
import type { WorkbenchEntry } from '@/renderer/pages/todo/workbench/useWorkbenches';

const mocks = vi.hoisted(() => ({
  state: vi.fn(),
  add: vi.fn(),
  retry: vi.fn(),
  search: vi.fn(),
  modelGet: vi.fn(),
  modelSave: vi.fn(),
  modelTest: vi.fn(),
  providers: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}(${Object.values(options).join(',')})` : key,
  }),
}));
vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: { ...actual.Message, success: mocks.success, warning: mocks.warning, error: mocks.error },
  };
});
vi.mock('@/common', () => ({
  ipcBridge: {
    docLibrary: {
      state: { invoke: mocks.state },
      add: { invoke: mocks.add },
      remove: { invoke: vi.fn() },
      reindex: { invoke: vi.fn() },
      retry: { invoke: mocks.retry },
      search: { invoke: mocks.search },
      openText: { invoke: vi.fn() },
      model: { get: { invoke: mocks.modelGet }, save: { invoke: mocks.modelSave }, test: { invoke: mocks.modelTest } },
    },
    mode: { listProviders: { invoke: mocks.providers } },
    dialog: { showOpen: { invoke: vi.fn() } },
    shell: { openFile: { invoke: vi.fn() } },
  },
}));

import LibraryPanel from '@/renderer/pages/team/Workbench/DocsTab/LibraryPanel';

const workbench: WorkbenchEntry = {
  team: { id: 'team-1', name: '北辰 A1', workspace: 'D:\\work\\beichen', assistants: [] } as unknown as TTeam,
  settings: { team_id: 'team-1', aliases: [], requirements_dir: 'D:\\需求', updated_at: 0 },
  names: ['北辰 A1'],
};

const doc = (overrides: Partial<DocRecord>): DocRecord => ({
  id: 'd1',
  source: 'D:\\需求\\规格书.docx',
  title: '规格书',
  kind: 'docx',
  size: 10,
  mtime: 1,
  added_at: 1,
  updated_at: 1,
  added_by: 'agent',
  status: 'ready',
  sections: 4,
  chunks: 8,
  chars: 3000,
  embedded: 8,
  ...overrides,
});

const library = (docs: DocRecord[], extra: Partial<DocLibraryState> = {}): DocLibraryState => ({
  root: 'D:\\work\\beichen\\.woody\\doc-library',
  docs,
  model: 'qwen3-embedding-8b',
  dims: 4096,
  busy: false,
  embed_error: null,
  ...extra,
});

const renderPanel = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <LibraryPanel workbench={workbench} />
    </SWRConfig>
  );

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the document library panel', () => {
  it('lists the documents with their progress and why one could not be read', async () => {
    mocks.modelGet.mockResolvedValue({ provider_id: 'p1', model: 'qwen3-embedding-8b' });
    mocks.state.mockResolvedValue(
      library([
        doc({ id: 'd1', status: 'embedding', embedded: 3 }),
        doc({ id: 'd2', title: '加密', status: 'failed', error: 'encrypted', chunks: 0 }),
      ])
    );
    renderPanel();
    const statuses = await screen.findAllByTestId('doc-library-doc-status');
    expect(statuses.map((tag) => tag.textContent)).toEqual([
      'team.workbench.library.status.embedding(3,8)',
      'team.workbench.library.errors.encrypted',
    ]);
    expect(screen.getByTestId('doc-library-model').textContent).toBe(
      'team.workbench.library.model.currentDims(qwen3-embedding-8b,4096)'
    );
  });

  it('adds the requirement folder and says what was added', async () => {
    mocks.modelGet.mockResolvedValue(null);
    mocks.state.mockResolvedValue(library([]));
    mocks.add.mockResolvedValue({ added: [doc({})], unchanged: [], failed: [], skipped: 2 });
    renderPanel();
    expect(await screen.findByTestId('doc-library-no-model')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('doc-library-add-requirements'));
    await waitFor(() => expect(mocks.success).toHaveBeenCalled());
    expect(mocks.add).toHaveBeenCalledWith({ team_id: 'team-1', paths: ['D:\\需求'] });
    expect(mocks.success.mock.calls[0][0]).toBe(
      'team.workbench.library.addResult.added(1)team.workbench.listSeparatorteam.workbench.library.addResult.skipped(2)'
    );
  });

  it('warns when nothing could be added', async () => {
    mocks.modelGet.mockResolvedValue(null);
    mocks.state.mockResolvedValue(library([]));
    mocks.add.mockResolvedValue({
      added: [],
      unchanged: [],
      failed: [{ source: 'x.pdf', error: 'noText' }],
      skipped: 0,
    });
    renderPanel();
    fireEvent.click(await screen.findByTestId('doc-library-add-requirements'));
    await waitFor(() => expect(mocks.warning).toHaveBeenCalled());
  });

  it('shows the passages a trial search finds and why vectors were not used', async () => {
    mocks.modelGet.mockResolvedValue(null);
    mocks.state.mockResolvedValue(library([doc({})]));
    mocks.search.mockResolvedValue({
      hits: [
        {
          doc_id: 'd1',
          title: '规格书',
          source: 'D:\\需求\\规格书.docx',
          chunk: 2,
          section: ['5 数据冻结', '5.2 月冻结'],
          page: 7,
          text: '月冻结在每月1日零点保存电量。',
          score: 0.03,
        },
      ],
      mode: 'keyword',
      reason: 'noModel',
    });
    renderPanel();
    const field = await screen.findByTestId('doc-library-search');
    const box = field.tagName === 'INPUT' ? field : field.querySelector('input')!;
    fireEvent.change(box, { target: { value: '每月几号冻结' } });
    fireEvent.keyDown(box, { key: 'Enter', keyCode: 13 });
    const hit = await screen.findByTestId('doc-library-hit');
    expect(mocks.search).toHaveBeenCalledWith({ team_id: 'team-1', query: '每月几号冻结' });
    expect(within(hit).getByText('5 数据冻结 > 5.2 月冻结')).toBeInTheDocument();
    expect(screen.getByText('team.workbench.library.reason.noModel')).toBeInTheDocument();
  });

  it('says a team without a project folder has no library', async () => {
    mocks.modelGet.mockResolvedValue(null);
    mocks.state.mockResolvedValue(null);
    renderPanel();
    expect(await screen.findByTestId('doc-library-no-workspace')).toBeInTheDocument();
  });

  it('shows why vectors stopped and retries only this library', async () => {
    const model = { provider_id: 'p1', model: 'qwen3-embedding-8b' };
    mocks.modelGet.mockResolvedValue(model);
    mocks.state.mockResolvedValue(
      library([doc({ status: 'embedding', embedded: 0 })], { embed_error: 'ECONNREFUSED' })
    );
    mocks.retry.mockResolvedValue(undefined);
    renderPanel();
    const notice = await screen.findByTestId('doc-library-embed-error');
    fireEvent.click(within(notice).getByRole('button'));
    await waitFor(() => expect(mocks.retry).toHaveBeenCalledWith({ team_id: 'team-1' }));
    expect(mocks.modelSave).not.toHaveBeenCalled();
  });

  it('shows a load error instead of an empty state when state fails', async () => {
    mocks.modelGet.mockResolvedValue(null);
    mocks.state.mockRejectedValue(new Error('disk error'));
    renderPanel();
    expect(await screen.findByTestId('doc-library-load-failed')).toBeInTheDocument();
  });

  it('clears search results when switching to another team', async () => {
    mocks.modelGet.mockResolvedValue(null);
    mocks.state.mockResolvedValue(library([doc({})]));
    mocks.search.mockResolvedValue({
      hits: [
        {
          doc_id: 'd1',
          title: '规格书',
          source: 'D:\\需求\\规格书.docx',
          chunk: 0,
          section: ['5 冻结'],
          text: '零点冻结',
          score: 0.03,
        },
      ],
      mode: 'keyword',
    });
    const { rerender } = renderPanel();
    const field = await screen.findByTestId('doc-library-search');
    const box = field.tagName === 'INPUT' ? field : field.querySelector('input')!;
    fireEvent.change(box, { target: { value: '冻结' } });
    fireEvent.keyDown(box, { key: 'Enter', keyCode: 13 });
    expect(await screen.findByTestId('doc-library-hit')).toBeInTheDocument();

    const otherWorkbench: WorkbenchEntry = {
      ...workbench,
      team: { ...workbench.team, id: 'team-2' },
    };
    rerender(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <LibraryPanel workbench={otherWorkbench} />
      </SWRConfig>
    );
    await waitFor(() => expect(screen.queryByTestId('doc-library-hit')).not.toBeInTheDocument());
  });
});

describe('choosing the embedding model', () => {
  const openModal = async () => {
    mocks.modelGet.mockResolvedValue(null);
    mocks.state.mockResolvedValue(library([]));
    mocks.providers.mockResolvedValue([
      {
        id: 'p1',
        platform: 'custom',
        name: '内网模型',
        base_url: 'http://10.0.0.5/v1',
        api_key: 'k',
        models: ['qwen3-32b', 'Qwen3-Embedding-4B'],
      },
    ]);
    renderPanel();
    fireEvent.click(await screen.findByTestId('doc-library-model-change'));
    fireEvent.click(await screen.findByTestId('doc-library-model-provider'));
    const option = await waitFor(() => {
      const found = [...document.querySelectorAll('.arco-select-option')].find(
        (node) => node.textContent === '内网模型'
      );
      if (!found) throw new Error('providers not listed yet');
      return found;
    });
    fireEvent.click(option);
  };

  it('picks the provider embedding model, tests it and saves it', async () => {
    mocks.modelTest.mockResolvedValue({ ok: true, dims: 2560 });
    mocks.modelSave.mockResolvedValue({ provider_id: 'p1', model: 'Qwen3-Embedding-4B' });
    await openModal();
    fireEvent.click(screen.getByTestId('doc-library-model-test'));
    expect(await screen.findByTestId('doc-library-model-result')).toHaveTextContent(
      'team.workbench.library.model.testOk(2560)'
    );
    expect(mocks.modelTest).toHaveBeenCalledWith({ provider_id: 'p1', model: 'Qwen3-Embedding-4B' });
    fireEvent.click(screen.getByTestId('doc-library-model-save'));
    await waitFor(() =>
      expect(mocks.modelSave).toHaveBeenCalledWith({ provider_id: 'p1', model: 'Qwen3-Embedding-4B' })
    );
  });

  it('does not save a model whose test failed', async () => {
    mocks.modelTest.mockResolvedValue({ ok: false, error: 'auth: refused' });
    await openModal();
    fireEvent.click(screen.getByTestId('doc-library-model-test'));
    expect(await screen.findByTestId('doc-library-model-result')).toHaveTextContent('auth: refused');
    expect(screen.getByTestId('doc-library-model-save')).toBeDisabled();
  });

  it('localizes known error codes returned by testEmbeddingModel', async () => {
    mocks.modelTest.mockResolvedValue({ ok: false, error: 'provider' });
    await openModal();
    fireEvent.click(screen.getByTestId('doc-library-model-test'));
    expect(await screen.findByTestId('doc-library-model-result')).toHaveTextContent(
      'team.workbench.library.model.testErrors.provider'
    );
  });
});
