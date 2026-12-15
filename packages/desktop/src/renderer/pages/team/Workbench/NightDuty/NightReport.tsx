/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Input, Message, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { NightBlocker, NightDutyRecord, NightRequirement } from '@/common/types/todo/nightDuty';
import { duration, nightError, openQuestions, refusals } from './nightModel';

const K = 'team.workbench.night.report';

const OUTCOME_COLOR: Record<NightRequirement['outcome'], string> = {
  done: 'green',
  blocked: 'orange',
  unfinished: 'gray',
};

const clock = (time: number, locale: string) =>
  new Date(time).toLocaleString(locale, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function Section({ title, testId, children }: { title: React.ReactNode; testId: string; children: React.ReactNode }) {
  return (
    <section className='flex flex-col gap-6px' data-testid={testId}>
      <div className='text-13px font-600 text-t-primary'>{title}</div>
      {children}
    </section>
  );
}

function RequirementLine({ item }: { item: NightRequirement }) {
  const { t } = useTranslation();
  const commitError = item.commit_error
    ? ['noChanges', 'noFiles', 'sharedWithUnfinished', 'changedAfterReport', 'deleted'].includes(item.commit_error)
      ? t(`${K}.commitError.${item.commit_error}`)
      : t(`${K}.commitError.other`, { message: item.commit_error })
    : null;
  return (
    <div className='flex flex-col gap-4px px-10px py-8px rd-8px bg-fill-1' data-testid='night-requirement'>
      <div className='flex items-center gap-8px min-w-0'>
        <Tag size='small' color={OUTCOME_COLOR[item.outcome]} className='shrink-0'>
          {t(`${K}.outcome.${item.outcome}`)}
        </Tag>
        <span className='shrink-0 text-12px text-t-tertiary'>{item.key}</span>
        <span className='flex-1 min-w-0 truncate text-13px text-t-primary' title={item.title}>
          {item.title || item.key}
        </span>
        {item.outcome !== 'done' && (
          <span className='shrink-0 text-12px text-t-tertiary'>
            {t(`${K}.stage.${item.stage}`, { defaultValue: item.stage })}
          </span>
        )}
      </div>
      {item.commit && (
        <div className='text-12px text-t-secondary truncate' data-testid='night-commit'>
          {t(`${K}.commit`, { sha: item.commit.sha.slice(0, 8) })} · {item.commit.subject}
        </div>
      )}
      {commitError && <div className='text-12px text-warning'>{commitError}</div>}
      {item.verdict && (
        <div className='text-12px text-t-secondary'>
          {t(`${K}.verdict.${item.verdict}`, { defaultValue: item.verdict })}
        </div>
      )}
      {item.summaries.length > 0 && <div className='text-12px text-t-secondary'>{item.summaries.at(-1)}</div>}
      {item.evidence.length > 0 && (
        <div className='text-12px text-t-tertiary'>
          {t(`${K}.evidence`)}
          {item.evidence.map((line, index) => (
            <div key={index} className='ps-8px truncate' title={line}>
              · {line}
            </div>
          ))}
        </div>
      )}
      {item.concerns.length > 0 && (
        <div className='text-12px text-warning'>
          {t(`${K}.concerns`)}
          {item.concerns.map((line, index) => (
            <div key={index} className='ps-8px'>
              · {line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function QuestionLine({
  record,
  blocker,
  onChange,
}: {
  record: NightDutyRecord;
  blocker: NightBlocker;
  onChange: (record: NightDutyRecord) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const member = blocker.member || t(`${K}.unknownMember`);
  const send = async () => {
    setSending(true);
    try {
      const next = await ipcBridge.workbench.night.answer.invoke({
        team_id: record.team_id,
        record_id: record.id,
        blocker_id: blocker.id,
        answer: text,
      });
      Message.success(t(`${K}.sent`, { member }));
      setText('');
      onChange(next);
    } catch (error) {
      Message.error(nightError(t, error));
    } finally {
      setSending(false);
    }
  };
  const questions = blocker.questions?.length ? blocker.questions : [{ question: blocker.detail }];
  return (
    <div className='flex flex-col gap-6px px-10px py-8px rd-8px bg-fill-1' data-testid='night-question'>
      <div className='text-12px text-t-tertiary'>{member}</div>
      {questions.map((question, index) => (
        <div key={index} className='flex flex-col gap-4px'>
          <div className='text-13px text-t-primary whitespace-pre-wrap'>{question.question}</div>
          {question.options && question.options.length > 0 && (
            <div className='flex flex-wrap gap-4px'>
              {question.options.map((option) => (
                <Tag
                  key={option.label}
                  size='small'
                  checkable
                  checked={text.includes(option.label)}
                  title={option.description}
                  onCheck={() =>
                    setText((current) =>
                      current ? `${current}${t('team.workbench.listSeparator')}${option.label}` : option.label
                    )
                  }
                >
                  {option.label}
                </Tag>
              ))}
            </div>
          )}
        </div>
      ))}
      {blocker.answered_at ? (
        <div className='text-12px text-success'>{t(`${K}.answered`, { answer: blocker.answer })}</div>
      ) : (
        <div className='flex items-end gap-6px'>
          <Input.TextArea
            value={text}
            onChange={setText}
            autoSize={{ minRows: 1, maxRows: 4 }}
            placeholder={t(`${K}.answerPlaceholder`, { member })}
            data-testid='night-answer-input'
          />
          <Button
            size='small'
            type='primary'
            loading={sending}
            disabled={!text.trim()}
            data-testid='night-answer-send'
            onClick={() => void send()}
          >
            {t(`${K}.send`)}
          </Button>
        </div>
      )}
    </div>
  );
}

/** A night's report: running progress, or the morning report of a finished night. */
export default function NightReport({
  record,
  onChange,
  onOpenTeam,
}: {
  record: NightDutyRecord;
  onChange: (record: NightDutyRecord) => void;
  onOpenTeam: () => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n?.language || 'en-US';
  const running = record.status === 'running';
  const left = duration(Date.now(), record.until);
  const questions = record.blockers.filter((blocker) => blocker.kind === 'question');
  const refused = refusals(record);
  const waiting = openQuestions(record).length;

  return (
    <div className='flex flex-col gap-14px' data-testid='night-report'>
      <div className='flex flex-col gap-2px'>
        <div className='text-13px text-t-primary'>
          {running
            ? t(`${K}.running`, { until: record.until_label, hours: left.hours, minutes: left.minutes })
            : t(`${K}.ended`, {
                from: clock(record.started_at, locale),
                to: clock(record.ended_at ?? record.until, locale),
                by: t(`${K}.endedBy.${record.ended_by ?? 'time'}`),
              })}
        </div>
        <div className='text-12px text-t-tertiary'>{t(`${K}.branch`, { branch: record.branch })}</div>
      </div>

      <Section title={t(`${K}.requirements`, { count: record.keys.length })} testId='night-requirements'>
        {record.requirements.length === 0 ? (
          <div className='text-12px text-t-tertiary'>{t(`${K}.empty`)}</div>
        ) : (
          record.requirements.map((item) => <RequirementLine key={item.key} item={item} />)
        )}
      </Section>

      {questions.length > 0 && (
        <Section title={t(`${K}.questions`, { count: waiting })} testId='night-questions'>
          {questions.map((blocker) => (
            <QuestionLine key={blocker.id} record={record} blocker={blocker} onChange={onChange} />
          ))}
        </Section>
      )}

      {refused.length > 0 && (
        <Section title={t(`${K}.refusals`, { count: refused.length })} testId='night-refusals'>
          {refused.map((blocker) => (
            <div key={blocker.id} className='flex flex-col gap-2px px-10px py-6px rd-8px bg-fill-1 text-12px'>
              <div className='flex items-center gap-6px text-t-tertiary'>
                <span>{blocker.member || t(`${K}.unknownMember`)}</span>
                <span>{t(`${K}.refusalKind.${blocker.kind}`)}</span>
                {blocker.count > 1 && <span>{t(`${K}.times`, { count: blocker.count })}</span>}
              </div>
              <div className='font-mono text-t-primary break-all'>{blocker.detail}</div>
            </div>
          ))}
        </Section>
      )}

      {!running && record.uncommitted.length > 0 && (
        <Section title={t(`${K}.uncommitted`, { count: record.uncommitted.length })} testId='night-uncommitted'>
          <div className='text-12px font-mono text-t-secondary break-all'>
            {record.uncommitted.map((file) => (
              <div key={file}>{file}</div>
            ))}
          </div>
        </Section>
      )}

      {record.problems.length > 0 && (
        <Section title={t(`${K}.problems`)} testId='night-problems'>
          {record.problems.map((problem, index) => (
            <div key={index} className='text-12px text-danger break-all'>
              {problem}
            </div>
          ))}
        </Section>
      )}

      {!running && (
        <Button type='primary' data-testid='night-review' onClick={onOpenTeam}>
          {t(`${K}.review`)}
        </Button>
      )}
    </div>
  );
}
