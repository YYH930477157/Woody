/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Radio, Tag, Tooltip } from '@arco-design/web-react';
import { CheckOne, RightBar } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { ITeamUserQuestion, TeamAssistant } from '@/common/types/team/teamTypes';
import MemberAvatar from '@renderer/pages/team/identity/MemberAvatar';
import { resolveAssistantAvatar } from '@renderer/utils/model/assistantAvatar';
import { OVERVIEW_STAGES, type InboxEntry, type OverviewCard, type OverviewStage } from './overviewModel';
import styles from './TeamOverview.module.css';

type BoardViewMode = 'list' | 'board';
const BOARD_VIEW_STORAGE_KEY = 'team.overview.boardView';

function readBoardView(): BoardViewMode {
  try {
    return localStorage.getItem(BOARD_VIEW_STORAGE_KEY) === 'board' ? 'board' : 'list';
  } catch {
    return 'list';
  }
}

/** Crisp geometric status ring icon per requirement stage (uses theme tokens only). */
export const StageIcon: React.FC<{ stage: OverviewStage; size?: number }> = ({ stage, size = 14 }) => {
  switch (stage) {
    case 'confirm':
      return (
        <svg width={size} height={size} viewBox='0 0 16 16' fill='none' className='shrink-0' aria-hidden='true'>
          <circle cx='8' cy='8' r='5.5' stroke='var(--warning)' strokeWidth='1.5' strokeDasharray='2.5 2' />
          <circle cx='8' cy='8' r='1.8' fill='var(--warning)' />
        </svg>
      );
    case 'evaluate':
      return (
        <svg width={size} height={size} viewBox='0 0 16 16' fill='none' className='shrink-0' aria-hidden='true'>
          <circle cx='8' cy='8' r='5.5' stroke='var(--aou-6)' strokeWidth='1.5' />
          <path d='M8 2.5A5.5 5.5 0 0 1 13.5 8H8V2.5Z' fill='var(--aou-6)' />
        </svg>
      );
    case 'implement':
      return (
        <svg width={size} height={size} viewBox='0 0 16 16' fill='none' className='shrink-0' aria-hidden='true'>
          <circle cx='8' cy='8' r='5.5' stroke='var(--primary)' strokeWidth='1.5' />
          <path d='M8 2.5A5.5 5.5 0 0 1 8 13.5V2.5Z' fill='var(--primary)' />
        </svg>
      );
    case 'check':
      return (
        <svg width={size} height={size} viewBox='0 0 16 16' fill='none' className='shrink-0' aria-hidden='true'>
          <circle cx='8' cy='8' r='5.5' stroke='var(--aou-7)' strokeWidth='1.5' />
          <path d='M8 2.5A5.5 5.5 0 1 1 2.5 8H8V2.5Z' fill='var(--aou-7)' />
        </svg>
      );
    case 'accept':
      return (
        <svg width={size} height={size} viewBox='0 0 16 16' fill='none' className='shrink-0' aria-hidden='true'>
          <circle cx='8' cy='8' r='5.5' stroke='var(--warning)' strokeWidth='1.6' />
          <path
            d='M5.6 8.2 7.2 9.8 10.6 6.4'
            stroke='var(--warning)'
            strokeWidth='1.5'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        </svg>
      );
    default:
      return (
        <svg width={size} height={size} viewBox='0 0 16 16' fill='none' className='shrink-0' aria-hidden='true'>
          <circle cx='8' cy='8' r='6' fill='var(--success)' />
          <path
            d='M5.4 8.2 7.1 9.9 10.7 6.2'
            stroke='var(--text-white)'
            strokeWidth='1.6'
            strokeLinecap='round'
            strokeLinejoin='round'
          />
        </svg>
      );
  }
};

type InboxProps = {
  entries: ReadonlyArray<InboxEntry>;
  titleOf: (key: string) => string | undefined;
  nameOf: (slotId: string) => string;
  onSelect: (key: string) => void;
  onOpenQuestion?: (question: ITeamUserQuestion) => void;
};

