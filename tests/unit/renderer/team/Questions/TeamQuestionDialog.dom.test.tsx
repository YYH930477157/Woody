/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ITeamQuestionChangedEvent, ITeamUserQuestion } from '@/common/types/team/teamTypes';

const h = vi.hoisted(() => ({
  questionHandlers: [] as Array<(e: ITeamQuestionChangedEvent) => void>,
  listQuestions: vi.fn(),
  answerQuestion: vi.fn(),
  dismissQuestion: vi.fn(),
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    team: {
      listQuestions: { invoke: h.listQuestions },
      answerQuestion: { invoke: h.answerQuestion },
      dismissQuestion: { invoke: h.dismissQuestion },
      questionChanged: {
        on: (fn: (e: ITeamQuestionChangedEvent) => void) => {
          h.questionHandlers.push(fn);
          return () => {};
        },
      },
    },
    realtime: { reconnected: { on: () => () => {} } },
  },
}));

// The app installs Arco's React 19 adapter in main.tsx; tests do not, so only
// the global toast API is stubbed while the real components stay.
vi.mock('@arco-design/web-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@arco-design/web-react')>()),
  Message: h.toast,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options?.name ? `${key}:${String(options.name)}` : key),
  }),
}));

import { TeamQuestionProvider } from '@/renderer/pages/team/questions/TeamQuestionContext';
import TeamQuestionDialog from '@/renderer/pages/team/questions/TeamQuestionDialog';
import PendingQuestionBar from '@/renderer/pages/team/questions/PendingQuestionBar';

const question = (over: Partial<ITeamUserQuestion> = {}): ITeamUserQuestion => ({
  id: 'q1',
  team_id: 't1',
  slot_id: 'lead-1',
  conversation_id: 'c1',
  questions: [{ question: 'Which database?', options: [{ label: 'SQLite' }, { label: 'Postgres' }] }],
  created_at: 1,
  ...over,
});

const nameOf = (slotId: string) => (slotId === 'lead-1' ? 'Lead' : slotId);

const renderDialog = () =>
  render(
    <TeamQuestionProvider team_id='t1' nameOf={nameOf}>
      <TeamQuestionDialog />
      <PendingQuestionBar slot_id='lead-1' />
    </TeamQuestionProvider>
  );

