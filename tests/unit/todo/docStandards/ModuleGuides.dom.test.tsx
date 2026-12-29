/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SWRConfig } from 'swr';
import type { ModuleGuideView } from '@/common/types/todo/docStandards';

const mocks = vi.hoisted(() => ({
  guides: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return { ...actual, Message: { ...actual.Message, success: mocks.success, error: mocks.error } };
});
vi.mock('@/common', () => ({
  ipcBridge: {
    docStandards: {
      guides: { invoke: mocks.guides },
      saveGuide: { invoke: mocks.save },
      removeGuide: { invoke: mocks.remove },
    },
  },
}));

import ModuleGuides from '@/renderer/pages/team/Workbench/DocStandards/ModuleGuides';

const K = 'settings.docStandards.guides';
const guide = (id: string, over: Partial<ModuleGuideView> = {}): ModuleGuideView => ({
  id,
  name: id,
  words: [id],
  text: 'One\nTwo',
  origin: 'builtin',
  ...over,
});
const GUIDES = [guide('display'), guide('event', { origin: 'changed', text: '' }), guide('own-1', { origin: 'own' })];

const show = () =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <ModuleGuides />
    </SWRConfig>
  );
const typeInto = (testId: string, value: string) => {
  const field = screen.getByTestId(testId);
  fireEvent.change(field.matches('input, textarea') ? field : field.querySelector('input, textarea')!, {
    target: { value },
  });
};
const pressOk = () => fireEvent.click(screen.getByText(`${K}.editor.save`));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.guides.mockResolvedValue(GUIDES);
});
afterEach(cleanup);

describe('the checklists in the document standards', () => {
  it('shows which are changed, added or not used', async () => {
    show();
    const row = within(await screen.findByTestId('doc-guide-event'));
    expect(row.getByText(`${K}.origin.changed`)).toBeTruthy();
    expect(row.getByText(`${K}.empty`)).toBeTruthy();
    expect(within(screen.getByTestId('doc-guide-display')).queryByText(`${K}.reset`)).toBeNull();
    expect(within(screen.getByTestId('doc-guide-own-1')).getByText(`${K}.remove`)).toBeTruthy();
  });

  it('saves a changed list under its id and closes the editor', async () => {
    mocks.save.mockResolvedValue([guide('display', { origin: 'changed', text: 'Three' })]);
    show();
    fireEvent.click(await screen.findByTestId('doc-guide-edit-display'));
    typeInto('doc-guide-text', 'Three');
    pressOk();
    await waitFor(() => expect(mocks.success).toHaveBeenCalled());
    expect(mocks.save).toHaveBeenCalledWith({ id: 'display', name: 'display', words: ['display'], text: 'Three' });
    expect(within(screen.getByTestId('doc-guide-display')).getByText(`${K}.origin.changed`)).toBeTruthy();
  });

  it('saves a new one only once it has a name and a word', async () => {
    mocks.save.mockResolvedValue(GUIDES);
    show();
    await screen.findByTestId('doc-guide-display');
    fireEvent.click(screen.getByTestId('doc-guide-add'));
    typeInto('doc-guide-name', 'Valve');
    pressOk();
    expect(mocks.save).not.toHaveBeenCalled();
    const words = screen.getByTestId('doc-guide-editor').querySelector('.arco-input-tag input')!;
    fireEvent.change(words, { target: { value: 'valve' } });
    fireEvent.keyDown(words, { key: 'Enter', keyCode: 13 });
    await waitFor(() => expect(words.closest('.arco-input-tag')!.querySelector('.arco-tag')).toBeTruthy());
    pressOk();
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0]).toMatchObject({
      id: expect.stringMatching(/^own-/),
      name: 'Valve',
      words: ['valve'],
    });
  });

  it('keeps the editor and what was typed when saving fails', async () => {
    mocks.save.mockRejectedValue(new Error('docStandards.guideTooLong'));
    show();
    fireEvent.click(await screen.findByTestId('doc-guide-edit-display'));
    typeInto('doc-guide-text', 'Three');
    pressOk();
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(mocks.error.mock.calls[0][0]).toContain('guideTooLong');
    expect(screen.getByTestId('doc-guide-editor')).toBeTruthy();
  });

  it('asks before it restores a built-in one', async () => {
    mocks.remove.mockResolvedValue([guide('event')]);
    show();
    fireEvent.click(within(await screen.findByTestId('doc-guide-event')).getByText(`${K}.reset`));
    expect(mocks.remove).not.toHaveBeenCalled();
    const popup = (await screen.findByText(`${K}.resetConfirm`)).closest('.arco-popconfirm')!;
    fireEvent.click(popup.querySelector('.arco-btn-primary')!);
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith({ id: 'event' }));
  });

  it('says so when the lists cannot be read', async () => {
    mocks.guides.mockRejectedValue(new Error('x'));
    show();
    expect(await screen.findByText(`${K}.failed`)).toBeTruthy();
  });
});
