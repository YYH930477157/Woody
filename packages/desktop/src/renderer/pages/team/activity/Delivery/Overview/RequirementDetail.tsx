/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Empty, Input, Message, Modal, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { TeamRequirementDecision } from '@/common/types/team/orchestration';
import type { ITeamTaskItem, ITeamUserQuestion } from '@/common/types/team/teamTypes';
import type { GitWorkbenchScope } from '@/common/types/sourceControl/workbenchTypes';
import { formatActivityTime } from '../../activityTime';
import FileDiffList from './FileDiffList';
import type { OverviewCard } from './overviewModel';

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
};

type VerdictKey = 'passed' | 'concerns' | 'changes_requested' | 'blocked' | 'none';

const VERDICT_COLOR: Record<VerdictKey, string> = {
  passed: 'green',
  concerns: 'orange',
  changes_requested: 'red',
  blocked: 'red',
  none: 'gray',
};

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className='flex flex-col gap-6px'>
    <div className='text-12px font-500 text-t-secondary'>{title}</div>
    {children}
  </section>
);

function stepKind(task: ITeamTaskItem, isVerifier: (slotId: string) => boolean): 'evaluate' | 'implement' | 'check' {
  if (task.owner && isVerifier(task.owner)) return 'check';
  return task.kind === 'evaluate' ? 'evaluate' : 'implement';
}

