import React from 'react';
import { Message } from '@arco-design/web-react';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemoryEntry } from '@/common/types/memory';
import MemoryPanel from '@/renderer/pages/conversation/Memory';
import { withRecalledMemory } from '@/renderer/pages/conversation/platforms/aionrs/memoryRecall';

const api = vi.hoisted(() => ({
  history: vi.fn(),
  review: vi.fn(),
  changed: vi.fn(),
  list: vi.fn(),
  search: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  openFolder: vi.fn(),
  importLegacy: vi.fn(),
  importAllLegacy: vi.fn(),
  refresh: vi.fn(),
  distill: vi.fn(),
  recall: vi.fn(),
  acknowledge: vi.fn(),
  workspaceOf: vi.fn(),
  getSettings: vi.fn(),
  setSettings: vi.fn(),
}));
vi.mock('@/common', () => ({
  ipcBridge: {
    memory: Object.fromEntries(
      Object.entries(api).map(([key, invoke]) => [key, key === 'changed' ? { on: invoke } : { invoke }])
    ),
  },
}));
vi.mock('@arco-design/web-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@arco-design/web-react')>()),
  Message: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const key = (name: string) => `conversation.memory.${name}`;
const entry: MemoryEntry = {
  file: 'alarm.md',
  name: '报警阈值',
  description: '过流阈值存在 EEPROM',
  type: 'project',
  body: 'SensorLimit 在 config.c。',
  updatedAt: 1,
};

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(window, 'electronAPI', { value: {}, configurable: true });
  api.list.mockResolvedValue({ workspace: 'E:\\fw', directory: 'C:\\mem\\E--fw\\memory', entries: [entry] });
  api.getSettings.mockResolvedValue({ autoDistill: true, autoRecall: true });
  api.workspaceOf.mockResolvedValue('E:\\fw');
});
afterEach(() => {
  cleanup();
  delete (window as { electronAPI?: unknown }).electronAPI;
});

