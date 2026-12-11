/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Checkbox, Input, Radio, Tag, Tooltip } from '@arco-design/web-react';
import { Check, Close, Down, Drag, Help, Left, Right } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { ITeamQuestionPrompt, ITeamUserQuestion } from '@/common/types/team/teamTypes';
import { hasAnyAnswer, submitsOnClick, toAnswers, togglePick, type QuestionDraft } from './answers';
import type { TeamQuestionContextValue } from './TeamQuestionContext';
import styles from './TeamQuestionCard.module.css';

export type TeamQuestionCardProps = {
  context: TeamQuestionContextValue;
  question: ITeamUserQuestion;
  /** Drag support for the fallback floating shell (not needed when docked inline above SendBox). */
  draggable?: boolean;
  dragging?: boolean;
  onHeaderPointerDown?: (event: React.PointerEvent<HTMLDivElement>) => void;
  onHeaderDoubleClick?: () => void;
};

const isDraftAnswered = (draft: QuestionDraft | undefined): boolean =>
  Boolean(draft && (draft.picked.length > 0 || draft.custom.trim().length > 0));

const NumberedOptionRow: React.FC<{
  index: number;
  label: string;
  description?: string;
  selected: boolean;
}> = ({ index, label, description, selected }) => (
  <span className={styles.optionInner}>
    <span className={classNames(styles.numBadge, selected && styles.numBadgeSelected)}>
      {selected ? <Check size='11' /> : index + 1}
    </span>
    <span className={styles.optionText}>
      <span className={styles.optionLabel}>{label}</span>
      {description ? <span className={styles.optionDesc}>{description}</span> : null}
    </span>
  </span>
);

/**
 * Compact Antigravity-style paged question card.
 * Docked inline right above the SendBox (zero overlap with chat messages) with
 * left/right pagination (`< 1 / N >`) when a member asks multiple questions.
 */
