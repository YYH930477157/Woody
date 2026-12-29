/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SWRConfig } from 'swr';
import type { DocSampleFacts, DocStandard, DocStandards } from '@/common/types/todo/docStandards';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  setTemplate: vi.fn(),
  describeSample: vi.fn(),
  chapters: vi.fn(),
  setBuiltin: vi.fn(),
  exportBuiltin: vi.fn(),
  showOpen: vi.fn(),
  openFile: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'zh-CN' } }),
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
      chapters: { invoke: mocks.chapters },
      setBuiltin: { invoke: mocks.setBuiltin },
      exportBuiltin: { invoke: mocks.exportBuiltin },
      guides: { invoke: async () => [] as never[] },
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

const MANUAL: DocStandard = { kind: 'manual', rules: '', template: null, updated_at: 0 };
const EMPTY: DocStandards = {
  standards: { manual: MANUAL },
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
  mocks.chapters.mockResolvedValue([]);
  mocks.openFile.mockResolvedValue(undefined);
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
      standards: { manual: { ...MANUAL, rules: rules.manual } },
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
      standards: { manual: { ...MANUAL, template: TEMPLATE } },
    });
    mocks.describeSample.mockResolvedValue({ ...FACTS, body: BODY });
    mocks.save.mockImplementation(async ({ format }) => ({
      ...EMPTY,
      standards: { manual: { ...MANUAL, template: TEMPLATE, format: format.manual } },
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

  it('starts a part with usual values when the template shows none, and forgets it when it is unticked', async () => {
    mocks.describeSample.mockResolvedValue(null);
    renderPage();
    await screen.findByTestId('doc-format-table_header');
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
      standards: { manual: { ...MANUAL, template: TEMPLATE } },
    });
    mocks.describeSample.mockRejectedValue(new Error('docStandards.sampleUnreadable'));
    renderPage();
    const part = await screen.findByTestId('doc-format-body');
    expect(part.textContent).toContain('settings.docStandards.format.follows');
    tick('body');
    expect(screen.getByTestId('doc-format-body-latin').textContent).toContain('Arial');
  });

  describe('the built-in template', () => {
    const language = () => screen.getByTestId('doc-standard-manual-builtin-language');

    it('serves the user manual while the user has no template, in the language of the app', async () => {
      renderPage();
      expect((await screen.findByTestId('doc-standard-manual-builtin')).textContent).toBe(
        'settings.docStandards.builtin.name'
      );
      expect(language().textContent).toContain('languages.zh');
      expect(screen.getByTestId('doc-standard-chapters')).toBeTruthy();
    });

    it('shows its format as the one that parts without a tick follow', async () => {
      mocks.describeSample.mockResolvedValue({ ...FACTS, body: BODY });
      renderPage();
      const part = await screen.findByTestId('doc-format-body');
      await waitFor(() => expect(part.textContent).toContain('format.followsWith'));
      expect(mocks.describeSample).toHaveBeenCalledWith({ builtin: 'zh' });
    });

    it('gives way to a template of the user', async () => {
      mocks.get.mockResolvedValue({
        ...EMPTY,
        standards: { manual: { ...MANUAL, template: TEMPLATE } },
      });
      renderPage();
      await screen.findByTestId('doc-standard-manual-template');
      expect(screen.queryByTestId('doc-standard-manual-builtin')).toBeNull();
    });

    it('changes its language', async () => {
      const manual = { ...MANUAL, builtin: 'en' as const };
      mocks.setBuiltin.mockResolvedValue({ ...EMPTY, standards: { manual } });
      renderPage();
      await screen.findByTestId('doc-standard-manual-builtin');
      fireEvent.click(language().querySelector('.arco-select-view') ?? language());
      fireEvent.click(await screen.findByText('settings.docStandards.builtin.languages.en'));
      await waitFor(() => expect(mocks.setBuiltin).toHaveBeenCalledWith({ language: 'en' }));
      await waitFor(() => expect(language().textContent).toContain('languages.en'));
    });

    it('opens the copy it saved, and says nothing when the user cancels', async () => {
      mocks.exportBuiltin.mockResolvedValueOnce(null).mockResolvedValueOnce('D:\\docs\\copy.docx');
      renderPage();
      const save = await screen.findByTestId('doc-standard-manual-builtin-export');
      fireEvent.click(save);
      await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
      expect(mocks.success).not.toHaveBeenCalled();
      fireEvent.click(save);
      await waitFor(() => expect(mocks.openFile).toHaveBeenCalledWith('D:\\docs\\copy.docx'));
      expect(mocks.success).toHaveBeenCalledWith('settings.docStandards.builtin.exported');
    });

    it('tells when the copy could not be saved', async () => {
      mocks.exportBuiltin.mockRejectedValue(new Error('EBUSY'));
      renderPage();
      fireEvent.click(await screen.findByTestId('doc-standard-manual-builtin-export'));
      await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('EBUSY'));
    });
  });

  it('shows why a template was refused', async () => {
    mocks.showOpen.mockResolvedValue(['D:\\docs\\form.docx']);
    mocks.setTemplate.mockRejectedValue(new Error('docStandards.templateType'));
    renderPage();
    fireEvent.click(await screen.findByTestId('doc-standard-manual-choose-template'));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('settings.docStandards.errors.templateType'));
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
