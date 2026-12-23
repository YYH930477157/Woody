/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SWRConfig } from 'swr';
import type { ManualDifference, ManualState, ManualView } from '@/common/types/todo/manualRun';

const mocks = vi.hoisted(() => ({
  start: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(),
  decide: vi.fn(),
  importDecisions: vi.fn(),
  questions: vi.fn(),
  listInfo: vi.fn(),
  builds: vi.fn(),
  changes: vi.fn(),
  update: vi.fn(),
  documents: vi.fn(),
  open: vi.fn(),
  error: vi.fn(),
  warning: vi.fn(),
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
vi.mock('@/common', () => ({
  ipcBridge: {
    manualRun: {
      start: { invoke: mocks.start },
      resume: { invoke: mocks.resume },
      stop: { invoke: mocks.stop },
      decide: { invoke: mocks.decide },
      importDecisions: { invoke: mocks.importDecisions },
      questions: { invoke: mocks.questions },
      listInfo: { invoke: mocks.listInfo },
      builds: { invoke: mocks.builds },
      changes: { invoke: mocks.changes },
      update: { invoke: mocks.update },
    },
    workbench: { documents: { invoke: mocks.documents } },
    dialog: { showOpen: { invoke: mocks.open } },
    shell: { openFile: { invoke: vi.fn() } },
  },
}));

import ManualRun, { shownState } from '@/renderer/pages/team/Workbench/DocsTab/ManualRun';
import DecisionDrawer from '@/renderer/pages/team/Workbench/DocsTab/ManualRun/DecisionDrawer';
import StartModal from '@/renderer/pages/team/Workbench/DocsTab/ManualRun/StartModal';
import UpdateModal from '@/renderer/pages/team/Workbench/DocsTab/ManualRun/UpdateModal';

const view = (over: Partial<ManualView> = {}): ManualView => ({
  output: 'D:\\out\\a.docx',
  list: 'D:\\req\\list.xlsx',
  types: ['1P'],
  placed: true,
  checked: { done: 3, total: 3 },
  written: { done: 0, total: 2 },
  verdicts: { match: 10, differs: 2 },
  differences: 3,
  undecided: 2,
  decided: false,
  not_covered: [],
  nameless: [],
  confirm: 'D:\\out\\a_confirm.xlsx',
  build: null,
  sheet: null,
  update: null,
  cover: [{ from: 'Version 0.9', to: 'Version 1.0' }],
  built: null,
  ...over,
});
const state = (over: Partial<ManualState> = {}): ManualState => ({ template: true, run: view(), drive: null, ...over });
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
  const drive = (value: 'running' | 'stuck' | 'waiting' | 'failed') => ({
    state: value,
    step: null,
    conversation_id: 'c1',
    approval: false,
    message: '',
  });
  const plan = { kind: 'plan' as const, title: '', position: 1, total: 1 };
  const built = { file: 'a', trace: 'b', draft: true, notes: [], problems: [] };
  it.each([
    ['running while Woody works on it, whatever the state on disk', { drive: drive('running') }, 'running'],
    ['waiting for the user after a restart of the app', {}, 'waiting'],
    ['not waiting while an update has no place for what is new', { run: view({ placed: false }) }, 'idle'],
    ['a draft when something is not decided', { run: view({ decided: true, built }) }, 'draft'],
    ['stuck when a piece was given up', { run: view({ decided: true }), drive: drive('stuck') }, 'stuck'],
    [
      'failed when a new one could not be planned, though the old one is finished',
      { run: view({ decided: true, built }), drive: { ...drive('failed'), step: plan } },
      'failed',
    ],
    ['unfinished when nothing works on it', { run: view({ decided: true }) }, 'idle'],
  ] as const)('%s', (_, over, expected) => {
    expect(shownState(state(over as Partial<ManualState>))).toBe(expected);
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

  it('goes on on request and shows why that failed', async () => {
    mocks.resume.mockRejectedValue(new Error('manualRun.noTools'));
    const changed = vi.fn();
    wrap(
      <ManualRun
        team_id='t1'
        state={state({ run: view({ decided: true }) })}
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
        output={'D:\\out\\new.docx'}
        onClose={vi.fn()}
        onStarted={started}
        onWithout={vi.fn()}
      />
    );
    return started;
  };
  const begin = () => screen.getByTestId('manual-start-begin') as HTMLButtonElement;
  const info = { sheet: 'S', sheets: ['S'], entries: 5, modules: 2, types: ['1P', '3P'] };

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

  it('cannot start without a template, without a type or with a list that cannot be read', async () => {
    mocks.listInfo.mockResolvedValue(info);
    show({ template: false });
    await screen.findByText('1P');
    expect(begin().disabled).toBe(true);
    cleanup();
    show({ run: view({ types: [] }) });
    await screen.findByText('1P');
    expect(begin().disabled).toBe(true);
    cleanup();
    mocks.listInfo.mockRejectedValue(new Error('manual.noMainSheet'));
    show();
    await screen.findByTestId('manual-start-list-failed');
    expect(begin().disabled).toBe(true);
  });
});

describe('choosing a build', () => {
  const info = { sheet: 'S', sheets: ['S'], entries: 5, modules: 2, types: [] };
  const [one, two] = ['Keil m.uvprojx: One', 'Keil m.uvprojx: Two'];
  const show = async (builds: { current: string | null; choices: string[] }, run = view({ types: [] })) => {
    mocks.listInfo.mockResolvedValue(info);
    mocks.builds.mockResolvedValue(builds);
    const started = vi.fn();
    wrap(
      <StartModal
        team_id='t1'
        state={state({ run })}
        output={'D:\\out\\new.docx'}
        onClose={vi.fn()}
        onStarted={started}
        onWithout={vi.fn()}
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
  const info = { sheet: 'S', sheets: ['S'], entries: 5, modules: 2, types: ['1P'] };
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
    const run = view({ decided: true, update: changes });
    wrap(<ManualRun team_id='t1' state={state({ run })} onChanged={vi.fn()} onRestart={vi.fn()} onUpdate={update} />);
    expect(screen.getByTestId('manual-run-updated').textContent).toContain('updateInfo');
    fireEvent.click(screen.getByTestId('manual-run-update'));
    expect(update).toHaveBeenCalled();
  });
});

describe('deciding differences in the app', () => {
  const difference = (ref: string, over: Partial<ManualDifference> = {}): ManualDifference => ({
    ref,
    module: 'Display',
    title: ref,
    requirement: '5 s',
    kind: 'differs',
    actual: '8 s',
    evidence: 'src/a.c:1  8',
    choices: ['code', 'requirement', 'omit', 'value'],
    suggested: null,
    decision: null,
    isNew: false,
    ...over,
  });
  const questions = {
    emptied: [],
    differences: [difference('R2'), difference('E1'), difference('R6', { suggested: 'omit', kind: 'not_built' })],
    chapters: [{ id: 'C4', level: 1, label: '4 Relay', source: 'fixed', module: null, choice: 'delete' }],
  };
  const show = async () => {
    mocks.questions.mockResolvedValue(questions);
    const decided = vi.fn();
    wrap(<DecisionDrawer team_id='t1' workbook='w.xlsx' onClose={vi.fn()} onDecided={decided} />);
    await screen.findByTestId('manual-difference-R2');
    return decided;
  };

  it('saves what was chosen, leaves suggestions alone and keeps chapter choices', async () => {
    const decided = await show();
    expect(screen.getByTestId('manual-decide').textContent).toContain('submitDraft 2');
    expect(screen.queryByTestId('manual-difference-R6')).toBeNull();
    fireEvent.click(screen.getByTestId('manual-choice-R2-requirement'));
    fireEvent.click(screen.getByTestId('manual-rest-as-code'));
    expect(screen.getByTestId('manual-decide').textContent).toBe('manualDrive.decisions.submit');
    fireEvent.click(screen.getByTestId('manual-decide'));
    await waitFor(() => expect(decided).toHaveBeenCalled());
    expect(mocks.decide).toHaveBeenCalledWith({
      team_id: 't1',
      decisions: { R2: { choice: 'requirement', value: '' }, E1: { choice: 'code', value: '' } },
      chapters: { C4: 'delete' },
    });
  });

  it('asks nothing about chapters that go, also with the one around them', async () => {
    const chapter = { source: 'generated', choice: null };
    mocks.questions.mockResolvedValue({
      differences: [difference('R2'), difference('T2:4', { module: 'Events' })],
      chapters: [
        { ...chapter, id: 'C2', level: 1, label: '2 Screen', module: null, choice: 'delete' },
        { ...chapter, id: 'C3', level: 2, label: '2.1 Display', module: difference('R2').module },
        { ...chapter, id: 'C5', level: 1, label: '3 Events', module: 'Events' },
      ],
    });
    wrap(<DecisionDrawer team_id='t1' workbook='w.xlsx' onClose={vi.fn()} onDecided={vi.fn()} />);
    await screen.findByTestId('manual-difference-R2');
    expect(screen.getByTestId('manual-decide').textContent).toContain('submitDraft 1');
  });

  it('shows only what an update brought, and which chapters lost their entries', async () => {
    const decision = { choice: 'code' as const, value: '' };
    mocks.questions.mockResolvedValue({
      ...questions,
      differences: [difference('R2', { isNew: true, suggested: 'omit' }), difference('E1', { decision })],
      emptied: ['3 Events'],
    });
    wrap(<DecisionDrawer team_id='t1' workbook={null} updating onClose={vi.fn()} onDecided={vi.fn()} />);
    await screen.findByTestId('manual-difference-R2');
    expect(screen.queryByTestId('manual-difference-E1')).toBeNull();
    expect(screen.getByTestId('manual-emptied')).toBeTruthy();
    fireEvent.click(screen.getByTestId('manual-decide'));
    await waitFor(() => expect(mocks.decide).toHaveBeenCalled());
    expect(mocks.decide.mock.calls[0][0].decisions).toEqual({ E1: decision });
  });

  it('wants a text for "my own text"', async () => {
    await show();
    fireEvent.click(screen.getByTestId('manual-choice-R2-value'));
    fireEvent.click(screen.getByTestId('manual-decide'));
    expect(mocks.warning).toHaveBeenCalledWith('manualDrive.decisions.valueMissing');
    expect(mocks.decide).not.toHaveBeenCalled();
  });

  it('says what is wrong with an imported workbook', async () => {
    const decided = await show();
    mocks.open.mockResolvedValue(['w.xlsx']);
    mocks.importDecisions.mockRejectedValue(
      new Error('manualRun.workbook\nThe workbook cannot be used\n- R2: no value')
    );
    fireEvent.click(screen.getByTestId('manual-import'));
    await waitFor(() => expect(mocks.error).toHaveBeenCalled());
    expect(mocks.error.mock.calls[0][0].content).toContain('- R2: no value');
    expect(decided).not.toHaveBeenCalled();
  });
});
