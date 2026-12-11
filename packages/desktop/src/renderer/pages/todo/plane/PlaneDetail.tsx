/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Input, Select, Tooltip } from '@arco-design/web-react';
import { Bug, CheckCorrect, LinkOut, Send } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { PlaneStateGroup, PlaneStateOption, TodoPlaneRef } from '@/common/types/todo/planeTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { openExternalUrl } from '@/renderer/utils/platform';

const GROUP_DOT: Record<PlaneStateGroup, string> = {
  backlog: 'bg-fill-4',
  unstarted: 'bg-t-tertiary',
  started: 'bg-warning',
  completed: 'bg-success',
  cancelled: 'bg-fill-4',
};

const COMMENT_MAX = 2000;

function StateLabel({ name, group }: { name: string; group: PlaneStateGroup }) {
  return (
    <span className='inline-flex items-center gap-6px min-w-0'>
      <i className={classNames('shrink-0 size-8px rd-full', GROUP_DOT[group])} />
      <span className='truncate'>{name}</span>
    </span>
  );
}

/** Task or defect, with the work item's identifier (e.g. METER-12); shown in list rows. */
export function PlaneBadge({ plane }: { plane: TodoPlaneRef }) {
  const { t } = useTranslation();
  const defect = plane.kind === 'defect';
  return (
    <Tooltip content={`${t(`todo.plane.kind.${plane.kind}`)} · ${plane.state_name}`} mini>
      <span className='shrink-0 inline-flex items-center gap-3px px-5px rd-4px bg-fill-2 text-t-secondary tabular-nums'>
        {defect ? (
          <Bug theme='outline' fill='currentColor' size='12' className='text-danger' />
        ) : (
          <CheckCorrect theme='outline' fill='currentColor' size='12' className='text-primary' />
        )}
        {plane.identifier}
      </span>
    </Tooltip>
  );
}

/** Replaces the status buttons for a Plane todo: the work item's state in its project. */
export function PlaneStateSelect({
  item,
  loadStates,
  onChange,
}: {
  item: ITodoItem & { plane_ref: TodoPlaneRef };
  loadStates: (item: ITodoItem) => Promise<PlaneStateOption[]>;
  onChange: (stateId: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const ref = item.plane_ref;
  const [options, setOptions] = useState<PlaneStateOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => setOptions([]), [item.id]);

  const load = async () => {
    if (options.length > 0 || loading) return;
    setLoading(true);
    try {
      setOptions(await loadStates(item));
    } finally {
      setLoading(false);
    }
  };

  // Until the project's states are loaded, the current state stands in so the select shows its name.
  const shown = options.length > 0 ? options : [{ id: ref.state_id, name: ref.state_name, group: ref.state_group }];

  return (
    <Select
      size='small'
      className='!w-168px'
      aria-label={t('todo.plane.state')}
      value={ref.state_id}
      loading={loading || saving}
      disabled={saving}
      onVisibleChange={(visible) => visible && void load()}
      onChange={async (stateId: string) => {
        if (stateId === ref.state_id) return;
        setSaving(true);
        try {
          await onChange(stateId);
        } finally {
          setSaving(false);
        }
      }}
      renderFormat={() => <StateLabel name={ref.state_name} group={ref.state_group} />}
    >
      {shown.map((state) => (
        <Select.Option key={state.id} value={state.id}>
          <StateLabel name={state.name} group={state.group} />
        </Select.Option>
      ))}
    </Select>
  );
}

/** The work item in Plane: kind, link, priority and connection, and a comment box that posts to Plane. */
export function PlaneSection({
  item,
  connectionName,
  onComment,
}: {
  item: ITodoItem & { plane_ref: TodoPlaneRef };
  connectionName: string | null;
  onComment: (text: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const ref = item.plane_ref;
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => setText(''), [item.id]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    try {
      if (await onComment(body)) setText('');
    } finally {
      setSending(false);
    }
  };

  return (
    <section className='flex flex-col gap-8px'>
      <div className='text-12px font-500 text-t-tertiary'>{t('todo.plane.section')}</div>
      <div className='flex flex-col gap-10px p-12px rd-10px border border-[var(--border-base)]'>
        <div className='flex items-center flex-wrap gap-8px text-13px'>
          <PlaneBadge plane={ref} />
          <span className='text-t-primary'>{t(`todo.plane.kind.${ref.kind}`)}</span>
          {ref.priority !== 'none' && (
            <span className='text-t-secondary'>{t(`todo.plane.priority.${ref.priority}`)}</span>
          )}
          <span className='flex-1' />
          <Button size='mini' type='text' onClick={() => void openExternalUrl(ref.url)}>
            <span className='inline-flex items-center gap-4px'>
              <LinkOut theme='outline' fill='currentColor' size='12' />
              {t('todo.plane.open')}
            </span>
          </Button>
        </div>
        {connectionName && (
          <div className='text-12px text-t-tertiary'>{t('todo.plane.from', { name: connectionName })}</div>
        )}
        <Input.TextArea
          value={text}
          onChange={setText}
          maxLength={COMMENT_MAX}
          autoSize={{ minRows: 2, maxRows: 6 }}
          placeholder={t('todo.plane.commentPlaceholder')}
          aria-label={t('todo.plane.comment')}
          disabled={sending}
        />
        <div className='flex justify-end'>
          <Button size='small' type='primary' loading={sending} disabled={!text.trim()} onClick={() => void send()}>
            <span className='inline-flex items-center gap-4px'>
              <Send theme='outline' fill='currentColor' size='13' />
              {t('todo.plane.comment')}
            </span>
          </Button>
        </div>
      </div>
    </section>
  );
}