/**
 * One requirement in full: what the user confirmed, the steps the team took, the check result,
 * the changed files, and the user's review when the change is finished.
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
}) => {
  const { t } = useTranslation();
  const [changesOpen, setChangesOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  if (!card) {
    return (
      <div className='flex h-full items-center justify-center'>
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

  const confirmWaive = () => {
    Modal.confirm({
      title: t('team.overview.review.waiveTitle'),
      content: t('team.overview.review.waiveContent', { key: item.key }),
      onOk: () => review('waive'),
    });
  };

  const pendingQuestion = item.questions[0];
  const canAccept = stage === 'accept';
  const canWaive = stage === 'check' && card.failed;

  return (
    <div className='flex flex-col gap-16px p-16px' data-testid='overview-detail' data-requirement={item.key}>
      <header className='flex flex-col gap-6px'>
        <div className='flex items-center gap-8px'>
          <Tag color='arcoblue' size='small'>
            {item.key}
          </Tag>
          <span className='text-12px text-t-secondary'>{t(`team.overview.stage.${stage}`)}</span>
        </div>
        <div className='text-15px font-500 text-t-primary break-words'>{item.title}</div>
      </header>

      <Section title={t('team.overview.detail.rounds')}>
        {item.confirmationRounds.length === 0 && !pendingQuestion && (
          <div className='text-12px text-t-secondary'>{t('team.overview.detail.notAsked')}</div>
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
                className='flex flex-col gap-4px rd-6px bg-warning-light-1 p-8px'
                data-testid='overview-review-round'
              >
                <div className='text-12px text-t-secondary'>{t('team.overview.detail.reviewRound', { time })}</div>
                {round.exchanges.map((exchange, exchangeIndex) => (
                  <div key={exchangeIndex} className='text-13px text-t-primary whitespace-pre-wrap break-words'>
                    <span className='text-t-secondary'>{t('team.overview.detail.reviewNote')}</span>
                    {exchange.answer.join(' / ')}
                  </div>
                ))}
              </div>
            );
          }
          return (
            <div key={`${round.answered_at}-${index}`} className='flex flex-col gap-4px rd-6px bg-fill-1 p-8px'>
              <div className='text-12px text-t-secondary'>
                {round.kind === 'continue'
                  ? t('team.overview.detail.continueRound', { time })
                  : t('team.overview.detail.round', { n: confirmNumber, time })}
              </div>
              {round.exchanges.map((exchange, exchangeIndex) => (
                <div key={exchangeIndex} className='flex flex-col gap-2px'>
                  <div className='text-12px text-t-secondary whitespace-pre-wrap break-words line-clamp-4'>
                    {exchange.question}
                  </div>
                  <div className='text-13px text-t-primary whitespace-pre-wrap break-words'>
                    <span className='text-t-secondary'>{t('team.overview.detail.answer')}</span>
                    {exchange.answer.length > 0 ? exchange.answer.join(' / ') : t('team.overview.detail.noAnswer')}
                  </div>
                </div>
              ))}
            </div>
          );
        })}
        {pendingQuestion && (
          <div className='flex items-center justify-between gap-8px rd-6px bg-warning-light-1 p-8px'>
            <span className='text-13px text-t-primary'>{t('team.overview.detail.pendingQuestion')}</span>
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
          <div className='text-12px text-t-secondary'>{t('team.overview.detail.noSteps')}</div>
        ) : (
          item.tasks.map((task) => {
            const kind = stepKind(task, isVerifier);
            const minutes =
              task.status === 'completed'
                ? Math.max(1, Math.round((task.updated_at - task.created_at) / 60_000))
                : null;
            return (
              <div key={task.id} className='flex items-center gap-8px text-13px'>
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
                <span className='ml-auto shrink-0 text-12px text-t-secondary'>
                  {t(`team.overview.taskStatus.${task.status}`, { defaultValue: task.status })}
                </span>
              </div>
            );
          })
        )}
      </Section>

      <Section title={t('team.overview.detail.verdict')}>
        <div className='flex items-center gap-8px'>
          {verdict === 'none' && !hasVerifier ? (
            <span className='text-12px text-t-secondary'>{t('team.overview.verdict.noVerifier')}</span>
          ) : (
            <Tag color={VERDICT_COLOR[verdict]} size='small'>
              {t(`team.overview.verdict.${verdict}`)}
            </Tag>
          )}
          {verification.verifierSlotId && (
            <span className='text-12px text-t-secondary'>{nameOf(verification.verifierSlotId)}</span>
          )}
        </div>
        {verification.concerns.length > 0 && (
          <ul className='m-0 pl-18px text-13px text-t-primary'>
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

      <Section title={t('team.overview.detail.files')}>
        <FileDiffList files={item.filesChanged} scope={gitScope} />
      </Section>

      {item.acceptedAt ? (
        <div className='text-13px text-success-7'>
          {item.acceptedWaived
            ? t('team.overview.review.waived', { time: formatActivityTime(item.acceptedAt).label })
            : t('team.overview.review.accepted', { time: formatActivityTime(item.acceptedAt).label })}
        </div>
      ) : (
        item.reopenedAt && (
          <div className='text-12px text-warning-7'>
            {t('team.overview.review.reopened', { time: formatActivityTime(item.reopenedAt).label })}
          </div>
        )
      )}

      {(canAccept || canWaive) && (
        <div className='flex flex-col gap-8px' data-testid='overview-review'>
          {changesOpen ? (
            <>
              <Input.TextArea
                autoSize={{ minRows: 2, maxRows: 6 }}
                value={note}
                onChange={setNote}
                placeholder={t('team.overview.review.changesPlaceholder')}
              />
              <div className='flex gap-8px'>
                <Button
                  type='primary'
                  size='small'
                  loading={busy}
                  disabled={!note.trim()}
                  onClick={() => review('changes', note.trim())}
                >
                  {t('team.overview.review.send')}
                </Button>
                <Button size='small' onClick={() => setChangesOpen(false)}>
                  {t('team.overview.review.cancel')}
                </Button>
              </div>
            </>
          ) : (
            <div className='flex gap-8px'>
              {canAccept && (
                <Button type='primary' size='small' loading={busy} onClick={() => review('accept')}>
                  {t('team.overview.review.accept')}
                </Button>
              )}
              {canWaive && (
                <Button size='small' status='warning' loading={busy} onClick={confirmWaive}>
                  {t('team.overview.review.waive')}
                </Button>
              )}
              <Button size='small' onClick={() => setChangesOpen(true)}>
                {t('team.overview.review.changes')}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default RequirementDetail;