export const TeamQuestionCard: React.FC<TeamQuestionCardProps> = ({
  context,
  question,
  draggable = false,
  dragging = false,
  onHeaderPointerDown,
  onHeaderDoubleClick,
}) => {
  const { t } = useTranslation();
  const [drafts, setDraftsState] = useState<QuestionDraft[]>(() => context.getDrafts(question));
  const [page, setPageState] = useState<number>(() =>
    Math.min(context.getPage(question.id), Math.max(0, question.questions.length - 1))
  );
  const [sending, setSending] = useState(false);

  const total = question.questions.length;
  const multiPage = total > 1;
  const activePage = Math.min(page, Math.max(0, total - 1));
  const activePrompt: ITeamQuestionPrompt | undefined = question.questions[activePage];
  const activeConfirms = activePage === total - 1 ? question.confirm_requirements : undefined;

  const setDrafts = (next: QuestionDraft[]) => {
    setDraftsState(next);
    context.setDrafts(question.id, next);
  };

  const goToPage = (nextPage: number) => {
    const clamped = Math.max(0, Math.min(total - 1, nextPage));
    setPageState(clamped);
    context.setPage(question.id, clamped);
  };

  const { later } = context;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !sending) {
        later(question);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [later, question, sending]);

  const send = async (current: QuestionDraft[]) => {
    if (sending || !hasAnyAnswer(current)) return;
    setSending(true);
    const delivered = await context.answer(question, toAnswers(current));
    if (delivered) {
      context.clearDrafts(question.id);
    } else {
      setSending(false);
    }
  };

  const instant = submitsOnClick(question.questions, drafts);
  const updateDraft = (index: number, change: (draft: QuestionDraft) => QuestionDraft) =>
    drafts.map((draft, i) => (i === index ? change(draft) : draft));

  const speaker = context.nameOf(question.slot_id);
  const answeredCount = drafts.filter(isDraftAnswered).length;

  return (
    <div
      className={styles.card}
      role='region'
      aria-label={t('team.question.dialogTitle', { name: speaker })}
      data-testid='team-question-panel'
    >
      {/* Compact top header */}
      <div
        className={classNames(styles.header, draggable && styles.headerDraggable, dragging && styles.headerDragging)}
        onPointerDown={onHeaderPointerDown}
        onDoubleClick={onHeaderDoubleClick}
        data-testid='team-question-drag-handle'
      >
        {draggable ? (
          <Drag size='13' className='text-t-tertiary shrink-0' />
        ) : (
          <Help size='14' className='text-primary shrink-0' />
        )}
        <div className={styles.headerMain}>
          <span className={styles.speakerTag}>{t('team.question.dialogTitle', { name: speaker })}</span>
          {activePrompt?.header ? <Tag size='small'>{activePrompt.header}</Tag> : null}
          {activePrompt?.multiple ? (
            <span className='text-11px text-t-tertiary'>{t('team.question.multipleHint')}</span>
          ) : null}
        </div>

        {multiPage && (
          <div className={styles.pager} data-testid='team-question-pager'>
            <Tooltip content={t('team.question.prevQuestion')} mini>
              <Button
                size='mini'
                type='text'
                disabled={activePage === 0}
                icon={<Left size='13' />}
                aria-label={t('team.question.prevQuestion')}
                data-testid='team-question-prev'
                onClick={() => goToPage(activePage - 1)}
              />
            </Tooltip>
            <span className={styles.pagerText} data-testid='team-question-page-indicator'>
              {activePage + 1} / {total}
            </span>
            <Tooltip content={t('team.question.nextQuestion')} mini>
              <Button
                size='mini'
                type='text'
                disabled={activePage >= total - 1}
                icon={<Right size='13' />}
                aria-label={t('team.question.nextQuestion')}
                data-testid='team-question-next'
                onClick={() => goToPage(activePage + 1)}
              />
            </Tooltip>
          </div>
        )}

        <Tooltip content={t('team.question.later')} mini>
          <Button
            size='mini'
            type='text'
            disabled={sending}
            icon={<Down size='13' />}
            aria-label={t('team.question.later')}
            data-testid='team-question-later'
            onClick={() => context.later(question)}
          />
        </Tooltip>
        <Button
          size='mini'
          type='text'
          disabled={sending}
          icon={<Close size='13' />}
          aria-label={t('common.close')}
          onClick={() => context.later(question)}
        />
      </div>

      {/* Paged question body — shows 1 compact question page at a time while keeping pages cleanly keyed */}
      <div className={styles.body} data-testid='team-question-dialog'>
        {question.questions.map((prompt, index) => {
          const isCurrent = index === activePage;
          const draft = drafts[index] ?? { picked: [], custom: '' };
          const confirms = index === total - 1 ? question.confirm_requirements : undefined;

          return (
            <div key={index} className={isCurrent ? undefined : 'hidden'} data-testid={`team-question-item-${index}`}>
              <div className='flex items-center flex-wrap gap-6px mb-6px'>
                <span className={styles.questionTitle}>{prompt.question}</span>
                {confirms?.length ? (
                  <Tag size='small' color='green' data-testid='team-question-confirms'>
                    {t('team.question.confirmTag', { keys: confirms.join(', ') })}
                  </Tag>
                ) : null}
              </div>

              {confirms?.length ? <div className={styles.confirmHint}>{t('team.question.confirmHint')}</div> : null}

              {prompt.options.length > 0 &&
                (prompt.multiple ? (
                  <Checkbox.Group
                    className={styles.optionList}
                    value={draft.picked}
                    disabled={sending}
                    onChange={(labels: string[]) => setDrafts(updateDraft(index, (d) => ({ ...d, picked: labels })))}
                  >
                    {prompt.options.map((option, optIdx) => {
                      const selected = draft.picked.includes(option.label);
                      return (
                        <Checkbox
                          key={option.label}
                          className={classNames(styles.optionRow, selected && styles.optionRowSelected)}
                          value={option.label}
                          data-testid={`team-question-option-${index}-${option.label}`}
                        >
                          <NumberedOptionRow
                            index={optIdx}
                            label={option.label}
                            description={option.description}
                            selected={selected}
                          />
                        </Checkbox>
                      );
                    })}
                  </Checkbox.Group>
                ) : (
                  <Radio.Group
                    className={styles.optionList}
                    value={draft.picked[0]}
                    disabled={sending}
                    onChange={(value: string) => {
                      const next = updateDraft(index, (d) => togglePick(prompt, d, value));
                      setDrafts(next);
                      if (instant && next[0].picked.length > 0) {
                        void send(next);
                        return;
                      }
                      // Smoothly flip to the next question page when picking a single-choice answer.
                      if (multiPage && index < total - 1) {
                        goToPage(index + 1);
                      }
                    }}
                  >
                    {prompt.options.map((option, optIdx) => {
                      const selected = draft.picked[0] === option.label;
                      return (
                        <Radio
                          key={option.label}
                          className={classNames(styles.optionRow, selected && styles.optionRowSelected)}
                          value={option.label}
                          data-testid={`team-question-option-${index}-${option.label}`}
                        >
                          <NumberedOptionRow
                            index={optIdx}
                            label={option.label}
                            description={option.description}
                            selected={selected}
                          />
                        </Radio>
                      );
                    })}
                  </Radio.Group>
                ))}

              {instant && prompt.options.length > 0 ? (
                <div className='mt-2px px-10px text-11px text-t-tertiary'>{t('team.question.clickHint')}</div>
              ) : null}

              <div className={styles.otherRow}>
                <span className={classNames(styles.numBadge, draft.custom.trim() && styles.numBadgeSelected)}>
                  {prompt.options.length + 1}
                </span>
                <div className={styles.otherInputWrap}>
                  <Input.TextArea
                    value={draft.custom}
                    disabled={sending}
                    autoSize={{ minRows: 1, maxRows: 3 }}
                    placeholder={t('team.question.customPlaceholder')}
                    onChange={(text) => setDrafts(updateDraft(index, (d) => ({ ...d, custom: text })))}
                    onKeyDown={(event) => {
                      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                        event.preventDefault();
                        void send(drafts);
                      }
                    }}
                    data-testid={`team-question-custom-${index}`}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Slim footer: step jump pills on left, Skip + Submit on right */}
      <div className={styles.footer}>
        <div className={styles.dots}>
          {multiPage &&
            question.questions.map((prompt, index) => {
              const answered = isDraftAnswered(drafts[index]);
              const isCurrent = index === activePage;
              return (
                <Tooltip key={index} content={prompt.header || prompt.question} mini>
                  <Button
                    size='mini'
                    type={isCurrent ? 'primary' : answered ? 'secondary' : 'text'}
                    className={styles.dotBtn}
                    data-testid={`team-question-step-${index}`}
                    onClick={() => goToPage(index)}
                  >
                    {answered && !isCurrent ? <Check size='11' /> : index + 1}
                  </Button>
                </Tooltip>
              );
            })}
          {!multiPage && activeConfirms?.length ? (
            <span className='text-11px text-t-tertiary'>
              {t('team.question.confirmTag', { keys: activeConfirms.join(', ') })}
            </span>
          ) : null}
        </div>

        <div className='flex items-center gap-6px'>
          <Button
            size='small'
            type='text'
            disabled={sending}
            onClick={() => {
              setSending(true);
              void context.dismiss(question).then((done) => {
                if (done) context.clearDrafts(question.id);
                else setSending(false);
              });
            }}
            data-testid='team-question-dismiss'
          >
            {t('team.question.dismiss')}
          </Button>
          <Button
            size='small'
            type='primary'
            loading={sending}
            disabled={!hasAnyAnswer(drafts)}
            onClick={() => void send(drafts)}
            data-testid='team-question-submit'
          >
            {multiPage && answeredCount > 0
              ? `${t('team.question.submit')} (${answeredCount}/${total})`
              : t('team.question.submit')}
          </Button>
        </div>
      </div>
    </div>
  );
};
