/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next, { type TFunction } from 'i18next';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import zhTeam from '@/renderer/services/i18n/locales/zh-CN/team.json';
import zhTodo from '@/renderer/services/i18n/locales/zh-CN/todo.json';

let zh: TFunction;

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => zh(key, options),
    i18n: { language: 'zh-CN' },
  }),
}));

import HandoffProgressTag from '@/renderer/pages/todo/workbench/HandoffProgressTag';

beforeAll(async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: 'zh-CN',
    resources: { 'zh-CN': { translation: { team: zhTeam, todo: zhTodo } } },
    interpolation: { escapeValue: false },
  });
  zh = instance.t.bind(instance) as TFunction;
});

afterEach(cleanup);

describe('HandoffProgressTag', () => {
  it('renders requirement stage and task progress, omitting tasks when total is 0', () => {
    const { rerender } = render(
      <HandoffProgressTag
        progress={{ kind: 'requirement', key: 'R3', title: '日冻结补冻', stage: 'implement', done: 2, total: 5 }}
      />
    );
    const tag = screen.getByTestId('handoff-progress-tag');
    expect(tag.textContent).toBe('R3 · 实施 · 任务 2/5');
    expect(tag.dataset.tone).toBe('active');
    expect(tag.querySelector('.arco-tag-orange')).toBeNull();

    rerender(
      <HandoffProgressTag
        progress={{ kind: 'requirement', key: 'R3', title: '日冻结补冻', stage: 'evaluate', done: 0, total: 0 }}
      />
    );
    expect(screen.getByTestId('handoff-progress-tag').textContent).toBe('R3 · 评估');

    rerender(
      <HandoffProgressTag
        progress={{ kind: 'requirement', key: 'R3', title: '日冻结补冻', stage: 'done', done: 5, total: 5 }}
      />
    );
    expect(screen.getByTestId('handoff-progress-tag').textContent).toBe('R3 · 已完成 · 任务 5/5');
    expect(screen.getByTestId('handoff-progress-tag').dataset.tone).toBe('done');
  });

  it('uses warning styling and action-needed wording for confirm, accept and question', () => {
    const { rerender } = render(
      <HandoffProgressTag
        progress={{ kind: 'requirement', key: 'R3', title: '日冻结补冻', stage: 'confirm', done: 0, total: 0 }}
      />
    );
    expect(screen.getByTestId('handoff-progress-tag').textContent).toBe('R3 · 等你确认需求');
    expect(screen.getByTestId('handoff-progress-tag').dataset.tone).toBe('warning');
    expect(screen.getByTestId('handoff-progress-tag').querySelector('.arco-tag-orange')).not.toBeNull();

    rerender(
      <HandoffProgressTag
        progress={{ kind: 'requirement', key: 'R3', title: '日冻结补冻', stage: 'accept', done: 2, total: 2 }}
      />
    );
    expect(screen.getByTestId('handoff-progress-tag').textContent).toBe('R3 · 等你验收 · 任务 2/2');
    expect(screen.getByTestId('handoff-progress-tag').dataset.tone).toBe('warning');
    expect(screen.getByTestId('handoff-progress-tag').querySelector('.arco-tag-orange')).not.toBeNull();

    rerender(<HandoffProgressTag progress={{ kind: 'question', count: 2 }} />);
    expect(screen.getByTestId('handoff-progress-tag').textContent).toBe('组长在等你回答 2 个问题');
    expect(screen.getByTestId('handoff-progress-tag').dataset.tone).toBe('warning');
    expect(screen.getByTestId('handoff-progress-tag').querySelector('.arco-tag-orange')).not.toBeNull();
  });

  it('renders waitingLead and missing states', () => {
    const { rerender } = render(<HandoffProgressTag progress={{ kind: 'waitingLead' }} />);
    expect(screen.getByTestId('handoff-progress-tag').textContent).toBe('已发给组长，等组长接手');
    expect(screen.getByTestId('handoff-progress-tag').dataset.tone).toBe('muted');

    rerender(<HandoffProgressTag progress={{ kind: 'missing', key: 'R7' }} />);
    expect(screen.getByTestId('handoff-progress-tag').textContent).toBe('团队看板上没有 R7');
    expect(screen.getByTestId('handoff-progress-tag').dataset.tone).toBe('muted');
  });

  it('calls onOpen on click without bubbling to parent click handlers', () => {
    const onOpen = vi.fn();
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <HandoffProgressTag
          progress={{ kind: 'requirement', key: 'R3', title: '日冻结补冻', stage: 'implement', done: 1, total: 3 }}
          onOpen={onOpen}
        />
      </div>
    );

    fireEvent.click(screen.getByTestId('handoff-progress-tag'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onParentClick).not.toHaveBeenCalled();
  });
});