describe('memory panel', () => {
  it.each(['approve', 'reject'])('compares proposed text with the current version before %s', async (action) => {
    const active = {
      ...entry,
      version: 'hash',
      revision: { id: 'n', number: 2, action: 'edit' },
      proposals: [
        {
          id: 'p',
          name: 'change',
          kind: 'pending',
          body: '30A',
          source: 'c',
          createdAt: 1,
          explanation: 'customer request',
        },
      ],
    };
    api.list.mockResolvedValue({ workspace: 'x', directory: 'data', entries: [active] });
    api.history.mockResolvedValue({
      versions: [active, { ...entry, body: '5A', revision: { number: 1, action: 'create' } }],
      modules: [{ id: 'uart', experts: ['comm'] }],
      recipients: [{ conversationId: 'a', number: 1, label: 'Agent A', running: true }],
    });
    render(
      <MemoryRouter>
        <MemoryPanel workspace='x' />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: key('manageHistory') }));
    expect(await screen.findByText('30A')).toBeInTheDocument();
    expect(screen.getByText(entry.body)).toBeInTheDocument();
    expect(screen.getByText('5A')).toBeInTheDocument();
    expect(screen.getByText(/Agent A/)).toBeInTheDocument();
    expect(screen.getByText('uart · comm')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: key('restore') })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(key('explanation')), { target: { value: 'confirmed' } });
    fireEvent.click(screen.getByRole('button', { name: key(action) }));
    await waitFor(() =>
      expect(api.review).toHaveBeenCalledWith(
        expect.objectContaining({
          workspace: 'x',
          file: entry.file,
          version: 'hash',
          action,
          proposalId: 'p',
          explanation: 'confirmed',
        })
      )
    );
    await waitFor(() => expect(screen.queryByText('30A')).toBeNull());
  });
  it('keeps the original edit hash when a live notification refreshes the list', async () => {
    api.list.mockResolvedValue({ workspace: 'x', entries: [{ ...entry, version: 'old' }] });
    render(<MemoryPanel workspace='x' />);
    fireEvent.click(await screen.findByRole('button', { name: entry.name }));
    api.list.mockResolvedValue({ workspace: 'x', entries: [{ ...entry, version: 'new' }] });
    await act(async () => api.changed.mock.calls[0][0]({ workspace: 'x', recipients: [] }));
    api.save.mockRejectedValue(new Error('memory.conflict'));
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    expect(await screen.findByText(key('conflict'))).toBeInTheDocument();
    expect(api.save.mock.calls[0][0].input.version).toBe('old');
  });
  it('requires an explicit import and hides other agent notes', async () => {
    api.workspaceOf.mockResolvedValue(null);
    api.list.mockResolvedValue({
      workspace: 'x',
      directory: 'data',
      entries: [{ ...entry, agentConversation: 'other' }],
      legacy: [{ file: 'old.md', name: 'custom', version: 'v1' }],
    });
    render(<MemoryPanel workspace='x' conversationId='mine' />);
    const button = await screen.findByRole('button', { name: key('importNote') });
    expect(api.importLegacy).not.toHaveBeenCalled();
    expect(screen.queryByText(entry.name)).toBeNull();
    fireEvent.click(button);
    await waitFor(() =>
      expect(api.importLegacy).toHaveBeenCalledWith({ workspace: 'x', file: 'old.md', version: 'v1' })
    );
  });
  it('shows Import all for legacy notes and invokes importAllLegacy after confirming', async () => {
    api.workspaceOf.mockResolvedValue(null);
    api.importAllLegacy.mockResolvedValue({ imported: 2, skipped: 0 });
    api.list.mockResolvedValue({
      workspace: 'x',
      directory: 'data',
      entries: [],
      legacy: [
        { file: 'old1.md', name: 'first', version: 'v1' },
        { file: 'old2.md', name: 'second', version: 'v2' },
      ],
    });
    render(<MemoryPanel workspace='x' conversationId='mine' />);
    const importAllButton = await screen.findByRole('button', { name: key('importAll') });
    expect(api.importAllLegacy).not.toHaveBeenCalled();
    fireEvent.click(importAllButton);
    const confirmButton = await screen.findByRole('button', { name: 'common.confirm' });
    fireEvent.click(confirmButton);
    await waitFor(() => expect(api.importAllLegacy).toHaveBeenCalledWith({ workspace: 'x' }));
    await waitFor(() => expect(Message.success).toHaveBeenCalledWith(key('importAllDone')));
  });
  it('shows an offline index and offers resync without blocking edits', async () => {
    api.getSettings.mockResolvedValue({ autoRecall: true, autoDistill: true, semantic: true });
    api.list.mockResolvedValue({
      workspace: 'x',
      directory: 'data',
      entries: [{ ...entry, stale: true, links: 'uart.c' }],
      semantic: 'offline',
    });
    render(<MemoryPanel workspace='x' />);
    expect(await screen.findByText(key('review'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: key('sync') }));
    await waitFor(() => expect(api.refresh).toHaveBeenCalledWith({ workspace: 'x' }));
  });
  it('lists the memories of the conversation workspace and edits one', async () => {
    api.save.mockResolvedValue(entry);
    render(<MemoryPanel workspace='E:/fw' conversationId='c1' />);
    fireEvent.click(await screen.findByRole('button', { name: '报警阈值' }));
    // aionrs keys the folder by the conversation's own workspace string.
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ workspace: 'E:\\fw', conversationId: 'c1' }));
    fireEvent.change(screen.getByLabelText(key('fields.body')), { target: { value: '新的内容' } });
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await waitFor(() =>
      expect(api.save).toHaveBeenCalledWith({
        workspace: 'E:\\fw',
        input: expect.objectContaining({ file: 'alarm.md', body: '新的内容', name: '报警阈值' }),
      })
    );
  });

  it('distills the open aionrs conversation on request and switches settings', async () => {
    api.distill.mockResolvedValue({ added: 2, updated: 1 });
    api.setSettings.mockImplementation(async (next) => next);
    render(<MemoryPanel workspace='E:/fw' conversationId='c1' />);
    const distill = await screen.findByRole('button', { name: key('distill') });
    await waitFor(() => expect(distill).not.toBeDisabled());
    fireEvent.click(distill);
    await waitFor(() => expect(api.distill).toHaveBeenCalledWith({ conversationId: 'c1' }));
    expect(await screen.findByText(key('distillDone'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: key('autoRecall') }));
    await waitFor(() => expect(api.setSettings).toHaveBeenCalledWith({ autoDistill: true, autoRecall: false }));
  });

  it('offers no distill for a conversation of another agent, and searches', async () => {
    api.workspaceOf.mockResolvedValue(null);
    api.search.mockResolvedValue([]);
    render(<MemoryPanel workspace='E:/fw' conversationId='acp-1' />);
    await waitFor(() => expect(api.list).toHaveBeenCalledWith({ workspace: 'E:/fw', conversationId: 'acp-1' }));
    expect(screen.getByRole('button', { name: key('distill') })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(key('search')), { target: { value: '没有的' } });
    expect(await screen.findByText(key('noResults'))).toBeInTheDocument();
    expect(api.search).toHaveBeenCalledWith({ workspace: 'E:/fw', query: '没有的', conversationId: 'acp-1' });
  });
});

describe('memories added before sending', () => {
  it('only acknowledges the prepared version after delivery', async () => {
    api.recall.mockResolvedValue({ receipt: 'v1', block: 'notes', names: [] });
    api.acknowledge.mockResolvedValue(undefined);
    let accept: (() => void) | undefined;
    await withRecalledMemory('c', 'question', (confirm) => {
      accept = confirm;
    });
    expect(api.acknowledge).not.toHaveBeenCalled();
    accept?.();
    expect(api.acknowledge).toHaveBeenCalledWith({ conversationId: 'c', receipt: 'v1' });
  });
  it('appends the recalled block, and sends the message as typed when recall fails or is slow', async () => {
    api.recall.mockResolvedValueOnce({ block: '[[WOODY_MEMORY]]\nx\n[[/WOODY_MEMORY]]', names: ['x'] });
    expect(await withRecalledMemory('c1', '改阈值')).toBe('改阈值\n\n[[WOODY_MEMORY]]\nx\n[[/WOODY_MEMORY]]');
    api.recall.mockRejectedValueOnce(new Error('backend down'));
    expect(await withRecalledMemory('c1', '改阈值')).toBe('改阈值');
    vi.useFakeTimers();
    try {
      api.recall.mockReturnValueOnce(new Promise(() => undefined));
      const pending = withRecalledMemory('c1', '改阈值');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(8000);
      });
      expect(await pending).toBe('改阈值');
    } finally {
      vi.useRealTimers();
    }
  });
});
