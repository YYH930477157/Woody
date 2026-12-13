import React, { useState } from 'react';
import { Button, Input, Popconfirm, Select } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { MemoryEntry, MemoryInput, MemoryType } from '@/common/types/memory';

const TYPES: MemoryType[] = ['user', 'feedback', 'project', 'reference'];

type MemoryEditorProps = {
  entry?: MemoryEntry;
  conversationId?: string;
  busy: boolean;
  onSave: (input: MemoryInput) => void;
  onRemove?: () => void;
  onClose: () => void;
};

/** Edit one memory, or write a new one when `entry` is absent. */
export default function MemoryEditor({ conversationId, entry, busy, onSave, onRemove, onClose }: MemoryEditorProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(entry?.name ?? '');
  const [description, setDescription] = useState(entry?.description ?? '');
  const [type, setType] = useState<MemoryType | undefined>(entry?.type ?? 'project');
  const [body, setBody] = useState(entry?.body ?? '');
  const [explanation, setExplanation] = useState('');
  const [base] = useState(entry);
  const [links, setLinks] = useState(entry?.links ?? '');
  const [scope, setScope] = useState(entry?.agentConversation ? 'agent' : entry?.shareTeam ? 'team' : 'personal');
  const [days, setDays] = useState(entry?.expiresAt ? -1 : 0);
  const valid = name.trim() !== '' && body.trim() !== '';
  return (
    <div className='flex flex-col gap-6px p-8px rd-6px bg-2'>
      <Input
        aria-label={t('conversation.memory.fields.name')}
        placeholder={t('conversation.memory.fields.name')}
        value={name}
        onChange={setName}
      />
      <Input
        aria-label={t('conversation.memory.fields.description')}
        placeholder={t('conversation.memory.fields.description')}
        value={description}
        onChange={setDescription}
      />
      <Select
        aria-label={t('conversation.memory.fields.type')}
        value={type}
        onChange={(value: MemoryType) => setType(value)}
        options={TYPES.map((value) => ({ value, label: t(`conversation.memory.types.${value}`) }))}
      />
      <Input
        aria-label={t('conversation.memory.links')}
        placeholder={t('conversation.memory.links')}
        value={links}
        onChange={setLinks}
      />
      <Select
        aria-label={t('conversation.memory.audience')}
        value={scope}
        onChange={setScope}
        options={[
          { value: 'personal', label: t('conversation.memory.personal') },
          { value: 'team', label: t('conversation.memory.team') },
          ...(conversationId ? [{ value: 'agent', label: t('conversation.memory.agent') }] : []),
        ]}
      />
      <Select
        aria-label={t('conversation.memory.validity')}
        value={days}
        onChange={setDays}
        options={[
          ...(entry?.expiresAt ? [{ value: -1, label: t('conversation.memory.keep') }] : []),
          { value: 0, label: t('conversation.memory.never') },
          { value: 7, label: t('conversation.memory.week') },
          { value: 30, label: t('conversation.memory.month') },
        ]}
      />
      <Input.TextArea
        aria-label={t('conversation.memory.fields.body')}
        placeholder={t('conversation.memory.fields.body')}
        value={body}
        onChange={setBody}
        autoSize={{ minRows: 4, maxRows: 14 }}
      />
      <Input
        aria-label={t('conversation.memory.explanation')}
        placeholder={t('conversation.memory.explanation')}
        value={explanation}
        maxLength={500}
        onChange={setExplanation}
      />
      <div className='flex flex-wrap items-center gap-8px'>
        <Button
          type='primary'
          size='small'
          disabled={!valid}
          loading={busy}
          onClick={() =>
            onSave({
              file: entry?.file,
              version: base?.version,
              explanation,
              links,
              shareTeam: scope === 'team',
              agentConversation: scope === 'agent' ? (entry?.agentConversation ?? conversationId) : undefined,
              expiresAt: days < 0 ? base?.expiresAt : days === 0 ? undefined : Date.now() + days * 86400000,
              name,
              description,
              type,
              body,
            })
          }
        >
          {t('common.save')}
        </Button>
        <Button size='small' onClick={onClose}>
          {t('common.cancel')}
        </Button>
        {entry && onRemove && entry.version === base?.version && (
          <Popconfirm title={t('conversation.memory.removeConfirm')} onOk={onRemove}>
            <Button size='small' status='danger' disabled={busy}>
              {t('common.delete')}
            </Button>
          </Popconfirm>
        )}
      </div>
    </div>
  );
}
