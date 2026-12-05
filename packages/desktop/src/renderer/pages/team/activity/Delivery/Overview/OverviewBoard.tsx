/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { ITeamUserQuestion } from '@/common/types/team/teamTypes';
import { OVERVIEW_STAGES, type InboxEntry, type OverviewCard, type OverviewStage } from './overviewModel';

const STAGE_DOT: Record<OverviewStage, string> = {
  confirm: 'bg-warning-6',
  evaluate: 'bg-aou-3',
  implement: 'bg-aou-8',
  check: 'bg-primary-6',
  accept: 'bg-warning-6',
  done: 'bg-success-6',
};

type InboxProps = {
  entries: ReadonlyArray<InboxEntry>;
  titleOf: (key: string) => string | undefined;
  nameOf: (slotId: string) => string;
  onSelect: (key: string) => void;
  onOpenQuestion?: (question: ITeamUserQuestion) => void;
};

/** What waits for the user: questions to answer and changes to accept. */
export const OverviewInbox: React.FC<InboxProps> = ({ entries, titleOf, nameOf, onSelect, onOpenQuestion }) => {
  const { t } = useTranslation();
  return (
    <section className='flex flex-col gap-8px rd-8px bg-fill-1 p-12px' data-testid='overview-inbox'>
      <div className='flex items-center gap-8px'>
        <span className='text-14px font-500 text-t-primary'>{t('team.overview.inbox.title')}</span>
        {entries.length > 0 && (
          <Tag size='small' color='orange'>
            {t('team.overview.inbox.count', { count: entries.length })}
          </Tag>
        )}
        <span className='text-12px text-t-secondary'>
          {entries.length > 0 ? t('team.overview.inbox.hint') : t('team.overview.inbox.empty')}
        </span>
      </div>
      {entries.map((entry) => {
        const key = entry.key;
        const promptTitle =
          entry.kind === 'question'
            ? entry.question.questions[0]?.header?.trim() || entry.question.questions[0]?.question?.trim() || ''
            : '';
        const title =
          entry.kind === 'accept'
            ? t('team.overview.inbox.acceptTitle', { title: entry.card.item.title })
            : entry.question.confirm_requirements?.length
              ? t('team.overview.inbox.confirmTitle', { title: (key && titleOf(key)) || promptTitle })
              : t('team.overview.inbox.questionTitle', { name: nameOf(entry.question.slot_id), title: promptTitle });
        return (
          <div
            key={entry.id}
            className='flex items-center gap-8px rd-6px bg-base px-10px py-6px'
            data-testid='overview-inbox-entry'
            data-kind={entry.kind}
          >
            {key && (
              <Tag size='small' color={entry.kind === 'accept' ? 'arcoblue' : 'orange'}>
                {key}
              </Tag>
            )}
            <span className='min-w-0 flex-1 truncate text-13px text-t-primary' title={title}>
              {title}
            </span>
            {entry.kind === 'question' ? (
              <Button
                size='mini'
                type='primary'
                onClick={() => {
                  if (key) onSelect(key);
                  onOpenQuestion?.(entry.question);
                }}
              >
                {t('team.overview.inbox.answer')}
              </Button>
            ) : (
              <Button size='mini' type='primary' onClick={() => onSelect(entry.key)}>
                {t('team.overview.inbox.review')}
              </Button>
            )}
          </div>
        );
      })}
    </section>
  );
};

type BoardProps = {
  cards: ReadonlyArray<OverviewCard>;
  selectedKey?: string;
  reworkLimit?: number | null;
  nameOf: (slotId: string) => string;
  onSelect: (key: string) => void;
};

/** The requirements in six columns, from confirmation to acceptance. */
export const OverviewColumns: React.FC<BoardProps> = ({ cards, selectedKey, reworkLimit, nameOf, onSelect }) => {
  const { t } = useTranslation();
  return (
    <section className='flex flex-col gap-8px' data-testid='overview-board'>
      <div className='flex items-center gap-8px'>
        <span className='text-14px font-500 text-t-primary'>{t('team.overview.board.title')}</span>
        <span className='text-12px text-t-secondary'>
          {cards.length > 0 ? t('team.overview.board.hint') : t('team.overview.board.empty')}
        </span>
      </div>
      <div
        className='grid gap-8px overflow-x-auto'
        style={{ gridTemplateColumns: `repeat(${OVERVIEW_STAGES.length}, minmax(112px, 1fr))` }}
      >
        {OVERVIEW_STAGES.map((stage) => {
          const column = cards.filter((card) => card.stage === stage);
          return (
            <div
              key={stage}
              className='flex min-w-0 flex-col gap-6px rd-8px bg-fill-1 p-8px'
              data-testid='overview-column'
              data-stage={stage}
            >
              <div className='flex items-center gap-6px text-12px text-t-secondary'>
                <span className={`inline-block w-8px h-8px rd-full ${STAGE_DOT[stage]}`} />
                <span>{t(`team.overview.stage.${stage}`)}</span>
                <span className='ml-auto'>{column.length}</span>
              </div>
              {column.map((card) => {
                const { item } = card;
                const owners = item.owners.map((owner) => nameOf(owner.slotId)).join('、');
                const rework =
                  item.reworkCycles > 0
                    ? typeof reworkLimit === 'number'
                      ? t('team.overview.card.rework', { count: item.reworkCycles, limit: reworkLimit })
                      : t('team.overview.card.reworkNoLimit', { count: item.reworkCycles })
                    : '';
                const files =
                  item.filesChanged.length > 0
                    ? t('team.overview.card.files', { count: item.filesChanged.length })
                    : '';
                const meta = [files, rework].filter(Boolean).join(' · ');
                const selected = item.key === selectedKey;
                return (
                  <div
                    key={item.key}
                    role='button'
                    tabIndex={0}
                    onClick={() => onSelect(item.key)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') onSelect(item.key);
                    }}
                    className={`flex cursor-pointer flex-col gap-4px rd-6px bg-base p-8px b-solid ${
                      selected ? 'b-2 b-primary-6' : 'b-1 b-b-base hover:b-primary-4'
                    }`}
                    data-testid='overview-card'
                    data-requirement={item.key}
                  >
                    <div className='flex flex-wrap items-center gap-4px'>
                      <span className='text-12px font-500 text-t-secondary'>{item.key}</span>
                      {card.waiting && (
                        <Tag size='small' color='orange'>
                          {t('team.overview.card.waiting')}
                        </Tag>
                      )}
                      {card.failed && (
                        <Tag size='small' color='red'>
                          {t('team.overview.card.failed')}
                        </Tag>
                      )}
                      {card.unplanned && (
                        <Tag size='small' color='gray'>
                          {t('team.overview.card.unplanned')}
                        </Tag>
                      )}
                      {item.reopenedAt && !item.acceptedAt && (
                        <Tag size='small' color='orange'>
                          {t('team.overview.card.reopened')}
                        </Tag>
                      )}
                    </div>
                    <div className='text-13px text-t-primary break-words line-clamp-2'>{item.title}</div>
                    {owners && <div className='truncate text-12px text-t-secondary'>{owners}</div>}
                    {meta && <div className='text-12px text-t-secondary'>{meta}</div>}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </section>
  );
};
