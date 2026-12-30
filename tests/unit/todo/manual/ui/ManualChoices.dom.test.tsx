/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@arco-design/web-react/lib/_util/react-19-adapter';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { SWRConfig } from 'swr';
import type { ManualCover, ManualNotice, ManualState, ManualView } from '@/common/types/todo/manualRun';

/** What the user can choose and say around a manual: language, list, cover, more modules, wishes. */

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  decide: vi.fn(),
  looked: vi.fn(),
  revise: vi.fn(),
  update: vi.fn(),
  changes: vi.fn(),
  questions: vi.fn(),
  listInfo: vi.fn(),
  builds: vi.fn(),
  areas: vi.fn(),
  documents: vi.fn(),
  showItem: vi.fn(),
  error: vi.fn(),
  heard: { current: null as ((notice: unknown) => void) | null },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      `${key.replace('team.workbench.docs.', '')}${values?.count === undefined ? '' : ` ${values.count}`}${values?.name ? ` ${values.name}` : ''}`,
  }),
}));
vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return { ...actual, Message: { ...actual.Message, success: vi.fn(), error: mocks.error, warning: vi.fn() } };
});
vi.mock('@/common', () => ({
  ipcBridge: {
    manualRun: {
      start: { invoke: mocks.start },
      decide: { invoke: mocks.decide },
      looked: { invoke: mocks.looked },
      revise: { invoke: mocks.revise },
      update: { invoke: mocks.update },
      changes: { invoke: mocks.changes },
      questions: { invoke: mocks.questions },
      listInfo: { invoke: mocks.listInfo },
      builds: { invoke: mocks.builds },
      areas: { invoke: mocks.areas },
      ended: {
        on: (listener: (notice: unknown) => void) => {
          mocks.heard.current = listener;
          return () => (mocks.heard.current = null);
        },
      },
    },
    workbench: { documents: { invoke: mocks.documents } },
    dialog: { showOpen: { invoke: vi.fn() } },
    shell: { openFile: { invoke: vi.fn() }, showItemInFolder: { invoke: mocks.showItem } },
  },
}));

import { typesAlone } from '@/common/types/todo/manualRun';
import { emitter } from '@/renderer/utils/emitter';
import { useManualNotice, useManualOnScreen } from '@/renderer/hooks/system/notification/useManualNotice';
import ManualRun from '@/renderer/pages/team/Workbench/DocsTab/ManualRun';
import DecisionDrawer from '@/renderer/pages/team/Workbench/DocsTab/ManualRun/DecisionDrawer';
import StartModal from '@/renderer/pages/team/Workbench/DocsTab/ManualRun/StartModal';
import UpdateModal from '@/renderer/pages/team/Workbench/DocsTab/ManualRun/UpdateModal';

const built = { file: 'D:\\out\\a.docx', trace: 'b', draft: false, notes: [], problems: [] };
const view = (over: Partial<ManualView> = {}): ManualView => ({
  output: 'D:\\out\\a.docx',
  list: 'D:\\req\\list.xlsx',
  types: ['1P'],
  only: [],
  placed: true,
  checked: { done: 3, total: 3 },
  written: { done: 2, total: 2 },
  verdicts: { match: 10 },
  differences: 0,
  fresh: 0,
  questions: 0,
  not_covered: [],
  nameless: [],
  confirm: null,
  build: null,
  sheet: null,
  update: null,
  cover: [],
  built,
  chapters: [
    { id: 'C3', title: 'Display' },
    { id: 'C5', title: 'Events' },
  ],
  edited: false,
  language: null,
  ...over,
});
const state = (over: Partial<ManualState> = {}): ManualState => ({
  template: { builtin: 'zh' },
  run: null,
  drive: null,
  ...over,
});
const info = { sheet: 'S', sheets: ['S'], entries: 5, modules: 2, names: ['Display', 'Events'], types: ['1P'] };
const wrap = (node: React.ReactNode, at = '/') =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <MemoryRouter initialEntries={[at]}>{node}</MemoryRouter>
    </SWRConfig>
  );
