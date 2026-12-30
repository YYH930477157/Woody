/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SWRConfig } from 'swr';
import type { ManualDifference, ManualState, ManualView } from '@/common/types/todo/manualRun';

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(),
  decide: vi.fn(),
  looked: vi.fn(),
  importDecisions: vi.fn(),
  revise: vi.fn(),
  showItem: vi.fn(),
  questions: vi.fn(),
  listInfo: vi.fn(),
  builds: vi.fn(),
  changes: vi.fn(),
  update: vi.fn(),
  documents: vi.fn(),
  open: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
  navigate: vi.fn(),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      `${key.replace('team.workbench.docs.', '')}${values?.count === undefined ? '' : ` ${values.count}`}${values?.problems ? ` ${values.problems}` : ''}`,
  }),
}));
vi.mock('@arco-design/web-react', async () => {
  const actual = await vi.importActual<typeof import('@arco-design/web-react')>('@arco-design/web-react');
  return {
    ...actual,
    Message: { ...actual.Message, success: vi.fn(), error: mocks.error, warning: mocks.warning },
  };
});
vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => mocks.navigate,
}));
vi.mock('@/common', () => ({
  ipcBridge: {
    manualRun: {
      start: { invoke: mocks.start },
      resume: { invoke: mocks.resume },
      stop: { invoke: mocks.stop },
      decide: { invoke: mocks.decide },
      looked: { invoke: mocks.looked },
      importDecisions: { invoke: mocks.importDecisions },
      revise: { invoke: mocks.revise },
      questions: { invoke: mocks.questions },
      listInfo: { invoke: mocks.listInfo },
      builds: { invoke: mocks.builds },
      changes: { invoke: mocks.changes },
      update: { invoke: mocks.update },
    },
    workbench: { documents: { invoke: mocks.documents } },
    dialog: { showOpen: { invoke: mocks.open } },
    shell: { openFile: { invoke: vi.fn() }, showItemInFolder: { invoke: mocks.showItem } },
  },
}));

import ManualRun from '@/renderer/pages/team/Workbench/DocsTab/ManualRun';
import { shownState } from '@/renderer/pages/team/Workbench/DocsTab/ManualRun/Guide';
import DecisionDrawer from '@/renderer/pages/team/Workbench/DocsTab/ManualRun/DecisionDrawer';
import StartModal from '@/renderer/pages/team/Workbench/DocsTab/ManualRun/StartModal';
import UpdateModal from '@/renderer/pages/team/Workbench/DocsTab/ManualRun/UpdateModal';

const view = (over: Partial<ManualView> = {}): ManualView => ({
  output: 'D:\\out\\a.docx',
  list: 'D:\\req\\list.xlsx',
  types: ['1P'],
  only: [],
  placed: true,
  checked: { done: 3, total: 3 },
  written: { done: 0, total: 2 },
  verdicts: { match: 10, differs: 2 },
  differences: 3,
  fresh: 3,
  questions: 0,
  not_covered: [],
  nameless: [],
  confirm: 'D:\\out\\a_confirm.xlsx',
  build: null,
  sheet: null,
  update: null,
  cover: [{ from: 'Version 0.9', to: 'Version 1.0' }],
  built: null,
  chapters: [
    { id: 'C3', title: 'Display' },
    { id: 'C5', title: 'Events' },
  ],
  edited: false,
  language: null,
  ...over,
});
const state = (over: Partial<ManualState> = {}): ManualState => ({
  template: { name: 'Manual.docx' },
  run: view(),
  drive: null,
  ...over,
});
const wrap = (node: React.ReactNode) =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <MemoryRouter>{node}</MemoryRouter>
    </SWRConfig>
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.documents.mockResolvedValue({ dir: 'D:\\req', files: [], truncated: false });
  mocks.builds.mockResolvedValue({ current: 'product=a1', choices: [] });
});
afterEach(cleanup);

