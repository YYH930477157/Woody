/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Checkbox, Input, Modal, Radio, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { ITeamQuestionPrompt, ITeamUserQuestion } from '@/common/types/team/teamTypes';
// Same option-row look as the inline question card other agents use.
import own from '@/renderer/pages/conversation/Messages/MessageQuestion.module.css';
import { emptyDraft, hasAnyAnswer, submitsOnClick, toAnswers, togglePick, type QuestionDraft } from './answers';
import { useTeamQuestionContext, type TeamQuestionContextValue } from './TeamQuestionContext';

const OptionText: React.FC<{ label: string; description?: string }> = ({ label, description }) => (
  <span className={own.optionText}>
    <span className={own.optionLabel}>{label}</span>
    {description ? <span className={own.optionDesc}>{description}</span> : null}
  </span>
);

const QuestionBlock: React.FC<{
  prompt: ITeamQuestionPrompt;
  index: number;
  draft: QuestionDraft;
  disabled: boolean;
  instant: boolean;
  /** Requirements this question confirms (only on the last question of a confirmation). */
  confirms?: string[];
  onPick: (label: string) => void;
  onPickMany: (labels: string[]) => void;
  onCustom: (text: string) => void;
  onSubmitShortcut: () => void;
}> = ({ prompt, index, draft, disabled, instant, confirms, onPick, onPickMany, onCustom, onSubmitShortcut }) => {
  const { t } = useTranslation();
  return (
    <div className={own.questionBlock} data-testid={`team-question-item-${index}`}>
      <div className='flex items-center gap-6px mb-4px'>
        {prompt.header ? <Tag size='small'>{prompt.header}</Tag> : null}
        {confirms?.length ? (
          <Tag size='small' color='green' data-testid='team-question-confirms'>
            {t('team.question.confirmTag', { keys: confirms.join(', ') })}
          </Tag>
        ) : null}
        {prompt.multiple ? <span className='text-12px text-t-secondary'>{t('team.question.multipleHint')}</span> : null}
      </div>
      <div className={own.question}>{prompt.question}</div>
      {confirms?.length ? (
        <div className='mb-4px text-12px text-t-secondary'>{t('team.question.confirmHint')}</div>
      ) : null}
      {prompt.options.length > 0 &&
        (prompt.multiple ? (
          <Checkbox.Group
            className={own.optionList}
            value={draft.picked}
            disabled={disabled}
            onChange={(labels: string[]) => onPickMany(labels)}
          >
            {prompt.options.map((option) => (
              <Checkbox
                key={option.label}
                className={own.optionRow}
                value={option.label}
                data-testid={`team-question-option-${index}-${option.label}`}
              >
                <OptionText label={option.label} description={option.description} />
              </Checkbox>
            ))}
          </Checkbox.Group>
        ) : (
          <Radio.Group
            className={own.optionList}
            value={draft.picked[0]}
            disabled={disabled}
            onChange={(value: string) => onPick(value)}
          >
            {prompt.options.map((option) => (
              <Radio
                key={option.label}
                className={own.optionRow}
                value={option.label}
                data-testid={`team-question-option-${index}-${option.label}`}
              >
                <OptionText label={option.label} description={option.description} />
              </Radio>
            ))}
          </Radio.Group>
        ))}
      {instant && prompt.options.length > 0 ? (
        <div className='mt-4px text-12px text-t-secondary'>{t('team.question.clickHint')}</div>
      ) : null}
      <div className='mt-8px'>
        <div className='mb-4px text-12px text-t-secondary'>{t('team.question.customLabel')}</div>
        <Input.TextArea
          value={draft.custom}
          disabled={disabled}
          autoSize={{ minRows: 1, maxRows: 6 }}
          placeholder={t('team.question.customPlaceholder')}
          onChange={onCustom}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
              event.preventDefault();
              onSubmitShortcut();
            }
          }}
          data-testid={`team-question-custom-${index}`}
        />
      </div>
    </div>
  );
};

const QuestionDialogBody: React.FC<{ context: TeamQuestionContextValue; shown: ITeamUserQuestion }> = ({
  context,
  shown,
}) => {
  const { t } = useTranslation();
  const [drafts, setDrafts] = useState<QuestionDraft[]>(() => shown.questions.map(emptyDraft));
  const [sending, setSending] = useState(false);

  const send = async (current: QuestionDraft[]) => {
    if (sending || !hasAnyAnswer(current)) return;
    setSending(true);
    const delivered = await context.answer(shown, toAnswers(current));
    if (!delivered) setSending(false);
  };
  const instant = submitsOnClick(shown.questions, drafts);
  const update = (index: number, change: (draft: QuestionDraft) => QuestionDraft) =>
    drafts.map((draft, i) => (i === index ? change(draft) : draft));

  return (
    <Modal
      visible
      title={t('team.question.dialogTitle', { name: context.nameOf(shown.slot_id) })}
      style={{ width: 560 }}
      maskClosable={false}
      onCancel={() => context.later(shown)}
      footer={
        <div className='flex items-center justify-end gap-8px'>
          <Button disabled={sending} onClick={() => context.later(shown)} data-testid='team-question-later'>
            {t('team.question.later')}
          </Button>
          <Button
            disabled={sending}
            onClick={() => {
              setSending(true);
              void context.dismiss(shown).then((done) => {
                if (!done) setSending(false);
              });
            }}
            data-testid='team-question-dismiss'
          >
            {t('team.question.dismiss')}
          </Button>
          <Button
            type='primary'
            loading={sending}
            disabled={!hasAnyAnswer(drafts)}
            onClick={() => void send(drafts)}
            data-testid='team-question-submit'
          >
            {t('team.question.submit')}
          </Button>
        </div>
      }
    >
      <div className='max-h-60vh overflow-y-auto pe-4px' data-testid='team-question-dialog'>
        {shown.questions.map((prompt, index) => (
          <QuestionBlock
            key={index}
            prompt={prompt}
            index={index}
            draft={drafts[index]}
            disabled={sending}
            instant={instant}
            confirms={index === shown.questions.length - 1 ? shown.confirm_requirements : undefined}
            onPick={(label) => {
              const next = update(index, (draft) => togglePick(prompt, draft, label));
              setDrafts(next);
              if (instant && next[0].picked.length > 0) void send(next);
            }}
            onPickMany={(labels) => setDrafts(update(index, (draft) => ({ ...draft, picked: labels })))}
            onCustom={(text) => setDrafts(update(index, (draft) => ({ ...draft, custom: text })))}
            onSubmitShortcut={() => void send(drafts)}
          />
        ))}
      </div>
    </Modal>
  );
};

/**
 * Pops up when a team member (the lead) asks the user something. Options are
 * clicked, and every question also takes a typed answer. "Answer later" only
 * closes the dialog; the member keeps waiting until the user answers or
 * chooses not to.
 */
const TeamQuestionDialog: React.FC = () => {
  const context = useTeamQuestionContext();
  const shown = context?.shown;
  if (!context || !shown) return null;
  // Keyed so each new question set starts from a blank draft.
  return <QuestionDialogBody key={shown.id} context={context} shown={shown} />;
};

export default TeamQuestionDialog;