const button = (testId: string) => screen.getByTestId(testId) as HTMLButtonElement;
const today = () => {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listInfo.mockResolvedValue(info);
  mocks.documents.mockResolvedValue({ dir: 'D:\\req', files: [], truncated: false });
  mocks.builds.mockResolvedValue({ current: null, choices: [] });
  mocks.areas.mockResolvedValue([
    { name: '显示', called: { zh: '显示', en: 'Display' } },
    { name: '时钟', called: { zh: '时钟', en: 'Clock' } },
  ]);
});
afterEach(cleanup);

describe('starting a manual', () => {
  const show = (over: Partial<ManualState> = {}) => {
    const started = vi.fn();
    wrap(
      <StartModal
        team_id='t1'
        state={state(over)}
        output={(language) => `D:\\out\\manual-${language ?? 'template'}.docx`}
        onClose={vi.fn()}
        onStarted={started}
      />
    );
    return started;
  };
  const file = (name: string) => ({ path: `D:\\req\\${name}`, name, ext: name.split('.')[1] });

  it('takes the only list there is, and leaves a choice of several to the user', async () => {
    mocks.documents.mockResolvedValue({ dir: 'D:\\req', files: [file('list.xlsx'), file('a.docx')], truncated: false });
    show();
    await waitFor(() => expect(button('manual-start-begin').disabled).toBe(false));
    expect(mocks.listInfo.mock.calls[0][0].list).toBe('D:\\req\\list.xlsx');
    cleanup();
    mocks.listInfo.mockClear();
    mocks.documents.mockResolvedValue({
      dir: 'D:\\req',
      files: [file('one.xlsx'), file('two.xlsx')],
      truncated: false,
    });
    show();
    await waitFor(() => expect(screen.getByTestId('manual-start-missing').textContent).not.toBe(''));
    expect(mocks.listInfo).not.toHaveBeenCalled();
  });

  it('is written and named in the language chosen', async () => {
    mocks.documents.mockResolvedValue({ dir: 'D:\\req', files: [file('list.xlsx')], truncated: false });
    const started = show();
    expect(screen.getByDisplayValue('manual-zh')).toBeTruthy();
    fireEvent.click(screen.getByText('manualDrive.start.languages.en'));
    await waitFor(() => expect(button('manual-start-begin').disabled).toBe(false));
    fireEvent.click(button('manual-start-begin'));
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.start.mock.calls[0][0]).toMatchObject({ language: 'en', output: 'D:\\out\\manual-en.docx' });
  });

  it('starts a manual of some modules over with those, named in the language too', async () => {
    mocks.documents.mockResolvedValue({ dir: 'D:\\req', files: [file('list.xlsx')], truncated: false });
    const started = show({ run: view({ only: ['Display', 'Events'] }) });
    fireEvent.click(screen.getByText('manualDrive.start.languages.en'));
    expect(await screen.findByDisplayValue('manual-en_manualDrive.start.modulesFileIn.en 2')).toBeTruthy();
    await waitFor(() => expect(button('manual-start-begin').disabled).toBe(false));
    fireEvent.click(button('manual-start-begin'));
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.start.mock.calls[0][0].modules).toEqual(['Display', 'Events']);
  });

  it('drops a module that the list does not have any more', async () => {
    mocks.documents.mockResolvedValue({ dir: 'D:\\req', files: [file('list.xlsx')], truncated: false });
    show({ run: view({ only: ['Display', 'Gone'] }) });
    expect(await screen.findByDisplayValue('manual-zh_Display')).toBeTruthy();
  });

  const begin = async (started: ReturnType<typeof show>) => {
    await waitFor(() => expect(button('manual-start-begin').disabled).toBe(false));
    fireEvent.click(button('manual-start-begin'));
    await waitFor(() => expect(started).toHaveBeenCalled());
    return mocks.start.mock.calls[0][0];
  };

  it('is written from the code alone where there is no list, and asks for none', async () => {
    const started = show();
    expect(await screen.findByText('manualDrive.start.basisHint.code')).toBeTruthy();
    expect(screen.getByTestId('manual-start-missing').textContent).toBe('');
    expect(await begin(started)).toMatchObject({ list: '', types: [], output: 'D:\\out\\manual-zh.docx' });
    expect(mocks.start.mock.calls[0][0]).not.toHaveProperty('modules');
  });

  it('can leave a list aside, and names the file after the area in the language of the manual', async () => {
    mocks.documents.mockResolvedValue({ dir: 'D:\\req', files: [file('list.xlsx')], truncated: false });
    const started = show({ run: view({ list: '', only: ['显示'] }) });
    expect(await screen.findByDisplayValue('manual-zh_显示')).toBeTruthy();
    fireEvent.click(screen.getByText('manualDrive.start.languages.en'));
    expect(await screen.findByDisplayValue('manual-en_Display')).toBeTruthy();
    expect(await begin(started)).toMatchObject({ list: '', modules: ['显示'], language: 'en' });
  });

  it('forgets the chosen modules when it is written from something else', async () => {
    mocks.documents.mockResolvedValue({ dir: 'D:\\req', files: [file('list.xlsx')], truncated: false });
    show({ run: view({ only: ['Display'] }) });
    expect(await screen.findByDisplayValue('manual-zh_Display')).toBeTruthy();
    fireEvent.click(screen.getByText('manualDrive.start.basisCode'));
    expect(await screen.findByDisplayValue('manual-zh')).toBeTruthy();
  });

  it('has no language to choose when the template of the company decides it', async () => {
    mocks.documents.mockResolvedValue({ dir: 'D:\\req', files: [file('list.xlsx')], truncated: false });
    const started = show({ template: { name: 'Manual.docx' } });
    expect(screen.queryByTestId('manual-start-language')).toBeNull();
    expect(screen.getByText('manualDrive.start.languageOfTemplate')).toBeTruthy();
    await waitFor(() => expect(button('manual-start-begin').disabled).toBe(false));
    fireEvent.click(button('manual-start-begin'));
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.start.mock.calls[0][0]).not.toHaveProperty('language');
  });
});