describe('what the manual card says', () => {
  const drive = (value: 'running' | 'stuck' | 'failed') => ({
    state: value,
    id: 1,
    step: null,
    conversation_id: 'c1',
    approval: false,
    message: '',
    others: [],
  });
  const plan = { kind: 'plan' as const, title: '', position: 1, total: 1, part: '', points: [] };
  const built = { file: 'a', trace: 'b', draft: true, notes: [], problems: [] };
  const finished = { ...built, draft: false };
  it.each([
    ['running while Woody works on it, whatever the state on disk', { drive: drive('running') }, 'running'],
    ['done with differences to look at, for they hold nothing up', { run: view({ built: finished }) }, 'done'],
    ['a draft when a place in the text is open', { run: view({ built }) }, 'draft'],
    ['stuck when a piece was given up', { run: view(), drive: drive('stuck') }, 'stuck'],
    [
      'failed when a new one could not be planned, though the old one is finished',
      { run: view({ built }), drive: { ...drive('failed'), step: plan } },
      'failed',
    ],
    ['unfinished when nothing works on it', { run: view() }, 'idle'],
  ] as const)('%s', (_, over, expected) => {
    expect(shownState(state(over as Partial<ManualState>))).toBe(expected);
  });

  const card = (over: Partial<ManualState>) =>
    wrap(<ManualRun team_id='t1' state={state(over)} onChanged={vi.fn()} onRestart={vi.fn()} onUpdate={vi.fn()} />);
  const primary = () => [...document.querySelectorAll('.arco-btn-primary')].map((el) => el.textContent);
  it.each([
    ['nothing while it runs', { drive: drive('running') }, 'next.writing', []],
    [
      'nothing between two pieces to check',
      { run: view({ checked: { done: 1, total: 3 } }), drive: drive('running') },
      'next.checking',
      [],
    ],
    ['going on when it stopped', {}, 'next.idle', ['manualDrive.resume']],
    ['the file of a draft', { run: view({ built }) }, 'next.draft', ['manualDrive.openManual']],
    [
      'the finished manual, with what to look at',
      { run: view({ built: finished }) },
      'next.doneLook 3',
      ['manualDrive.openManual'],
    ],
    [
      'the finished manual alone, once the user looked at the differences',
      { run: view({ built: finished, fresh: 0 }) },
      'next.done',
      ['manualDrive.openManual'],
    ],
  ] as const)('puts one thing forward: %s', (_, over, sentence, buttons) => {
    card(over as Partial<ManualState>);
    expect(screen.getByTestId('manual-run-next').textContent).toBe(`manualDrive.${sentence}`);
    expect(primary()).toEqual(buttons);
  });

  it('offers a look at the differences only where there are any', async () => {
    mocks.questions.mockResolvedValue({ differences: [], chapters: [], emptied: [], cover: [] });
    card({ run: view({ built: finished, differences: 0, fresh: 0 }) });
    expect(screen.queryByTestId('manual-run-decide')).toBeNull();
    cleanup();
    card({ run: view({ built: finished }) });
    fireEvent.click(screen.getByTestId('manual-run-decide'));
    expect(await screen.findByText('manualDrive.decisions.empty')).toBeTruthy();
  });

  it('shows why planning failed, without a manual to update', () => {
    card({ run: null, drive: { ...drive('failed'), step: plan, message: 'manualRun.noTools' } });
    expect(screen.getByTestId('manual-run-next').textContent).toBe('manualDrive.errors.noTools');
    expect(screen.queryByTestId('manual-run-update')).toBeNull();
    expect(screen.getByTestId('manual-run-restart')).toBeTruthy();
  });

  it('counts the files while the code is read through, and keeps the step for later', () => {
    const step = { kind: 'read' as const, title: '', position: 1, total: 3, part: '', points: [] };
    const overview = {
      file: 'D:\\a.md',
      source: 'generated' as const,
      name: '',
      described: 5,
      total: 12,
      reading: { done: 2, total: 6 },
      updated_at: 0,
    };
    const card = (over: Partial<ManualState>) => (
      <ManualRun
        team_id='t'
        state={state({ overview, ...over })}
        onChanged={vi.fn()}
        onRestart={vi.fn()}
        onUpdate={vi.fn()}
      />
    );
    const { unmount } = wrap(card({ run: null, drive: { ...drive('running'), step } }));
    expect(screen.getByTestId('manual-run-next')).toHaveTextContent('manualDrive.next.reading');
    expect(screen.getByText('manualDrive.steps.read').closest('[aria-current]')).toHaveAttribute(
      'aria-current',
      'step'
    );
    // Nothing has been given out yet, or it is about all files: there is no name to tell.
    expect(screen.getByTestId('manual-run-step')).toHaveTextContent('manualDrive.step.reading');
    unmount();
    wrap(card({ drive: { ...drive('running'), step: { ...step, kind: 'check' } } }));
    expect(screen.getByText('manualDrive.steps.read').closest('[aria-current]')).toBeNull();
    expect(screen.getByTestId('manual-run-overview')).toBeInTheDocument();
  });

  it('speaks of no list while a manual is planned: whether it has one is not known yet', () => {
    card({ run: null, drive: { ...drive('running'), step: plan } });
    expect(screen.getByTestId('manual-run-next').textContent).toBe('manualDrive.next.planning');
  });

  it('counts what agrees, what differs and what has no answer, without the features the list lacks', () => {
    card({ run: view({ verdicts: { match: 10, absent: 1, differs: 2, not_built: 1, extra: 4 }, questions: 2 }) });
    expect(screen.getByTestId('manual-run-numbers').textContent).toBe(
      ['checked 14', 'extra 4', 'questions 2']
        .map((part) => `manualDrive.numbers.${part}`)
        .join('manualDrive.numbers.separator')
    );
    expect(screen.getByTestId('manual-run-verdicts').textContent).not.toContain('kind.match');
  });

  it('speaks of no list, and of no differences, for a manual from the code alone', async () => {
    const fromCode = { list: '', verdicts: { extra: 2 }, questions: 3, differences: 3, fresh: 0 };
    card({ run: view({ ...fromCode, checked: { done: 1, total: 3 } }), drive: drive('running') });
    expect(screen.getByTestId('manual-run-next').textContent).toBe('manualDrive.next.checkingCode');
    cleanup();
    mocks.questions.mockResolvedValue({ differences: [], chapters: [], emptied: [], cover: [] });
    card({ run: view({ ...fromCode, built: finished }) });
    expect(screen.getByTestId('manual-run-numbers').textContent).toBe('manualDrive.numbers.questions 3');
    expect(screen.getByTestId('manual-run-decide').textContent).toBe('manualDrive.openQuestions');
    fireEvent.click(screen.getByTestId('manual-run-decide'));
    expect(await screen.findByText('manualDrive.decisions.code.empty')).toBeTruthy();
  });

  it('says why there is no manual when the code has nothing for it', () => {
    card({ run: view({ list: '' }), drive: { ...drive('failed'), message: 'manualRun.nothing' } });
    expect(screen.getByTestId('manual-run-next').textContent).toBe('manualDrive.errors.nothing');
  });

  it('says that the agent waits for an approval, and which entries no chapter takes', () => {
    const waiting = { ...drive('running'), approval: true };
    wrap(
      <ManualRun
        team_id='t1'
        state={state({ run: view({ nameless: ['R9 Clock'] }), drive: waiting })}
        onChanged={vi.fn()}
        onRestart={vi.fn()}
        onUpdate={vi.fn()}
      />
    );
    expect(screen.getByTestId('manual-run-approval').textContent).toBe('manualDrive.approval');
    expect(screen.getByTestId('manual-run-nameless').textContent).toContain('nameless');
  });

  it('has a line for each chat that checks, and leads to the one that waits for the user', () => {
    const step = { ...plan, kind: 'check' as const, title: 'Events', part: 'C5' };
    const others = [{ id: 2, step, conversation_id: 'c2', approval: true, message: '' }];
    card({ run: view(), drive: { ...drive('running'), step, others } });
    expect(screen.getAllByTestId('manual-run-step')).toHaveLength(2);
    // The button above would only know one of them.
    expect(screen.queryByTestId('manual-run-chat')).toBeNull();
    const [, waiting] = screen.getAllByTestId('manual-run-lane');
    expect(waiting.textContent).toContain('manualDrive.approval');
    fireEvent.click(within(waiting).getByTestId('manual-run-lane-chat'));
    expect(mocks.navigate).toHaveBeenCalledWith('/conversation/c2');
  });

  it('says when it is only about some modules', () => {
    card({ run: view({ only: ['Display'] }) });
    expect(screen.getByTestId('manual-run-only').textContent).toBe('manualDrive.only');
    cleanup();
    card({});
    expect(screen.queryByTestId('manual-run-only')).toBeNull();
  });

  it('goes on on request and shows why that failed', async () => {
    mocks.resume.mockRejectedValue(new Error('manualRun.noTools'));
    const changed = vi.fn();
    wrap(
      <ManualRun
        team_id='t1'
        state={state({ run: view() })}
        onChanged={changed}
        onRestart={vi.fn()}
        onUpdate={vi.fn()}
      />
    );
    fireEvent.click(screen.getByTestId('manual-run-resume'));
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('manualDrive.errors.noTools'));
    expect(changed).toHaveBeenCalled();
  });
});

