/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Empty, Input, Message, Modal, Tag } from '@arco-design/web-react';
import { Close } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { TeamRequirementDecision } from '@/common/types/team/orchestration';
import type { ITeamTaskItem, ITeamUserQuestion } from '@/common/types/team/teamTypes';
import type { GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import { formatActivityTime } from '../../activityTime';
import FileDiffList from './FileDiffList';
import { StageIcon } from './OverviewBoard';
import { formatReviewNote } from './diffNotes';
import type { OverviewCard } from './overviewModel';
import styles from './TeamOverview.module.css';
import { useDiffNotes } from './useDiffNotes';

type Props = {
  teamId: string;
  card?: OverviewCard;
  nameOf: (slotId: string) => string;
  isVerifier: (slotId: string) => boolean;
  /** Without a verifier on the team there is no check step to wait for. */
  hasVerifier: boolean;
  gitScope?: GitWorkbenchScope;
  onOpenMember: (slotId: string) => void;
  onOpenQuestion?: (question: ITeamUserQuestion) => void;
  onClose?: () => void;
};

type VerdictKey = 'passed' | 'concerns' | 'changes_requested' | 'blocked' | 'none';

const VERDICT_TEXT: Record<VerdictKey, string> = {
  passed: 'text-success font-500',
  concerns: 'text-warning font-500',
  changes_requested: 'text-danger font-500',
  blocked: 'text-danger font-500',
  none: 'text-t-secondary',
};

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className='flex flex-col gap-6px'>
    <div className='text-12px font-500 text-t-tertiary'>{title}</div>
    {children}
  </section>
);

function stepKind(task: ITeamTaskItem, isVerifier: (slotId: string) => boolean): 'evaluate' | 'implement' | 'check' {
  if (task.owner && isVerifier(task.owner)) return 'check';
  return task.kind === 'evaluate' ? 'evaluate' : 'implement';
}

/**
 * One requirement in full: sticky flat header, scrollable property & history body, and a sticky
 * bottom review bar whenever the requirement awaits user acceptance.
 */