/** What waits for the user: compact single-line status when clear, flat alert strip when items await action. */
export const OverviewInbox: React.FC<InboxProps> = ({ entries, titleOf, nameOf, onSelect, onOpenQuestion }) => {
  const { t } = useTranslation();
  if (entries.length === 0) {
    return (
      <section
        className='shrink-0 h-34px px-12px rd-6px bg-1 border border-solid border-[var(--border-base)] flex items-center gap-8px text-12px'
        data-testid='overview-inbox'
      >
        <CheckOne theme='filled' size='14' fill='var(--success)' className='shrink-0' />
        <span className='font-500 text-t-primary'>{t('team.overview.inbox.title')}</span>
        <span className='text-t-tertiary truncate'>{t('team.overview.inbox.empty')}</span>
      </section>
    );
  }
  return (
    // shrink-0: inside the scrolling pane an overflow-hidden flex item would otherwise collapse to its border.
    <section className={classNames('shrink-0 rd-6px overflow-hidden', styles.inboxBanner)} data-testid='overview-inbox'>
      <div className='px-12px py-6px flex items-center gap-8px text-12px'>
        <span className='font-600 text-warning'>{t('team.overview.inbox.title')}</span>
        <span className='font-600 text-warning tabular-nums'>
          {t('team.overview.inbox.count', { count: entries.length })}
        </span>
        <span className='text-t-secondary truncate'>{t('team.overview.inbox.hint')}</span>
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
            className={classNames('flex items-center gap-10px px-12px py-7px', styles.inboxDivider)}
            data-testid='overview-inbox-entry'
            data-kind={entry.kind}
          >
            {key && (
              <span
                className={classNames(
                  'font-mono text-12px font-600 shrink-0',
                  entry.kind === 'accept' ? 'text-primary' : 'text-warning'
                )}
              >
                {key}
              </span>
            )}
            <span className='min-w-0 flex-1 truncate text-13px text-t-primary' title={title}>
              {title}
            </span>
            {entry.kind === 'question' ? (
              <Button
                size='mini'
                type='secondary'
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
  assistants?: ReadonlyArray<TeamAssistant>;
  selectedKey?: string;
  reworkLimit?: number | null;
  nameOf: (slotId: string) => string;
  colorOf?: (slotId: string) => string;
  onSelect: (key: string) => void;
  inspectorOpen?: boolean;
  onToggleInspector?: () => void;
};

/** Requirements grouped by stage: Linear-style flat grouped list by default, with an active-columns board toggle. */
export const OverviewColumns: React.FC<BoardProps> = ({
  cards,
  assistants,
  selectedKey,
  reworkLimit,
  nameOf,
  colorOf,
  onSelect,
  inspectorOpen,
  onToggleInspector,
}) => {
  const { t } = useTranslation();
  const [viewMode, setViewModeState] = useState<BoardViewMode>(readBoardView);
  const [stageFilter, setStageFilter] = useState<OverviewStage | null>(null);
  const assistantBySlot = useMemo(
    () => new Map((assistants ?? []).map((assistant) => [assistant.slot_id, assistant] as const)),
    [assistants]
  );

  const setViewMode = (next: BoardViewMode) => {
    setViewModeState(next);
    try {
      localStorage.setItem(BOARD_VIEW_STORAGE_KEY, next);
    } catch {
      // Storage unavailable: keep choice for this visit only.
    }
  };

  const countByStage = Object.fromEntries(
    OVERVIEW_STAGES.map((stage) => [stage, cards.filter((card) => card.stage === stage).length])
  ) as Record<OverviewStage, number>;

  const visibleStages = OVERVIEW_STAGES.filter((stage) =>
    stageFilter ? stage === stageFilter : countByStage[stage] > 0
  );

  const formatCardMeta = (card: OverviewCard) => {
    const { item } = card;
    const rework =
      item.reworkCycles > 0
        ? typeof reworkLimit === 'number'
          ? t('team.overview.card.rework', { count: item.reworkCycles, limit: reworkLimit })
          : t('team.overview.card.reworkNoLimit', { count: item.reworkCycles })
        : '';
    const files =
      item.filesChanged.length > 0 ? t('team.overview.card.files', { count: item.filesChanged.length }) : '';
    return { rework, files };
  };

  return (
    <section className='flex flex-col gap-10px' data-testid='overview-board'>
      {/* Header + View switcher + Inspector toggle */}
      <div className='flex flex-wrap items-center gap-8px'>
        <span className='text-14px font-600 text-t-primary'>{t('team.overview.board.title')}</span>
        <span className='text-12px text-t-tertiary'>
          {cards.length > 0 ? t('team.overview.board.hint') : t('team.overview.board.empty')}
        </span>
        <div className='ms-auto flex items-center gap-8px'>
          {cards.length > 0 && (
            <Radio.Group
              type='button'
              size='mini'
              value={viewMode}
              onChange={(value: string) => setViewMode(value === 'board' ? 'board' : 'list')}
              data-testid='overview-view-switch'
            >
              <Radio value='list'>{t('team.overview.board.viewList')}</Radio>
              <Radio value='board'>{t('team.overview.board.viewBoard')}</Radio>
            </Radio.Group>
          )}
          {onToggleInspector && (
            <Tooltip content={t('team.overview.board.toggleDetail')} mini>
              <Button
                size='mini'
                type={inspectorOpen ? 'secondary' : 'text'}
                aria-label={t('team.overview.board.toggleDetail')}
                data-testid='overview-toggle-detail'
                icon={<RightBar theme='outline' size='14' fill='currentColor' />}
                onClick={onToggleInspector}
              />
            </Tooltip>
          )}
        </div>
      </div>

      {/* 6-Stage Pipeline Filter Rail */}
      {cards.length > 0 && (
        <div className='flex flex-wrap items-center gap-4px' data-testid='overview-stage-bar'>
          <div
            role='button'
            tabIndex={0}
            aria-pressed={stageFilter === null}
            onClick={() => setStageFilter(null)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setStageFilter(null);
              }
            }}
            className={classNames(
              'h-26px px-8px rd-6px inline-flex items-center gap-6px text-12px cursor-pointer select-none transition-colors',
              stageFilter === null ? 'bg-primary-light-1 text-primary font-600' : 'text-t-secondary hover:bg-fill-2'
            )}
          >
            <span>{t('team.overview.board.all')}</span>
            <span className='tabular-nums opacity-80'>{cards.length}</span>
          </div>
          {OVERVIEW_STAGES.map((stage) => {
            const count = countByStage[stage];
            const active = stageFilter === stage;
            const toggleStage = () => setStageFilter(active ? null : stage);
            return (
              <div
                key={stage}
                role='button'
                tabIndex={0}
                aria-pressed={active}
                onClick={toggleStage}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    toggleStage();
                  }
                }}
                className={classNames(
                  'h-26px px-8px rd-6px inline-flex items-center gap-6px text-12px cursor-pointer select-none transition-colors',
                  active
                    ? 'bg-primary-light-1 text-primary font-600'
                    : count > 0
                      ? 'text-t-secondary hover:bg-fill-2'
                      : 'text-t-tertiary opacity-50 hover:opacity-80 hover:bg-fill-2'
                )}
              >
                <StageIcon stage={stage} size={12} />
                <span>{t(`team.overview.stage.${stage}`)}</span>
                <span className='tabular-nums text-t-tertiary'>{count}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Content Area */}
      {cards.length === 0 ? null : visibleStages.length === 0 ||
        (stageFilter !== null && countByStage[stageFilter] === 0) ? (
        <div className='py-24px text-center text-12px text-t-tertiary rd-6px border border-solid border-[var(--border-base)] bg-1'>
          {t('team.overview.board.stageEmpty')}
        </div>
      ) : viewMode === 'list' ? (
        <div className='rd-6px border border-solid border-[var(--border-base)] bg-base overflow-hidden'>
          {visibleStages.map((stage, stageIndex) => {
            const column = cards.filter((card) => card.stage === stage);
            return (
              <div
                key={stage}
                data-testid='overview-column'
                data-stage={stage}
                className={classNames(stageIndex > 0 && 'border-t border-solid border-[var(--border-base)]')}
              >
                <div className='h-32px px-12px flex items-center gap-8px bg-1 border-b border-solid border-[var(--border-base)] text-12px'>
                  <StageIcon stage={stage} size={13} />
                  <span className='font-500 text-t-primary'>{t(`team.overview.stage.${stage}`)}</span>
                  <span className='text-t-tertiary tabular-nums'>{column.length}</span>
                </div>
                {column.map((card, cardIndex) => {
                  const { item } = card;
                  const { rework, files } = formatCardMeta(card);
                  const selected = item.key === selectedKey;
                  const ownerNames = item.owners.map((owner) => nameOf(owner.slotId)).join('、');
                  return (
                    <div
                      key={item.key}
                      role='button'
                      tabIndex={0}
                      onClick={() => onSelect(item.key)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          onSelect(item.key);
                        }
                      }}
                      className={classNames(
                        'min-h-40px px-12px py-6px flex items-center gap-10px cursor-pointer transition-colors outline-none',
                        cardIndex > 0 && 'border-t border-solid border-[var(--border-light)]',
                        selected ? 'bg-primary-light-1' : 'hover:bg-fill-1'
                      )}
                      data-testid='overview-card'
                      data-requirement={item.key}
                    >
                      <span className='font-mono text-12px text-t-tertiary w-32px shrink-0'>{item.key}</span>
                      <StageIcon stage={stage} size={14} />
                      <span className='min-w-0 flex-1 truncate text-13px font-500 text-t-primary' title={item.title}>
                        {item.title}
                      </span>
                      <div className='shrink-0 flex items-center gap-6px text-12px'>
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
                        {rework && <span className='text-t-tertiary hidden sm:inline'>{rework}</span>}
                        {files && <span className='font-mono text-t-tertiary hidden md:inline'>{files}</span>}
                        {item.owners.length > 0 && (
                          <Tooltip content={ownerNames} mini>
                            <span className='inline-flex items-center -space-x-4px ms-2px'>
                              {item.owners.slice(0, 3).map((owner) => {
                                const displayName = nameOf(owner.slotId);
                                const assistant = assistantBySlot.get(owner.slotId);
                                const iconAvatar = assistant?.icon ? resolveAssistantAvatar(assistant.icon) : undefined;
                                return (
                                  <span
                                    key={owner.slotId}
                                    className='inline-flex rd-6px bg-base border border-solid border-[var(--bg-base)]'
                                  >
                                    <MemberAvatar
                                      name={displayName}
                                      assistantId={assistant?.assistant_id}
                                      color={colorOf?.(owner.slotId) ?? owner.color}
                                      size={20}
                                      imageSrc={iconAvatar?.kind === 'image' ? iconAvatar.value : undefined}
                                      emoji={iconAvatar?.kind === 'emoji' ? iconAvatar.value : undefined}
                                    />
                                  </span>
                                );
                              })}
                            </span>
                          </Tooltip>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      ) : (
        <div className='overflow-x-auto pb-2px'>
          <div
            className='grid gap-10px items-start'
            style={{ gridTemplateColumns: `repeat(${visibleStages.length}, minmax(224px, 1fr))` }}
          >
            {visibleStages.map((stage) => {
              const column = cards.filter((card) => card.stage === stage);
              return (
                <div
                  key={stage}
                  className='flex min-w-0 flex-col gap-8px rd-6px bg-1 border border-solid border-[var(--border-base)] p-8px'
                  data-testid='overview-column'
                  data-stage={stage}
                >
                  <div className='flex items-center gap-6px px-4px text-12px'>
                    <StageIcon stage={stage} size={13} />
                    <span className='font-500 text-t-primary'>{t(`team.overview.stage.${stage}`)}</span>
                    <span className='ms-auto text-t-tertiary tabular-nums'>{column.length}</span>
                  </div>
                  {column.map((card) => {
                    const { item } = card;
                    const { rework, files } = formatCardMeta(card);
                    const owners = item.owners.map((owner) => nameOf(owner.slotId)).join('、');
                    const meta = [files, rework].filter(Boolean).join(' · ');
                    const selected = item.key === selectedKey;
                    return (
                      <div
                        key={item.key}
                        role='button'
                        tabIndex={0}
                        onClick={() => onSelect(item.key)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            onSelect(item.key);
                          }
                        }}
                        className={classNames(
                          'flex cursor-pointer flex-col gap-6px rd-6px p-10px border border-solid transition-colors outline-none',
                          selected
                            ? 'bg-primary-light-1 border-[var(--primary)]'
                            : 'bg-base border-[var(--border-base)] hover:border-[var(--color-border-3)]'
                        )}
                        data-testid='overview-card'
                        data-requirement={item.key}
                      >
                        <div className='flex flex-wrap items-center gap-4px'>
                          <span className='font-mono text-12px font-500 text-t-tertiary'>{item.key}</span>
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
                        <div className='text-13px font-500 text-t-primary break-words line-clamp-2'>{item.title}</div>
                        {(owners || meta) && (
                          <div className='flex items-center justify-between gap-6px text-12px text-t-tertiary pt-2px'>
                            <span className='truncate font-500 text-t-primary'>{owners}</span>
                            {meta && <span className='shrink-0 font-mono'>{meta}</span>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