describe('starting a manual', () => {
  const show = (over: Partial<ManualState> = {}) => {
    const started = vi.fn();
    wrap(
      <StartModal
        team_id='t1'
        state={state(over)}
        output={(language) => (language === 'en' ? 'D:\\out\\new_en.docx' : 'D:\\out\\new.docx')}
        onClose={vi.fn()}
        onStarted={started}
      />
    );
    return started;
  };
  const begin = () => screen.getByTestId('manual-start-begin') as HTMLButtonElement;
  const info = { sheet: 'S', sheets: ['S'], entries: 5, modules: 2, names: ['Display', 'Events'], types: ['1P', '3P'] };

  it('hands over the choices, and gives up the manual in work only after saying so', async () => {
    mocks.listInfo.mockResolvedValue(info);
    const started = show();
    await waitFor(() => expect(begin().disabled).toBe(false));
    expect(screen.getByTestId('manual-start-restart').textContent).toContain('start.restart');
    fireEvent.click(screen.getByText('3P'));
    fireEvent.click(begin());
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.start).toHaveBeenCalledWith({
      team_id: 't1',
      list: 'D:\\req\\list.xlsx',
      types: ['1P', '3P'],
      output: 'D:\\out\\new.docx',
      review: true,
      restart: true,
    });
  });

  const shownTypes = () =>
    [...screen.getByTestId('manual-start-types').querySelectorAll('.arco-tag')].map((tag) => tag.textContent);

  it('is for all types of the list, and for those the user adds by name', async () => {
    mocks.listInfo.mockResolvedValue(info);
    const started = show({ run: view({ types: [] }) });
    await waitFor(() => expect(shownTypes()).toEqual(['1P', '3P']));
    const input = screen.getByTestId('manual-start-types').querySelector('input')!;
    fireEvent.change(input, { target: { value: 'DM-300' } });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 13 });
    await waitFor(() => expect(shownTypes()).toEqual(['1P', '3P', 'DM-300']));
    fireEvent.click(begin());
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.start.mock.calls[0][0].types).toEqual(['1P', '3P', 'DM-300']);
  });

  it('can start for a list that names no types', async () => {
    mocks.listInfo.mockResolvedValue({ ...info, types: [] });
    const started = show({ run: view({ types: [] }) });
    await screen.findByTestId('manual-start-types');
    expect(shownTypes()).toEqual([]);
    fireEvent.click(begin());
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.start.mock.calls[0][0].types).toEqual([]);
  });

  it('says what is still missing while it cannot start', async () => {
    show({ run: null });
    const missing = () => screen.getByTestId('manual-start-missing').textContent;
    await waitFor(() => expect(missing()).toContain('missingFirst'));
    cleanup();
    mocks.listInfo.mockResolvedValue(info);
    show();
    await waitFor(() => expect(missing()).toBe(''));
  });

  it('changes the name of the file and keeps its folder', async () => {
    mocks.listInfo.mockResolvedValue(info);
    const started = show();
    const input = screen.getByDisplayValue('new');
    fireEvent.change(input, { target: { value: ' ' } });
    await screen.findByText('1P');
    expect(begin().disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'V2: final' } });
    fireEvent.click(begin());
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.start.mock.calls[0][0].output).toBe('D:\\out\\V2 final.docx');
  });

  const choose = async (name: string) => {
    fireEvent.click((await screen.findByTestId('manual-start-modules')).querySelector('.arco-select-view')!);
    const option = await waitFor(() => {
      const found = [...document.querySelectorAll('.arco-select-option')].find((item) => item.textContent === name);
      if (!found) throw new Error(`${name} is not offered yet`);
      return found;
    });
    fireEvent.click(option);
  };

  it('writes only the chosen modules, in a file named after them', async () => {
    mocks.listInfo.mockResolvedValue({ ...info, names: ['Events / alarms', 'Display'] });
    const started = show();
    await choose('Events / alarms');
    await screen.findByDisplayValue('new_Events alarms');
    await choose('Display');
    await screen.findByDisplayValue('new_manualDrive.start.modulesFile 2');
    await waitFor(() => expect(begin().disabled).toBe(false));
    fireEvent.click(begin());
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.start.mock.calls[0][0].modules).toEqual(['Events / alarms', 'Display']);
  });

  it('keeps the name the user gave, and offers no choice in a list with one module', async () => {
    mocks.listInfo.mockResolvedValue(info);
    show();
    fireEvent.change(screen.getByDisplayValue('new'), { target: { value: 'mine' } });
    await choose('Display');
    expect(screen.getByDisplayValue('mine')).toBeTruthy();
    cleanup();
    mocks.listInfo.mockResolvedValue({ ...info, names: ['Display'] });
    show();
    await waitFor(() => expect(begin().disabled).toBe(false));
    expect(screen.queryByTestId('manual-start-modules')).toBeNull();
  });

  it.each([
    [{ name: 'Manual.docx' }, 'Manual.docx'],
    [{ builtin: 'zh' as const }, 'manualDrive.start.builtin'],
  ])('names the template and needs none of the user: %o', async (template, shown) => {
    mocks.listInfo.mockResolvedValue(info);
    show({ template });
    await waitFor(() => expect(begin().disabled).toBe(false));
    expect(screen.getByTestId('manual-start-template').textContent).toBe(shown);
  });

  it('cannot start with a list that cannot be read', async () => {
    mocks.listInfo.mockRejectedValue(new Error('manual.noMainSheet'));
    show();
    await screen.findByTestId('manual-start-list-failed');
    expect(begin().disabled).toBe(true);
  });
});

