/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import type { DocSampleFacts, DocStandards } from '@/common/types/todo/docStandards';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  setTemplate: vi.fn(),
  describeSample: vi.fn(),
  showOpen: vi.fn(),
  openFile: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return { ...actual, Message: { ...actual.Message, success: mocks.success, error: mocks.error, info: mocks.info } };
});
vi.mock('@/common', () => ({
  ipcBridge: {
    docStandards: {
      get: { invoke: mocks.get },
      save: { invoke: mocks.save },
      setTemplate: { invoke: mocks.setTemplate },
      describeSample: { invoke: mocks.describeSample },
    },
    dialog: { showOpen: { invoke: mocks.showOpen } },
    shell: { openFile: { invoke: mocks.openFile } },
  },
}));
vi.mock('@renderer/pages/settings/components/SettingsPageWrapper', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/renderer/components/base/AionScrollArea', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import DocStandardsSettings from '@/renderer/pages/team/Workbench/DocStandards';
import { BUILTIN_TAB_IDS } from '@/renderer/pages/settings/components/SettingsSider';

const standard = (kind: 'manual' | 'spec' | 'check') => ({ kind, rules: '', template: null, updated_at: 0 });
const EMPTY: DocStandards = {
  standards: { manual: standard('manual'), spec: standard('spec'), check: standard('check') },
  code_guide: '',
  updated_at: 0,
};

const FACTS: DocSampleFacts = {
  file: 'sample.docx',
  page: null,
  body: null,
  headings: [],
  captions: { table: null, figure: null },
  tables: {
    count: 0,
    header_fill: null,
    other_fills: [],
    unshaded: 0,
    header_bold: false,
    header_align: null,
    border_pt: null,
    border_color: null,
    full_width: false,
    cell: null,
    repeat_header: false,
  },
  header: null,
  footer: null,
  front: { cover: [], revision_columns: null, toc: false, toc_title: null },
  outline: [],
  outline_truncated: false,
};

const renderPage = () =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <DocStandardsSettings />
    </SWRConfig>
  );

const textareaOf = (testId: string): HTMLTextAreaElement => {
  const el = screen.getByTestId(testId);
  return (el.querySelector('textarea') ?? el) as HTMLTextAreaElement;
};

beforeEach(() => {
  mocks.get.mockResolvedValue(EMPTY);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Settings -> Document standards', () => {
  it('sits in the settings list right after Plane', () => {
    expect(BUILTIN_TAB_IDS.indexOf('doc-standards')).toBe(BUILTIN_TAB_IDS.indexOf('plane') + 1);
  });

  it('saves the rules the user typed for the user manual', async () => {
    mocks.save.mockImplementation(async ({ rules }) => ({
      ...EMPTY,
      standards: { ...EMPTY.standards, manual: { ...standard('manual'), rules: rules.manual } },
    }));
    renderPage();
    await screen.findByTestId('doc-standard-manual-rules');
    fireEvent.change(textareaOf('doc-standard-manual-rules'), { target: { value: '- Captions above tables' } });
    fireEvent.click(screen.getByTestId('doc-standard-manual-save'));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ rules: { manual: '- Captions above tables' } }));
    expect(mocks.success).toHaveBeenCalledWith('settings.docStandards.saved');
  });

  it('drafts the rules from a sample and offers it as the template', async () => {
    mocks.showOpen.mockResolvedValue(['D:\\docs\\sample.docx']);
    mocks.describeSample.mockResolvedValue(FACTS);
    mocks.setTemplate.mockResolvedValue(EMPTY);
    renderPage();
    fireEvent.click(await screen.findByTestId('doc-standard-manual-from-sample'));
    await waitFor(() =>
      expect(textareaOf('doc-standard-manual-rules').value).toContain('settings.docStandards.draft.title')
    );
    expect(mocks.describeSample).toHaveBeenCalledWith({ path: 'D:\\docs\\sample.docx' });
    fireEvent.click(screen.getByTestId('doc-standard-manual-sample-template'));
    await waitFor(() =>
      expect(mocks.setTemplate).toHaveBeenCalledWith({ kind: 'manual', path: 'D:\\docs\\sample.docx' })
    );
  });

  it('shows why a template was refused', async () => {
    mocks.showOpen.mockResolvedValue(['D:\\docs\\form.docx']);
    mocks.setTemplate.mockRejectedValue(new Error('docStandards.templateType'));
    renderPage();
    fireEvent.click(await screen.findByTestId('doc-standard-manual-choose-template'));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('settings.docStandards.errors.templateType'));
  });

  it('offers no sample draft for the Excel consistency check', async () => {
    renderPage();
    fireEvent.click(await screen.findByTestId('doc-standards-tab-check'));
    await screen.findByTestId('doc-standard-check');
    expect(screen.queryByTestId('doc-standard-check-from-sample')).toBeNull();
  });

  it('saves where the code keeps its defaults', async () => {
    mocks.save.mockResolvedValue({ ...EMPTY, code_guide: '- Event codes: the event enum' });
    renderPage();
    await screen.findByTestId('doc-standards-code-guide');
    fireEvent.change(textareaOf('doc-standards-code-guide-text'), {
      target: { value: '- Event codes: the event enum' },
    });
    fireEvent.click(screen.getByTestId('doc-standards-code-guide-save'));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ code_guide: '- Event codes: the event enum' }));
  });
});
