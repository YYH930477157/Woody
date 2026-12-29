/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import type { TemplateChapter } from '@/common/types/todo/docStandards';

const mocks = vi.hoisted(() => ({ chapters: vi.fn(), save: vi.fn(), error: vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key),
  }),
}));
vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return { ...actual, Message: { ...actual.Message, success: vi.fn(), error: mocks.error } };
});
vi.mock('@/common', () => ({
  ipcBridge: { docStandards: { chapters: { invoke: mocks.chapters }, saveChapters: { invoke: mocks.save } } },
}));

import ChapterSources from '@/renderer/pages/team/Workbench/DocStandards/ChapterSources';

const chapter = (id: string, title: string, over: Partial<TemplateChapter> = {}): TemplateChapter => ({
  id,
  level: 1,
  number: id.slice(1),
  title,
  nth: 0,
  source: 'fixed',
  inherited: false,
  ...over,
});
const CHAPTERS = [
  chapter('C1', 'Safety'),
  chapter('C2', 'Events', { source: 'generated' }),
  chapter('C3', 'Event list', { level: 2, source: 'generated', inherited: true }),
];

const onChange = vi.fn();
const show = () =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <ChapterSources template='a.docx:1' onChange={onChange} />
    </SWRConfig>
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.chapters.mockResolvedValue(CHAPTERS);
});
afterEach(cleanup);

describe('the chapter sources in the document standards', () => {
  it('shows the checklists a chapter is written by, and where there is none', async () => {
    mocks.chapters.mockResolvedValue([
      chapter('C1', 'Safety'),
      chapter('C2', 'Events', { source: 'generated', guides: ['Events', 'Alarms'] }),
      chapter('C3', 'Other', { source: 'generated', guides: [] }),
    ]);
    show();
    expect((await screen.findByTestId('doc-standard-chapter-guides-C2')).textContent).toContain('Events');
    expect(screen.getByTestId('doc-standard-chapter-guides-C3').textContent).toContain('guides.noChapter');
    expect(screen.queryByTestId('doc-standard-chapter-guides-C1')).toBeNull();
  });

  it('saves only chapters that decide for themselves and are not kept', async () => {
    mocks.save.mockResolvedValue({ standards: {} });
    show();
    const select = await screen.findByTestId('doc-standard-chapter-C1');
    expect(screen.queryByTestId('doc-standard-chapter-C3')).toBeNull();
    fireEvent.click(select);
    fireEvent.click(await screen.findByText('settings.docStandards.chapters.source.by_hand'));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ standards: {} }));
    expect(mocks.save).toHaveBeenCalledWith({
      labels: [
        { title: 'Safety', level: 1, nth: 0, source: 'by_hand' },
        { title: 'Events', level: 1, nth: 0, source: 'generated' },
      ],
    });
  });

  it('says so when the template cannot be read', async () => {
    mocks.chapters.mockRejectedValue(new Error('manual.unreadable'));
    show();
    expect(await screen.findByText('settings.docStandards.chapters.failed')).toBeTruthy();
  });
});