describe('the cover of a finished manual', () => {
  const cover = [
    { from: 'Old', to: 'DM-1', everywhere: true },
    { from: '【版本】', to: '【版本】', left: true },
    { from: '【日期】', to: '【日期】', left: true },
    { from: 'Issue 7', to: 'Issue 7', left: true },
  ];
  const show = async (texts: ManualCover[] = cover) => {
    mocks.questions.mockResolvedValue({ differences: [], chapters: [], emptied: [], cover: texts });
    const decided = vi.fn();
    wrap(
      <DecisionDrawer
        team_id='t1'
        types={['1P', '3P']}
        workbook={null}
        opensAt='chapters'
        onClose={vi.fn()}
        onDecided={decided}
      />
    );
    await screen.findByText(/^manualDrive\.cover\.title/);
    return decided;
  };
  const sent = async (decided: ReturnType<typeof vi.fn>) => {
    fireEvent.click(button('manual-decide'));
    await waitFor(() => expect(decided).toHaveBeenCalled());
    return mocks.decide.mock.calls[0][0].cover;
  };

  it('counts what is left of the template, and leaves the cover alone while nobody types there', async () => {
    const decided = await show();
    // The version, and the text of the template that may be an old one.
    expect(screen.getByText('manualDrive.cover.titleOpen 2')).toBeTruthy();
    fireEvent.click(button('manual-decide'));
    await waitFor(() => expect(decided).toHaveBeenCalled());
    expect(mocks.decide).not.toHaveBeenCalled();
  });

  it('points at a product name that only stands for one of the models', async () => {
    await show([{ from: 'Old', to: 'DM-1 1P', everywhere: true }]);
    fireEvent.click(screen.getByText('manualDrive.cover.titleOpen 1'));
    expect(await screen.findByTestId('manual-cover-type')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Old'), { target: { value: 'DM-1' } });
    expect(screen.queryByTestId('manual-cover-type')).toBeNull();
  });

  it('takes what is filled in, with the day, and what the user has seen and left', async () => {
    const decided = await show();
    fireEvent.click(screen.getByText('manualDrive.cover.titleOpen 2'));
    const version = (await screen.findByLabelText('【版本】')) as HTMLInputElement;
    expect(version.value).toBe('');
    fireEvent.change(version, { target: { value: 'V1.2' } });
    expect((await sent(decided)).map(({ to }: { to: string }) => to)).toEqual(['DM-1', 'V1.2', today(), 'Issue 7']);
  });
});

describe('a cover that names one model of several', () => {
  it.each([
    [['1P', '3P'], 'DM-1 1P', ['1P']],
    [['1P', '3P'], 'DM-1 1P/3P', []],
    [['1P', '3P'], 'DM-1', []],
    [['DM-1', 'DM-100'], 'Meter DM-100', ['DM-100']],
    [['单相', '三相'], 'DM-1单相电能表', ['单相']],
    [['1P'], 'DM-1 1P', []],
    [[], 'DM-1', []],
  ])('is found for %o in "%s"', (types, text, found) => {
    expect(typesAlone(text, types)).toEqual(found);
  });
});

describe('a finished manual', () => {
  const card = (over: Partial<ManualView> = {}, onUpdate = vi.fn(), onChanged = vi.fn()) => {
    const shown = state({ run: view(over) });
    wrap(<ManualRun team_id='t1' state={shown} onChanged={onChanged} onRestart={vi.fn()} onUpdate={onUpdate} />);
    return { onUpdate, onChanged };
  };

  it('has only the chapters written again that the user says something about', async () => {
    const { onChanged } = card({ edited: true });
    fireEvent.click(button('manual-run-revise'));
    const begin = () => screen.getByText('manualDrive.revise.begin').closest('button')!;
    expect(begin().disabled).toBe(true);
    expect(screen.getByText('manualDrive.revise.edited')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Display'), { target: { value: '  ' } });
    expect(begin().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Events'), { target: { value: 'More about the cover' } });
    fireEvent.click(begin());
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(mocks.revise).toHaveBeenCalledWith({ team_id: 't1', wishes: { C5: 'More about the cover' } });
  });

  it('keeps the wishes when they cannot be handed over', async () => {
    mocks.revise.mockRejectedValueOnce(new Error('manualRun.notWritten'));
    card();
    fireEvent.click(button('manual-run-revise'));
    fireEvent.change(screen.getByLabelText('Events'), { target: { value: 'Shorter' } });
    fireEvent.click(screen.getByText('manualDrive.revise.begin'));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('manualDrive.errors.notWritten'));
    expect((screen.getByLabelText('Events') as HTMLTextAreaElement).value).toBe('Shorter');
  });

  it('shows its folder, and says so when that does not work', async () => {
    mocks.showItem.mockRejectedValueOnce(new Error('gone'));
    card();
    fireEvent.click(button('manual-run-folder'));
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(mocks.showItem).toHaveBeenCalledWith(built.file);
  });

  it('offers to go on with the other modules only when some were left out', () => {
    card();
    expect(screen.queryByTestId('manual-run-whole')).toBeNull();
    cleanup();
    const { onUpdate } = card({ only: ['Display'] });
    fireEvent.click(button('manual-run-whole'));
    expect(onUpdate).toHaveBeenCalledWith(true);
  });
});

describe('writing the modules that were left out', () => {
  const changes = {
    list: { added: 0, changed: 0, removed: 0 },
    code: 0,
    build: null,
    recheck: 0,
    places: 0,
    chapters: [],
    unplaced: ['Events'],
  };
  const show = (over: Partial<ManualView>, whole = false) => {
    mocks.changes.mockResolvedValue(changes);
    const started = vi.fn();
    const run = view(over);
    wrap(
      <UpdateModal team_id='t1' run={run} output='D:\out\v2.docx' whole={whole} onClose={vi.fn()} onStarted={started} />
    );
    return started;
  };
  const begin = () => screen.getByText('manualDrive.update.begin').closest('button')!;

  it('goes on to the whole manual, under its full name', async () => {
    const started = show({ only: ['Display'] }, true);
    await waitFor(() => expect(begin().disabled).toBe(false));
    expect(mocks.changes).toHaveBeenLastCalledWith({ team_id: 't1', list: 'D:\\req\\list.xlsx', add: 'all' });
    fireEvent.click(begin());
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.update.mock.calls[0][0]).toMatchObject({ add: 'all', output: 'D:\\out\\v2.docx' });
  });

  it('needs no list for a manual from the code alone, and offers the other areas', async () => {
    const started = show({ list: '', only: ['显示'], language: 'en' });
    expect(await screen.findByText('manualDrive.update.listChangesNone')).toBeTruthy();
    expect(mocks.listInfo).not.toHaveBeenCalled();
    expect(screen.getByTestId('manual-update-add')).toBeTruthy();
    await waitFor(() => expect(begin().disabled).toBe(false));
    fireEvent.click(begin());
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.update.mock.calls[0][0]).toMatchObject({ list: '', output: 'D:\\out\\v2_Display.docx' });
  });

  it('stays with its modules in a plain update, and offers nothing to a whole manual', async () => {
    const started = show({ only: ['Display'] });
    await screen.findByTestId('manual-update-add');
    await waitFor(() => expect(begin().disabled).toBe(false));
    fireEvent.click(begin());
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.update.mock.calls[0][0]).not.toHaveProperty('add');
    expect(mocks.update.mock.calls[0][0].output).toBe('D:\\out\\v2_Display.docx');
    cleanup();
    show({});
    await waitFor(() => expect(begin().disabled).toBe(false));
    expect(screen.queryByTestId('manual-update-add')).toBeNull();
  });
});

