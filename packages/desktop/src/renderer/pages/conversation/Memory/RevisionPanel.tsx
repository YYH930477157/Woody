import React, { useState } from 'react';
import { Button, Input, Popconfirm, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { MemoryEntry, MemoryHistory, RevisionDecision } from '@/common/types/memory';

export const isDraft = (entry: MemoryEntry) =>
  entry.revision?.action === 'pending' || entry.revision?.action === 'conflict';

/** The current version can have outstanding suggestions without losing its status. */
export function RevisionStatus({ entry }: { entry: MemoryEntry }) {
  const { t } = useTranslation();
  const action = entry.revision?.action;
  const status =
    action === 'retire'
      ? 'retired'
      : action === 'pending'
        ? 'pending'
        : action === 'conflict'
          ? 'conflicting'
          : entry.expiresAt && entry.expiresAt <= Date.now()
            ? 'expired'
            : entry.stale
              ? 'paused'
              : 'active';
  return (
    <>
      <Tag size='small'>{t('conversation.memory.version', { number: entry.revision?.number ?? 1 })}</Tag>
      <Tag size='small'>{t(`conversation.memory.${status}`)}</Tag>
      {!!entry.proposals?.length && (
        <Tag size='small' color='orange'>
          {t(
            entry.proposals.some((p) => p.kind === 'conflict')
              ? 'conversation.memory.conflicting'
              : 'conversation.memory.pending'
          )}
        </Tag>
      )}
    </>
  );
}

function Source({ id }: { id: string }) {
  const navigate = useNavigate();
  const { t } = useTranslation();
  return (
    <Button size='mini' type='text' title={id} onClick={() => navigate(`/conversation/${encodeURIComponent(id)}`)}>
      {t('conversation.memory.source')}
    </Button>
  );
}

type Props = {
  entry: MemoryEntry;
  history: MemoryHistory;
  busy: boolean;
  onReview: (decision: Pick<RevisionDecision, 'action' | 'explanation' | 'number' | 'proposalId'>) => void;
  onRemove: () => void;
};

/** Keep the applied text visible while the user compares and reviews proposed changes. */
export default function RevisionPanel({ entry, history, busy, onReview, onRemove }: Props) {
  const { t } = useTranslation();
  const [explanation, setExplanation] = useState('');
  const inactive = isDraft(entry) || entry.revision?.action === 'retire';
  const choices = (proposalId?: string) => (
    <div className='flex gap-6px'>
      <Button
        type='primary'
        size='mini'
        disabled={busy}
        onClick={() => onReview({ action: 'approve', proposalId, explanation })}
      >
        {t('conversation.memory.approve')}
      </Button>
      <Button size='mini' disabled={busy} onClick={() => onReview({ action: 'reject', proposalId, explanation })}>
        {t('conversation.memory.reject')}
      </Button>
    </div>
  );
  const details = (note: MemoryEntry) => (
    <>
      <div className='whitespace-pre-wrap break-words'>{note.body}</div>
      <div className='flex flex-wrap items-center gap-4px text-12px text-t-secondary'>
        {new Date(note.updatedAt).toLocaleString()}
        {note.revision?.source && <Source id={note.revision.source} />}
        {note.revision?.restoredFrom && (
          <span>{t('conversation.memory.restoredFrom', { number: note.revision.restoredFrom })}</span>
        )}
      </div>
      {note.revision?.explanation && <span className='text-t-secondary break-words'>{note.revision.explanation}</span>}
    </>
  );
  return (
    <div className='flex flex-col gap-8px p-10px bg-2 rd-6px'>
      {details(entry)}
      <Input
        aria-label={t('conversation.memory.explanation')}
        placeholder={t('conversation.memory.explanation')}
        maxLength={500}
        value={explanation}
        onChange={setExplanation}
      />
      {isDraft(entry) && choices()}
      {entry.proposals?.map((p) => (
        <div key={p.id} className='flex flex-col gap-6px p-8px bg-1 rd-6px'>
          <div className='flex flex-wrap gap-6px items-center'>
            <Tag color='orange'>
              {t(p.kind === 'conflict' ? 'conversation.memory.conflicting' : 'conversation.memory.pending')}
            </Tag>
            <span>{p.name}</span>
            <Source id={p.source} />
          </div>
          <div className='whitespace-pre-wrap break-words'>
            {p.change === 'retire' ? t('conversation.memory.retireConfirm') : p.body}
          </div>
          <div className='text-12px text-t-secondary break-words'>
            {new Date(p.createdAt).toLocaleString()} {p.explanation}
          </div>
          {choices(p.id)}
        </div>
      ))}
      {history.modules.length > 0 && (
        <div className='break-words'>
          <div className='font-medium'>{t('conversation.memory.impact')}</div>
          {history.modules.map((mod) => (
            <div key={mod.id}>{[mod.id, ...mod.experts].join(' · ')}</div>
          ))}
        </div>
      )}
      {history.recipients.length > 0 && (
        <div className='break-words'>
          <div className='font-medium'>{t('conversation.memory.outstanding')}</div>
          {history.recipients.map((r) => (
            <div key={r.conversationId}>
              {r.label || r.conversationId} · {t('conversation.memory.version', { number: r.number })}
              {r.running && <Tag size='small'>{t('conversation.memory.running')}</Tag>}
            </div>
          ))}
        </div>
      )}
      {history.versions.slice(1).map((note) => (
        <div key={note.revision?.number} className='flex flex-col gap-4px p-8px bg-1 rd-6px'>
          <div className='flex items-center gap-6px flex-wrap'>
            <Tag size='small'>{t('conversation.memory.version', { number: note.revision?.number })}</Tag>
            <span className='truncate'>{note.name}</span>
            {isDraft(note) || note.revision?.action === 'retire' ? (
              <Tag size='small'>
                {t(
                  note.revision?.action === 'retire' ? 'conversation.memory.retired' : 'conversation.memory.unconfirmed'
                )}
              </Tag>
            ) : (
              <Popconfirm
                title={t('conversation.memory.restoreConfirm', { number: note.revision?.number })}
                onOk={() => onReview({ action: 'restore', number: note.revision?.number, explanation })}
              >
                <Button size='mini' disabled={busy}>
                  {t('conversation.memory.restore')}
                </Button>
              </Popconfirm>
            )}
          </div>
          {details(note)}
        </div>
      ))}
      {!inactive && (
        <Popconfirm
          title={t('conversation.memory.retireConfirm')}
          onOk={() => onReview({ action: 'retire', explanation })}
        >
          <Button size='small' status='warning' disabled={busy}>
            {t('conversation.memory.retire')}
          </Button>
        </Popconfirm>
      )}
      {inactive && (
        <Popconfirm title={t('conversation.memory.removeConfirm')} onOk={onRemove}>
          <Button size='small' status='danger' disabled={busy}>
            {t('common.delete')}
          </Button>
        </Popconfirm>
      )}
    </div>
  );
}