describe('choosing a build', () => {
  const info = { sheet: 'S', sheets: ['S'], entries: 5, modules: 2, names: ['Display', 'Events'], types: [] };
  const [one, two] = ['Keil m.uvprojx: One', 'Keil m.uvprojx: Two'];
  const show = async (builds: { current: string | null; choices: string[] }, run = view({ types: [] })) => {
    mocks.listInfo.mockResolvedValue(info);
    mocks.builds.mockResolvedValue(builds);
    const started = vi.fn();
    wrap(
      <StartModal
        team_id='t1'
        state={state({ run })}
        output={(language) => (language === 'en' ? 'D:\\out\\new_en.docx' : 'D:\\out\\new.docx')}
        onClose={vi.fn()}
        onStarted={started}
      />
    );
    await waitFor(() => expect((screen.getByTestId('manual-start-begin') as HTMLButtonElement).disabled).toBe(false));
    await screen.findByTestId('manual-start-build');
    fireEvent.click(screen.getByTestId('manual-start-begin'));
    await waitFor(() => expect(started).toHaveBeenCalled());
    return mocks.start.mock.calls[0][0].build;
  };

  it('takes the only target, and the one of the manual before', async () => {
    expect(await show({ current: one, choices: [one] })).toBe(one);
    cleanup();
    mocks.start.mockClear();
    expect(await show({ current: null, choices: [one, two] }, view({ types: [], build: two }))).toBe(two);
  });

  it('chooses none of several by itself, and leaves the configured CMake build to the service', async () => {
    expect(await show({ current: null, choices: [one, two] })).toBeUndefined();
    expect(screen.getByText('manualDrive.start.buildNotChosen')).toBeTruthy();
    cleanup();
    mocks.start.mockClear();
    expect(await show({ current: 'product=a1', choices: [one, two] })).toBeUndefined();
    expect(screen.queryByText('manualDrive.start.buildNotChosen')).toBeNull();
  });
});