beforeEach(() => {
  h.questionHandlers.length = 0;
  h.listQuestions.mockReset().mockResolvedValue([question()]);
  h.answerQuestion.mockReset().mockResolvedValue(undefined);
  h.dismissQuestion.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('TeamQuestionDialog', () => {
  it('opens by itself for a pending question and names who asks', async () => {
    renderDialog();
    expect(await screen.findByText('team.question.dialogTitle:Lead')).toBeInTheDocument();
    expect(screen.getByText('Which database?')).toBeInTheDocument();
  });

  it('marks the last question as the confirmation of the listed requirements', async () => {
    h.listQuestions.mockResolvedValue([
      question({
        questions: [
          { question: 'Which database?', options: [{ label: 'SQLite' }, { label: 'Postgres' }] },
          { question: 'Is this understanding right?', options: [{ label: 'Confirmed, go ahead' }] },
        ],
        confirm_requirements: ['R1', 'R2'],
      }),
    ]);
    renderDialog();
    const tags = await screen.findAllByTestId('team-question-confirms');
    expect(tags).toHaveLength(1);
    expect(screen.getByTestId('team-question-item-1')).toContainElement(tags[0]);
    expect(screen.getByTestId('team-question-item-1')).toHaveTextContent('team.question.confirmHint');
    expect(screen.getByTestId('team-question-item-0')).not.toHaveTextContent('team.question.confirmHint');
  });

  it('sends a single-choice answer as soon as an option is clicked', async () => {
    renderDialog();
    fireEvent.click(await screen.findByText('Postgres'));
    await waitFor(() =>
      expect(h.answerQuestion).toHaveBeenCalledWith({ team_id: 't1', question_id: 'q1', answers: [['Postgres']] })
    );
    await waitFor(() => expect(screen.queryByText('Which database?')).not.toBeInTheDocument());
  });

  it('waits for Send when there are several questions, and adds typed text to the answer', async () => {
    h.listQuestions.mockResolvedValue([
      question({
        questions: [
          { question: 'Which database?', options: [{ label: 'SQLite' }] },
          { question: 'Anything else?', options: [] },
        ],
      }),
    ]);
    renderDialog();
    fireEvent.click(await screen.findByText('SQLite'));
    expect(h.answerQuestion).not.toHaveBeenCalled();
    fireEvent.change(
      screen.getByTestId('team-question-custom-1').querySelector('textarea') ??
        screen.getByTestId('team-question-custom-1'),
      {
        target: { value: 'Keep it local' },
      }
    );
    fireEvent.click(screen.getByTestId('team-question-submit'));
    await waitFor(() =>
      expect(h.answerQuestion).toHaveBeenCalledWith({
        team_id: 't1',
        question_id: 'q1',
        answers: [['SQLite'], ['Keep it local']],
      })
    );
  });

  it('keeps the dialog open and reports it when the answer does not arrive', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.answerQuestion.mockRejectedValue(new Error('offline'));
    renderDialog();
    fireEvent.click(await screen.findByText('SQLite'));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith('team.question.answerFailed'));
    expect(screen.getByText('Which database?')).toBeInTheDocument();
  });

  it('hides on "answer later" and comes back from the bar above the send box', async () => {
    renderDialog();
    fireEvent.click(await screen.findByTestId('team-question-later'));
    await waitFor(() => expect(screen.queryByText('Which database?')).not.toBeInTheDocument());
    expect(h.answerQuestion).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('team-pending-question-open'));
    expect(await screen.findByText('Which database?')).toBeInTheDocument();
  });

  it('renders inline above the send box without a duplicate overlay and preserves drafts and page across collapse', async () => {
    h.listQuestions.mockResolvedValue([
      question({
        questions: [
          { question: 'Template?', options: [{ label: '9 sections' }, { label: '7 sections' }] },
          { question: 'Notes?', options: [] },
        ],
      }),
    ]);
    renderDialog();

    const panels = await screen.findAllByTestId('team-question-panel');
    expect(panels).toHaveLength(1);
    expect(screen.getByTestId('team-pending-question-bar')).toContainElement(panels[0]);
    expect(screen.getByTestId('team-question-page-indicator')).toHaveTextContent('1 / 2');
    expect(screen.getByTestId('team-question-item-0')).not.toHaveClass('hidden');
    expect(screen.getByTestId('team-question-item-1')).toHaveClass('hidden');

    // Picking a single-choice answer in a multi-question set auto-advances to page 2.
    fireEvent.click(screen.getByText('9 sections'));
    expect(screen.getByTestId('team-question-page-indicator')).toHaveTextContent('2 / 2');
    expect(screen.getByTestId('team-question-item-1')).not.toHaveClass('hidden');

    const textarea =
      screen.getByTestId('team-question-custom-1').querySelector('textarea') ??
      screen.getByTestId('team-question-custom-1');
    fireEvent.change(textarea, { target: { value: 'Keep section 8 short' } });

    fireEvent.click(screen.getByTestId('team-question-later'));
    await waitFor(() => expect(screen.queryByTestId('team-question-panel')).not.toBeInTheDocument());

    fireEvent.click(screen.getByTestId('team-pending-question-open'));
    expect(await screen.findByTestId('team-question-page-indicator')).toHaveTextContent('2 / 2');
    const reopenedEl = screen.getByTestId('team-question-custom-1');
    const reopenedTextarea = reopenedEl.querySelector('textarea') ?? reopenedEl;
    expect(reopenedTextarea).toHaveValue('Keep section 8 short');

    fireEvent.click(screen.getByTestId('team-question-submit'));
    await waitFor(() =>
      expect(h.answerQuestion).toHaveBeenCalledWith({
        team_id: 't1',
        question_id: 'q1',
        answers: [['9 sections'], ['Keep section 8 short']],
      })
    );
  });

  it('supports left/right pagination and step jumps across multiple questions', async () => {
    h.listQuestions.mockResolvedValue([
      question({
        questions: [
          { question: 'First?', header: 'Step 1', options: [{ label: 'A' }] },
          { question: 'Second?', header: 'Step 2', options: [{ label: 'B' }] },
          { question: 'Third?', header: 'Step 3', options: [{ label: 'C' }] },
        ],
      }),
    ]);
    renderDialog();

    expect(await screen.findByTestId('team-question-page-indicator')).toHaveTextContent('1 / 3');
    expect(screen.getByTestId('team-question-prev')).toBeDisabled();
    expect(screen.getByTestId('team-question-next')).not.toBeDisabled();

    fireEvent.click(screen.getByTestId('team-question-next'));
    expect(screen.getByTestId('team-question-page-indicator')).toHaveTextContent('2 / 3');
    expect(screen.getByTestId('team-question-item-1')).not.toHaveClass('hidden');
    expect(screen.getByTestId('team-question-item-0')).toHaveClass('hidden');

    fireEvent.click(screen.getByTestId('team-question-step-2'));
    expect(screen.getByTestId('team-question-page-indicator')).toHaveTextContent('3 / 3');
    expect(screen.getByTestId('team-question-next')).toBeDisabled();

    fireEvent.click(screen.getByTestId('team-question-prev'));
    expect(screen.getByTestId('team-question-page-indicator')).toHaveTextContent('2 / 3');
  });

  it('falls back to the floating card when the asking member chat is not active', async () => {
    render(
      <TeamQuestionProvider team_id='t1' nameOf={nameOf}>
        <TeamQuestionDialog />
        <PendingQuestionBar slot_id='lead-1' active={false} />
      </TeamQuestionProvider>
    );

    const panels = await screen.findAllByTestId('team-question-panel');
    expect(panels).toHaveLength(1);
    expect(screen.getByTestId('team-pending-question-bar')).not.toContainElement(panels[0]);
  });

  it('tells the member the user chose not to answer', async () => {
    renderDialog();
    fireEvent.click(await screen.findByTestId('team-question-dismiss'));
    await waitFor(() => expect(h.dismissQuestion).toHaveBeenCalledWith({ team_id: 't1', question_id: 'q1' }));
    await waitFor(() => expect(screen.queryByTestId('team-pending-question-bar')).not.toBeInTheDocument());
  });

  it('closes with a notice when the member withdraws the question', async () => {
    renderDialog();
    await screen.findByText('Which database?');
    act(() => h.questionHandlers.forEach((fn) => fn({ team_id: 't1', question: question(), change: 'cancelled' })));
    await waitFor(() => expect(screen.queryByText('Which database?')).not.toBeInTheDocument());
    expect(h.toast.info).toHaveBeenCalledWith('team.question.cancelled:Lead');
  });

  it('shows a question asked while the page is open', async () => {
    h.listQuestions.mockResolvedValue([]);
    renderDialog();
    await waitFor(() => expect(h.listQuestions).toHaveBeenCalled());
    expect(screen.queryByTestId('team-question-dialog')).not.toBeInTheDocument();
    act(() =>
      h.questionHandlers.forEach((fn) => fn({ team_id: 't1', question: question({ id: 'q2' }), change: 'asked' }))
    );
    expect(await screen.findByText('Which database?')).toBeInTheDocument();
  });
});
