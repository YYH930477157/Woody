/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */
import { describe, expect, it } from 'vitest';
import type { ITeamQuestionPrompt } from '@/common/types/team/teamTypes';
import {
  emptyDraft,
  hasAnyAnswer,
  submitsOnClick,
  toAnswers,
  togglePick,
} from '@/renderer/pages/team/questions/answers';

const single: ITeamQuestionPrompt = { question: 'Which?', options: [{ label: 'A' }, { label: 'B' }] };
const multi: ITeamQuestionPrompt = { ...single, multiple: true };

describe('togglePick', () => {
  it('replaces the pick of a single-choice question and clears it on a second click', () => {
    const picked = togglePick(single, togglePick(single, emptyDraft(), 'A'), 'B');
    expect(picked.picked).toEqual(['B']);
    expect(togglePick(single, picked, 'B').picked).toEqual([]);
  });

  it('adds and removes picks of a multi-choice question', () => {
    const both = togglePick(multi, togglePick(multi, emptyDraft(), 'A'), 'B');
    expect(both.picked).toEqual(['A', 'B']);
    expect(togglePick(multi, both, 'A').picked).toEqual(['B']);
  });
});

describe('toAnswers', () => {
  it('appends trimmed typed text after the picks and leaves unanswered questions empty', () => {
    expect(toAnswers([{ picked: ['A'], custom: '  and B  ' }, emptyDraft()])).toEqual([['A', 'and B'], []]);
  });

  it('treats whitespace-only text as no answer', () => {
    expect(hasAnyAnswer([{ picked: [], custom: '   ' }])).toBe(false);
    expect(hasAnyAnswer([emptyDraft(), { picked: [], custom: 'x' }])).toBe(true);
  });
});

describe('submitsOnClick', () => {
  it('sends on click only for one single-choice question with nothing typed', () => {
    expect(submitsOnClick([single], [emptyDraft()])).toBe(true);
    expect(submitsOnClick([single], [{ picked: [], custom: 'typed' }])).toBe(false);
    expect(submitsOnClick([multi], [emptyDraft()])).toBe(false);
    expect(submitsOnClick([single, single], [emptyDraft(), emptyDraft()])).toBe(false);
  });
});