describe('updating a manual', () => {
  const info = { sheet: 'S', sheets: ['S'], entries: 5, modules: 2, names: ['Display', 'Events'], types: ['1P'] };
  const changes = {
    list: { added: 1, changed: 2, removed: 0 },
    code: 3,
    build: null,
    recheck: 4,
    places: 0,
    chapters: ['3 Events'],
    unplaced: [],
  };
  const show = () => {
    const started = vi.fn();
    wrap(<UpdateModal team_id='t1' run={view()} output={'D:\\out\\v2.docx'} onClose={vi.fn()} onStarted={started} />);
    return started;
  };
  const begin = () => screen.getByText('manualDrive.update.begin').closest('button')!;

  it('says why everything of a manual for one type is checked again', async () => {
    mocks.listInfo.mockResolvedValue(info);
    mocks.changes.mockResolvedValue(changes);
    show();
    await screen.findByText('manualDrive.update.recheck 4');
    expect(screen.queryByTestId('manual-update-types')).toBeNull();
    cleanup();
    mocks.changes.mockResolvedValue({ ...changes, types: true });
    show();
    expect(await screen.findByTestId('manual-update-types')).toBeTruthy();
  });

  it('shows what changed first, then starts with the new cover texts', async () => {
    mocks.listInfo.mockResolvedValue(info);
    mocks.changes.mockResolvedValue(changes);
    const started = show();
    expect(begin().disabled).toBe(true);
    await screen.findByText('manualDrive.update.recheck 4');
    expect(mocks.changes).toHaveBeenCalledWith({ team_id: 't1', list: 'D:\\req\\list.xlsx' });
    fireEvent.change(screen.getByLabelText('Version 0.9'), { target: { value: 'Version 2.0' } });
    fireEvent.click(begin());
    await waitFor(() => expect(started).toHaveBeenCalled());
    expect(mocks.update).toHaveBeenCalledWith({
      team_id: 't1',
      list: 'D:\\req\\list.xlsx',
      output: 'D:\\out\\v2.docx',
      cover: [{ from: 'Version 0.9', to: 'Version 2.0' }],
    });
  });

  it('says why the comparison failed and cannot start then', async () => {
    mocks.listInfo.mockResolvedValue(info);
    mocks.changes.mockRejectedValue(new Error('manualRun.templateChanged'));
    show();
    await screen.findByTestId('manual-update-failed');
    expect(begin().disabled).toBe(true);
  });

  it('can be opened from the card, which sums up the last one', () => {
    const update = vi.fn();
    const run = view({ update: changes });
    wrap(<ManualRun team_id='t1' state={state({ run })} onChanged={vi.fn()} onRestart={vi.fn()} onUpdate={update} />);
    expect(screen.getByTestId('manual-run-updated').textContent).toContain('updateInfo');
    fireEvent.click(screen.getByTestId('manual-run-update'));
    expect(update).toHaveBeenCalled();
  });
});

