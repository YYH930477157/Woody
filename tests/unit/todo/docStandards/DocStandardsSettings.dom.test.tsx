/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  confirm: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: { ...actual.Message, success: mocks.success, error: mocks.error, info: mocks.info },
    Modal: Object.assign(actual.Modal, { confirm: mocks.confirm }),
  };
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
    place: 'left',
    row_height_cm: 0,
    vertical: 'top',
    margin_side_cm: 0.19,
    margin_top_cm: 0,
    rows_split: true,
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

const TEMPLATE = { name: 'Manual.docx', path: 'C:\\data\\manual.docx', size: 1, saved_at: 1 };
const BODY = {
  latin: 'Verdana',
  east_asian: '宋体',
  size_pt: 11,
  bold: false,
  align: 'left' as const,
  first_line_chars: 2,
  style: 'Normal',
};
const tick = (part: string): void => {
  const box = screen.getByTestId(`doc-format-tick-${part}`);
  fireEvent.click(box.querySelector('input') ?? box);
};
const isDisabled = (testId: string): boolean => (screen.getByTestId(testId) as HTMLButtonElement).disabled;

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

  it('saves the values of a part the user ticks, starting from those of the template', async () => {
    mocks.get.mockResolvedValue({
      ...EMPTY,
      standards: { ...EMPTY.standards, manual: { ...standard('manual'), template: TEMPLATE } },
    });
    mocks.describeSample.mockResolvedValue({ ...FACTS, body: BODY });
    mocks.save.mockImplementation(async ({ format }) => ({
      ...EMPTY,
      standards: { ...EMPTY.standards, manual: { ...standard('manual'), template: TEMPLATE, format: format.manual } },
    }));
    renderPage();
    await waitFor(() =>
      expect(screen.getByTestId('doc-format-body').textContent).toContain('settings.docStandards.format.followsWith')
    );
    expect(isDisabled('doc-standard-manual-save')).toBe(true);
    tick('body');
    fireEvent.click(screen.getByTestId('doc-standard-manual-save'));
    const body = { latin: 'Verdana', east_asian: '宋体', size_pt: 11, align: 'left', first_line_chars: 2 };
    await waitFor(() => expect(mocks.save).toHaveBeenCalledWith({ format: { manual: { body } } }));
    await waitFor(() => expect(isDisabled('doc-standard-manual-save')).toBe(true));
  });

  it('offers the properties of a table, with switches that can be turned off', async () => {
    mocks.save.mockResolvedValue(EMPTY);
    renderPage();
    await screen.findByTestId('doc-format-table');
    tick('table');
    for (const field of ['width', 'place', 'border_pt', 'border_color', 'row_height_cm', 'vertical', 'margin_side_cm'])
      expect(screen.getByTestId(`doc-format-table-${field}`)).toBeTruthy();
    fireEvent.click(screen.getByTestId('doc-format-table-repeat_header').querySelector('input')!);
    fireEvent.click(screen.getByTestId('doc-standard-manual-save'));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0].format.manual.table).toMatchObject({ width: 'full', repeat_header: false });
  });

  it('starts a part with usual values when there is no template, and forgets it when it is unticked', async () => {
    renderPage();
    const part = await screen.findByTestId('doc-format-table_header');
    expect(part.textContent).toContain('settings.docStandards.format.byExpert');
    tick('table_header');
    expect(screen.getByTestId('doc-format-table_header-fill').textContent).toContain('fills.cD9D9D9');
    expect(isDisabled('doc-standard-manual-save')).toBe(false);
    tick('table_header');
    expect(screen.queryByTestId('doc-format-table_header-fill')).toBeNull();
    expect(isDisabled('doc-standard-manual-save')).toBe(true);
  });

  it('ticks what a sample has, and asks before it replaces what was chosen', async () => {
    mocks.showOpen.mockResolvedValue(['D:\\docs\\sample.docx']);
    mocks.describeSample.mockResolvedValue({ ...FACTS, body: BODY });
    renderPage();
    await screen.findByTestId('doc-format-body');
    tick('heading1');
    fireEvent.click(screen.getByTestId('doc-standard-manual-from-sample'));
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled());
    expect(screen.queryByTestId('doc-format-body-latin')).toBeNull();
    act(() => mocks.confirm.mock.calls[0][0].onOk());
    await waitFor(() => expect(screen.getByTestId('doc-format-body-latin').textContent).toContain('Verdana'));
    expect(screen.queryByTestId('doc-format-heading1-latin')).toBeNull();
  });

  it('still offers the choices when the template cannot be read', async () => {
    mocks.get.mockResolvedValue({
      ...EMPTY,
      standards: { ...EMPTY.standards, manual: { ...standard('manual'), template: TEMPLATE } },
    });
    mocks.describeSample.mockRejectedValue(new Error('docStandards.sampleUnreadable'));
    renderPage();
    const part = await screen.findByTestId('doc-format-body');
    expect(part.textContent).toContain('settings.docStandards.format.follows');
    tick('body');
    expect(screen.getByTestId('doc-format-body-latin').textContent).toContain('Arial');
  });

  it('offers no format for the Excel consistency check', async () => {
    renderPage();
    fireEvent.click(await screen.findByTestId('doc-standards-tab-check'));
    const panel = await screen.findByTestId('doc-standard-check');
    expect(panel.querySelector('[data-testid^="doc-format-"]')).toBeNull();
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