const RequirementDetail: React.FC<Props> = ({
  teamId,
  card,
  nameOf,
  isVerifier,
  hasVerifier,
  gitScope,
  onOpenMember,
  onOpenQuestion,
  onClose,
}) => {
  const { t } = useTranslation();
  const [changesOpen, setChangesOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const cardKey = card?.item.key;
  const {
    notes: diffNotes,
    addNote: addDiffNote,
    updateNote: updateDiffNote,
    deleteNote: deleteDiffNote,
    clearNotes: clearDiffNotes,
  } = useDiffNotes(teamId, cardKey);

  useEffect(() => {
    setChangesOpen(false);
    setNote('');
  }, [teamId, cardKey]);

  if (!card) {
    return (
      <div className='flex h-full items-center justify-center p-16px'>
        <Empty description={t('team.overview.detail.empty')} />
      </div>
    );
  }
  const { item, stage } = card;
  const verification = item.verification;
  const verdict: VerdictKey = !verification.status
    ? 'none'
    : verification.status === 'passed'
      ? verification.concerns.length > 0
        ? 'concerns'
        : 'passed'
      : verification.status;

  const review = async (decision: TeamRequirementDecision, text?: string) => {
    setBusy(true);
    try {
      await ipcBridge.team.reviewRequirement.invoke({ team_id: teamId, key: item.key, decision, note: text });
      clearDiffNotes();
      if (decision === 'changes') {
        Message.success(t('team.overview.review.changesSent'));
        setChangesOpen(false);
        setNote('');
      } else {
        Message.success(t('team.overview.review.acceptSuccess', { key: item.key }));
      }
    } catch {
      Message.error(t('team.overview.review.failed'));
    } finally {
      setBusy(false);
    }
  };

  const sendChanges = () => {
    const composed = formatReviewNote({
      summary: note,
      notes: diffNotes,
      fileOrder: item.filesChanged,
      labels: {
        heading: t('team.overview.diffNotes.heading'),
        side: {
          added: t('team.overview.diffNotes.side.added'),
          removed: t('team.overview.diffNotes.side.removed'),
          context: t('team.overview.diffNotes.side.context'),
        },
      },
    });
    if (!composed) return;
    void review('changes', composed);
  };

  const handleAccept = () => {
    if (diffNotes.length > 0) {
      Modal.confirm({
        title: t('team.overview.diffNotes.acceptConfirmTitle', { count: diffNotes.length }),
        content: t('team.overview.diffNotes.acceptConfirmContent', { count: diffNotes.length, key: item.key }),
        onOk: () => review('accept'),
      });
      return;
    }
    void review('accept');
  };

  const confirmWaive = () => {
    Modal.confirm({
      title: t('team.overview.review.waiveTitle'),
      content:
        diffNotes.length > 0
          ? t('team.overview.diffNotes.waiveConfirmContent', { count: diffNotes.length, key: item.key })
          : t('team.overview.review.waiveContent', { key: item.key }),
      onOk: () => review('waive'),
    });
  };

  const pendingQuestion = item.questions[0];
  const canAccept = stage === 'accept';
  const canWaive = stage === 'check' && card.failed;
  const canAnnotate = canAccept || canWaive;
  const ownersText = item.owners.map((owner) => nameOf(owner.slotId)).join('、');

  return (
    <div className='flex flex-col h-full min-h-0' data-testid='overview-detail' data-requirement={item.key}>
      {/* Sticky Flat Frosted Header */}
      <header
        className={classNames(
          styles.frostedInspectorBar,
          'shrink-0 flex flex-col gap-6px px-16px py-12px border-b border-solid border-[var(--border-base)]'
        )}
      >
        <div className='flex items-center gap-8px text-12px'>
          <span className='font-mono font-600 text-t-tertiary'>{item.key}</span>
          <span className='inline-flex items-center gap-5px font-500 text-t-primary'>
            <StageIcon stage={stage} size={13} />
            <span>{t(`team.overview.stage.${stage}`)}</span>
          </span>
          {onClose && (
            <Button
              size='mini'
              type='text'
              className='!ms-auto'
              aria-label={t('team.overview.detail.close')}
              icon={<Close theme='outline' size='13' fill='currentColor' />}
              onClick={onClose}
            />
          )}
        </div>
        <div className='text-14px font-600 text-t-primary leading-20px break-words'>{item.title}</div>
      </header>

      {/* Scrollable Body */}
      <div className='flex-1 min-h-0 overflow-y-auto px-16px py-14px flex flex-col gap-16px'>
        {/* Compact Key-Value Metadata Grid */}
        <div className='grid grid-cols-[68px_minmax(0,1fr)] gap-y-8px gap-x-10px text-12px pb-12px border-b border-solid border-[var(--border-base)]'>
          <span className='text-t-tertiary'>{t('team.overview.detail.owners')}</span>
          <span className='text-t-primary font-500 truncate'>{ownersText || '—'}</span>

          <span className='text-t-tertiary'>{t('team.overview.detail.verdict')}</span>
          <div className='flex flex-wrap items-center gap-6px min-w-0'>
            {verdict === 'none' && !hasVerifier ? (
              <span className='text-t-secondary'>{t('team.overview.verdict.noVerifier')}</span>
            ) : (
              <span className={VERDICT_TEXT[verdict]}>{t(`team.overview.verdict.${verdict}`)}</span>
            )}
            {verification.verifierSlotId && (
              <span className='text-t-tertiary'>· {nameOf(verification.verifierSlotId)}</span>
            )}
          </div>

          {item.acceptedAt && (
            <>
              <span className='text-t-tertiary'>{t('team.overview.stage.done')}</span>
              <span className='text-success font-500'>
                {item.acceptedWaived
                  ? t('team.overview.review.waived', { time: formatActivityTime(item.acceptedAt).label })
                  : t('team.overview.review.accepted', { time: formatActivityTime(item.acceptedAt).label })}
              </span>
            </>
          )}
          {!item.acceptedAt && item.reopenedAt && (
            <>
              <span className='text-t-tertiary'>{t('team.overview.card.reopened')}</span>
              <span className='text-warning font-500'>
                {t('team.overview.review.reopened', { time: formatActivityTime(item.reopenedAt).label })}
              </span>
            </>
          )}
        </div>

        {(verification.concerns.length > 0 || verification.latestPreview) && (
          <Section title={t('team.overview.detail.verdict')}>
            {verification.concerns.length > 0 && (
              <ul
                className={classNames(
                  styles.concernsBox,
                  'm-0 pl-24px pr-10px py-8px rd-6px text-12px text-t-primary leading-18px'
                )}
              >
                {verification.concerns.map((concern, index) => (
                  <li key={index} className='break-words'>
                    {concern}
                  </li>
                ))}
              </ul>
            )}
            {verification.latestPreview && (
              <div className='text-12px text-t-secondary break-words line-clamp-3'>{verification.latestPreview}</div>
            )}
          </Section>
        )}

        <Section title={t('team.overview.detail.rounds')}>
          {item.confirmationRounds.length === 0 && !pendingQuestion && (
            <div className='text-12px text-t-tertiary'>{t('team.overview.detail.notAsked')}</div>
          )}
          {item.confirmationRounds.map((round, index) => {
            const time = formatActivityTime(round.answered_at).label;
            // Number only the confirmation rounds; a review is the user's note on the finished change.
            const confirmNumber = item.confirmationRounds
              .slice(0, index + 1)
              .filter((candidate) => candidate.kind === 'confirm').length;
            if (round.kind === 'review') {
              return (
                <div
                  key={`${round.answered_at}-${index}`}
                  className={classNames(styles.concernsBox, 'flex flex-col gap-4px rd-6px p-10px')}
                  data-testid='overview-review-round'
                >
                  <div className='text-12px text-t-secondary'>{t('team.overview.detail.reviewRound', { time })}</div>
                  {round.exchanges.map((exchange, exchangeIndex) => (
                    <div key={exchangeIndex} className='text-12px text-t-primary whitespace-pre-wrap break-words'>
                      <span className='text-t-secondary'>{t('team.overview.detail.reviewNote')}</span>
                      {exchange.answer.join(' / ')}
                    </div>
                  ))}
                </div>
              );
            }
            return (
              <div
                key={`${round.answered_at}-${index}`}
                className='flex flex-col gap-4px rd-6px bg-base border border-solid border-[var(--border-base)] p-10px'
              >
                <div className='text-12px text-t-tertiary'>
                  {round.kind === 'continue'
                    ? t('team.overview.detail.continueRound', { time })
                    : t('team.overview.detail.round', { n: confirmNumber, time })}
                </div>
                {round.exchanges.map((exchange, exchangeIndex) => (
                  <div key={exchangeIndex} className='flex flex-col gap-2px'>
                    <div className='text-12px text-t-secondary whitespace-pre-wrap break-words line-clamp-4'>
                      {exchange.question}
                    </div>
                    <div className='text-12px text-t-primary whitespace-pre-wrap break-words'>
                      <span className='text-t-tertiary'>{t('team.overview.detail.answer')}</span>
                      {exchange.answer.length > 0 ? exchange.answer.join(' / ') : t('team.overview.detail.noAnswer')}
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
          {pendingQuestion && (
            <div className={classNames(styles.concernsBox, 'flex items-center justify-between gap-8px rd-6px p-10px')}>
              <span className='text-12px font-500 text-t-primary'>{t('team.overview.detail.pendingQuestion')}</span>
              {onOpenQuestion && (
                <Button size='mini' type='primary' onClick={() => onOpenQuestion(pendingQuestion)}>
                  {t('team.overview.inbox.answer')}
                </Button>
              )}
            </div>
          )}
        </Section>

        <Section title={t('team.overview.detail.steps')}>
          {item.tasks.length === 0 ? (
            <div className='text-12px text-t-tertiary'>{t('team.overview.detail.noSteps')}</div>
          ) : (
            <div className='flex flex-col gap-6px'>
              {item.tasks.map((task) => {
                const kind = stepKind(task, isVerifier);
                const minutes =
                  task.status === 'completed'
                    ? Math.max(1, Math.round((task.updated_at - task.created_at) / 60_000))
                    : null;
                return (
                  <div key={task.id} className='flex items-center gap-8px text-12px'>
                    <i
                      className={classNames(
                        'block size-6px rd-full shrink-0',
                        task.status === 'completed'
                          ? 'bg-success'
                          : task.status === 'in_progress'
                            ? 'bg-primary'
                            : 'bg-fill-4'
                      )}
                    />
                    <Tag size='small'>{t(`team.overview.step.${kind}`)}</Tag>
                    <Button
                      type='text'
                      size='mini'
                      className='!px-0 min-w-0 truncate'
                      disabled={!task.owner}
                      onClick={() => task.owner && onOpenMember(task.owner)}
                    >
                      {task.owner ? nameOf(task.owner) : '—'}
                      {kind === 'evaluate' ? ` · ${t('team.overview.step.readonly')}` : ''}
                      {minutes !== null ? ` · ${t('team.overview.step.minutes', { minutes })}` : ''}
                    </Button>
                    <span className='ms-auto shrink-0 text-12px text-t-tertiary'>
                      {t(`team.overview.taskStatus.${task.status}`, { defaultValue: task.status })}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Section>

        <Section title={t('team.overview.detail.files')}>
          <FileDiffList
            files={item.filesChanged}
            scope={gitScope}
            diffNotes={
              canAnnotate
                ? {
                    notes: diffNotes,
                    canAnnotate,
                    onAddNote: addDiffNote,
                    onUpdateNote: updateDiffNote,
                    onDeleteNote: deleteDiffNote,
                  }
                : undefined
            }
          />
        </Section>
      </div>

      {/* Sticky Flat Frosted Review Footer */}
      {canAnnotate && (
        <div
          className={classNames(
            styles.frostedInspectorBar,
            'shrink-0 border-t border-solid border-[var(--border-base)] px-16px py-10px flex flex-col gap-8px'
          )}
          data-testid='overview-review'
        >
          {changesOpen ? (
            <>
              <Input.TextArea
                autoSize={{ minRows: 2, maxRows: 5 }}
                value={note}
                onChange={setNote}
                placeholder={t('team.overview.review.changesPlaceholder')}
              />
              <div className='flex items-center justify-end gap-8px'>
                {diffNotes.length > 0 && (
                  <span
                    className='me-auto text-12px font-500 text-warning truncate'
                    data-testid='overview-diff-notes-count'
                  >
                    {t('team.overview.diffNotes.count', { count: diffNotes.length })}
                  </span>
                )}
                <Button size='small' onClick={() => setChangesOpen(false)}>
                  {t('team.overview.review.cancel')}
                </Button>
                <Button
                  type='primary'
                  size='small'
                  loading={busy}
                  disabled={!note.trim() && diffNotes.length === 0}
                  onClick={sendChanges}
                >
                  {t('team.overview.review.send')}
                </Button>
              </div>
            </>
          ) : (
            <div className='flex items-center justify-between gap-8px'>
              {diffNotes.length > 0 ? (
                <span className='text-12px font-500 text-warning truncate' data-testid='overview-diff-notes-count'>
                  {t('team.overview.diffNotes.count', { count: diffNotes.length })}
                </span>
              ) : (
                <span className='text-12px text-t-secondary truncate'>{t('team.overview.detail.readyToReview')}</span>
              )}
              <div className='flex items-center gap-8px shrink-0'>
                <Button size='small' onClick={() => setChangesOpen(true)}>
                  {t('team.overview.review.changes')}
                </Button>
                {canWaive && (
                  <Button size='small' status='warning' loading={busy} onClick={confirmWaive}>
                    {t('team.overview.review.waive')}
                  </Button>
                )}
                {canAccept && (
                  <Button type='primary' size='small' loading={busy} onClick={handleAccept}>
                    {t('team.overview.review.accept')}
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default RequirementDetail;