describe('looking through the differences', () => {
  const difference = (ref: string, over: Partial<ManualDifference> = {}): ManualDifference => ({
    ref,
    module: 'Display',
    title: ref,
    requirement: '5 s',
    kind: 'differs',
    actual: '8 s\nseen in the timer',
    code: '8 s',
    note: 'seen in the timer',
    writes: { code: 'Each screen 8 s', requirement: '5 s', omit: '' },
    evidence: 'src/a.c:1  8',
    choices: ['code', 'requirement', 'omit', 'value'],
    suggested: 'code',
    decision: null,
    isNew: true,
    ...over,
  });
  const questions = {
    emptied: [],
    differences: [difference('R2'), difference('E1'), difference('R6', { suggested: 'omit', kind: 'not_built' })],
    chapters: [{ id: 'C4', level: 1, label: '4 Relay', source: 'fixed', module: null, choice: 'delete' }],
  };
  const show = async (over: object = {}, updating = false) => {
    mocks.questions.mockResolvedValue({ ...questions, ...over });
    const done = vi.fn();
    wrap(
      <DecisionDrawer
        team_id='t1'
        types={['1P', '3P']}
        workbook='w.xlsx'
        opensAt='differences'
        updating={updating}
        onClose={vi.fn()}
        onDecided={done}
      />
    );
    await screen.findByTestId('manual-difference-R2');
    return done;
  };
  const button = () => screen.getByTestId('manual-decide');

  it('shows what the manual says for each, and needs no choice when that is fine', async () => {
    const done = await show();
    expect(screen.getByTestId('manual-writes-R2').textContent).toBe('manualDrive.decisions.writes');
    expect(screen.getByTestId('manual-writes-R6').textContent).toBe('manualDrive.decisions.writesNothing');
    expect(button().textContent).toBe('manualDrive.decisions.fine');
    fireEvent.click(button());
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(mocks.looked).toHaveBeenCalledWith({ team_id: 't1' });
    expect(mocks.decide).not.toHaveBeenCalled();
  });

  it('warns that other chapters may still speak of what is left out', async () => {
    await show();
    fireEvent.click(screen.getByTestId('manual-choice-R2-omit'));
    expect(screen.getByTestId('manual-writes-R2').textContent).toContain('manualDrive.decisions.omitsKnown');
    // The code does not have this one, so no chapter speaks of it.
    expect(screen.getByTestId('manual-writes-R6').textContent).toBe('manualDrive.decisions.writesNothing');
  });

  it('does not say again what stands right above', async () => {
    await show({ differences: [difference('R2'), difference('R3', { writes: { code: '8 s', requirement: '5 s' } })] });
    expect(screen.getByTestId('manual-writes-R2')).toBeTruthy();
    expect(screen.queryByTestId('manual-writes-R3')).toBeNull();
  });

  it('hands over only what was changed, and keeps chapter choices', async () => {
    const done = await show();
    fireEvent.click(screen.getByTestId('manual-choice-R2-requirement'));
    // Back to what it was: nothing to write again.
    fireEvent.click(screen.getByTestId('manual-choice-E1-omit'));
    fireEvent.click(screen.getByTestId('manual-choice-E1-code'));
    expect(button().textContent).toBe('manualDrive.decisions.submit 1');
    fireEvent.click(button());
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(mocks.decide).toHaveBeenCalledWith({
      team_id: 't1',
      decisions: { R2: { choice: 'requirement', value: '' } },
      chapters: { C4: 'delete' },
    });
  });

  it('shows what an update brought first, and which chapters lost their entries', async () => {
    const decision = { choice: 'requirement' as const, value: '' };
    const differences = [difference('R2'), difference('E1', { decision, isNew: false })];
    const done = await show({ differences, emptied: ['3 Events'] }, true);
    expect(screen.queryByTestId('manual-difference-E1')).toBeNull();
    expect(screen.getByTestId('manual-emptied')).toBeTruthy();
    fireEvent.click(screen.getByText('manualDrive.decisions.all 2'));
    expect(screen.getByTestId('manual-difference-E1')).toBeTruthy();
    fireEvent.click(screen.getByTestId('manual-choice-R2-omit'));
    fireEvent.click(button());
    await waitFor(() => expect(done).toHaveBeenCalled());
    // What the user chose before stays.
    expect(mocks.decide.mock.calls[0][0].decisions).toEqual({ R2: { choice: 'omit', value: '' }, E1: decision });
  });

  it('wants a text for "my own text"', async () => {
    await show();
    fireEvent.click(screen.getByTestId('manual-choice-R2-value'));
    fireEvent.click(button());
    expect(mocks.warning).toHaveBeenCalledWith('manualDrive.decisions.valueMissing');
    expect(mocks.decide).not.toHaveBeenCalled();
  });

  it('says what is wrong with an imported workbook', async () => {
    const done = await show();
    mocks.open.mockResolvedValue(['w.xlsx']);
    mocks.importDecisions.mockRejectedValue(
      new Error('manualRun.workbook\nThe workbook cannot be used\n- R2: no value')
    );
    fireEvent.click(screen.getByTestId('manual-import'));
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(mocks.error.mock.calls[0][0].content).toContain('- R2: no value');
    expect(done).not.toHaveBeenCalled();
  });
});