describe('telling the user that a manual stopped', () => {
  function Page() {
    useManualNotice();
    const { pathname, search } = useLocation();
    return <span data-testid='page'>{`${pathname}${search}`}</span>;
  }
  const hear = (notice: ManualNotice) => act(() => mocks.heard.current!(notice));
  afterEach(() => document.querySelectorAll('.arco-notification').forEach((node) => node.remove()));

  it('says it on any page, and leads to the documents of the workbench', async () => {
    wrap(<Page />, '/todo');
    const refreshed = vi.fn();
    emitter.on('chat.history.refresh', refreshed);
    hear({ team_id: 't7', name: 'North', state: 'done', differences: 3 });
    emitter.off('chat.history.refresh', refreshed);
    // The chat that did the work is put away; the sidebar has to look again.
    expect(refreshed).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('manualDrive.notice.title North')).toBeTruthy();
    expect(screen.getByText('manualDrive.notice.doneLook 3')).toBeTruthy();
    fireEvent.click(button('manual-notice-open'));
    expect(screen.getByTestId('page').textContent).toBe('/team/t7?tab=docs');
  });

  it('says nothing over the page that shows the manual, and speaks up again once that is left', async () => {
    function Card() {
      useManualOnScreen('t9');
      return null;
    }
    function Workbench() {
      const [open, setOpen] = React.useState(true);
      return (
        <>
          <Page />
          {open && <Card />}
          <span data-testid='leave' onClick={() => setOpen(false)} />
        </>
      );
    }
    wrap(<Workbench />, '/team/t9');
    const notice: ManualNotice = { team_id: 't9', name: 'East', state: 'done', differences: 2 };
    hear(notice);
    expect(screen.queryByText('manualDrive.notice.title East')).toBeNull();
    fireEvent.click(screen.getByTestId('leave'));
    hear(notice);
    expect(await screen.findByText('manualDrive.notice.title East')).toBeTruthy();
  });

  it('replaces the notice before, so that only the latest state stands there', async () => {
    wrap(<Page />, '/todo');
    hear({ team_id: 't8', name: 'South', state: 'done', differences: 0 });
    await screen.findByText('manualDrive.notice.done 0');
    hear({ team_id: 't8', name: 'South', state: 'failed', differences: 0 });
    await screen.findByText('manualDrive.notice.failed 0');
    await waitFor(() => expect(screen.queryByText('manualDrive.notice.done 0')).toBeNull());
  });
});
