import React, { useEffect, useState } from 'react';
import { Alert, Button, Input, Message, Popconfirm, Switch, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import MemoryEditor from './MemoryEditor';
import RevisionPanel, { isDraft, RevisionStatus } from './RevisionPanel';
import { useMemoryPanel } from './useMemoryPanel';

export type MemoryPanelProps = {
  workspace?: string;
  /** The conversation open beside the panel, for "Distill now". */
  conversationId?: string;
  visible?: boolean;
  refreshToken?: number;
};

/** The aionrs agent's memories for this project: settings, search, edit, distill. */
export default function MemoryPanel(props: MemoryPanelProps) {
  return <ProjectMemory key={JSON.stringify([props.workspace, props.conversationId])} {...props} />;
}
function ProjectMemory({ workspace, conversationId, visible = true, refreshToken = 0 }: MemoryPanelProps) {
  const { t } = useTranslation();
  // aionrs names the memory folder after its conversation's workspace string, which can
  // differ from the explorer's display path; other agents have no aionrs memory to distill.
  const [aionrsWorkspace, setAionrsWorkspace] = useState<string | null>(null);
  useEffect(() => {
    setAionrsWorkspace(null);
    if (!conversationId || typeof window === 'undefined' || !window.electronAPI) return;
    let current = true;
    ipcBridge.memory.workspaceOf
      .invoke({ conversationId })
      .then((value) => current && setAionrsWorkspace(value))
      .catch((): undefined => undefined);
    return () => {
      current = false;
    };
  }, [conversationId]);
  const memoryWorkspace = aionrsWorkspace || workspace;
  const state = useMemoryPanel(memoryWorkspace, visible, refreshToken, conversationId);
  const { project, settings, entries, busy, error, distilled } = state;
  const [editing, setEditing] = useState<string>();
  const desktop = typeof window !== 'undefined' && Boolean(window.electronAPI);
  if (!desktop) return <div className='p-16px text-t-secondary'>{t('conversation.codebaseMemory.desktopOnly')}</div>;
  if (!memoryWorkspace) return <div className='p-16px text-t-secondary'>{t('conversation.memory.noWorkspace')}</div>;

  const close = () => setEditing(undefined);
  const inspected = state.history?.versions[0];
  return (
    <div className='h-full overflow-auto p-16px flex flex-col gap-12px text-t-primary'>
      {settings && (
        <div className='flex flex-col gap-8px'>
          {(['autoDistill', 'autoRecall', 'semantic'] as const).map((key) => (
            <div key={key} className='flex items-start justify-between gap-8px'>
              <div className='flex flex-col'>
                <span>{t(`conversation.memory.${key}`)}</span>
                <span className='text-12px text-t-secondary'>{t(`conversation.memory.${key}Hint`)}</span>
              </div>
              <Switch
                aria-label={t(`conversation.memory.${key}`)}
                checked={Boolean(settings[key])}
                disabled={Boolean(busy)}
                onChange={(checked) => void state.updateSettings({ ...settings, [key]: checked })}
              />
            </div>
          ))}
        </div>
      )}
      <div className='flex flex-wrap items-center gap-8px'>
        <Button
          type='primary'
          size='small'
          disabled={!conversationId || !aionrsWorkspace || Boolean(busy)}
          loading={busy === 'distill'}
          onClick={() => void state.distill()}
        >
          {t('conversation.memory.distill')}
        </Button>
        <Button size='small' disabled={Boolean(busy)} onClick={() => setEditing('')}>
          {t('conversation.memory.add')}
        </Button>
        <Button size='small' loading={busy === 'open'} onClick={() => void state.openFolder()}>
          {t('conversation.memory.openFolder')}
        </Button>
      </div>
      <div className='text-12px text-t-secondary'>{t('conversation.memory.distillHint')}</div>
      {distilled && (
        <Alert
          type='success'
          content={t('conversation.memory.distillDone', {
            added: distilled.added,
            updated: distilled.updated,
            proposed: distilled.proposed ?? 0,
            retired: distilled.retired ?? 0,
          })}
        />
      )}
      {Boolean(distilled?.conflicts) && (
        <Alert type='warning' content={t('conversation.memory.skipped', { count: distilled?.conflicts })} />
      )}
      {error && (
        <Alert type='error' content={error === 'memory.conflict' ? t('conversation.memory.conflict') : error} />
      )}
      {settings?.semantic && project?.semantic && (
        <div className='flex items-center justify-between gap-8px'>
          <span>{t(`conversation.memory.${project.semantic}`)}</span>
          <Button
            size='mini'
            disabled={Boolean(busy) || project.semantic === 'syncing'}
            onClick={() => void state.refresh()}
          >
            {t('conversation.memory.sync')}
          </Button>
        </div>
      )}
      {project?.legacy && project.legacy.length > 0 && (
        <div className='flex flex-col gap-6px'>
          <Alert type='warning' content={t('conversation.memory.legacy')} />
          <Popconfirm
            title={t('conversation.memory.importAllConfirm', { count: project.legacy.length })}
            okText={t('common.confirm')}
            cancelText={t('common.cancel')}
            onOk={() => {
              void state.importAllLegacy().then((result) => {
                if (result) {
                  Message.success(
                    t('conversation.memory.importAllDone', { imported: result.imported, skipped: result.skipped })
                  );
                }
              });
            }}
          >
            <Button type='primary' size='small' disabled={Boolean(busy)}>
              {t('conversation.memory.importAll', { count: project.legacy.length })}
            </Button>
          </Popconfirm>
          {project.legacy.map((note) => (
            <Button
              key={note.file}
              size='small'
              disabled={Boolean(busy)}
              onClick={() => note.version && void state.importLegacy(note.file, note.version)}
            >
              {t('conversation.memory.importNote', { name: note.name })}
            </Button>
          ))}
        </div>
      )}
      {project && <div className='text-12px text-t-secondary break-all'>{project.directory}</div>}
      <Input.Search
        aria-label={t('conversation.memory.search')}
        placeholder={t('conversation.memory.search')}
        allowClear
        value={state.query}
        onChange={state.setQuery}
      />
      {editing === '' && (
        <MemoryEditor
          conversationId={conversationId}
          busy={busy === 'save'}
          onClose={close}
          onSave={(input) => void state.save(input).then((saved) => saved && close())}
        />
      )}
      {project && entries.length === 0 && (
        <div className='text-t-secondary'>
          {state.searching ? t('conversation.memory.noResults') : t('conversation.memory.empty')}
        </div>
      )}
      <div className='flex flex-col gap-8px'>
        {entries
          .filter((e) => !e.agentConversation || e.agentConversation === conversationId)
          .map((entry) =>
            editing === entry.file ? (
              <MemoryEditor
                conversationId={conversationId}
                key={entry.file}
                entry={entry}
                busy={busy === 'save' || busy === 'remove'}
                onClose={close}
                onSave={(input) => void state.save(input).then((saved) => saved && close())}
                onRemove={() => void state.remove(entry.file, entry.version).then((removed) => removed && close())}
              />
            ) : (
              <div key={entry.file} className='flex flex-col gap-4px p-8px rd-6px hover:bg-2'>
                <div className='flex items-center gap-6px min-w-0'>
                  {entry.type && <Tag size='small'>{t(`conversation.memory.types.${entry.type}`)}</Tag>}
                  <Button
                    type='text'
                    size='mini'
                    className='min-w-0'
                    aria-label={entry.name}
                    disabled={Boolean(busy)}
                    onClick={() => {
                      if (isDraft(entry) || entry.revision?.action === 'retire') void state.showHistory(entry);
                      else setEditing(entry.file);
                    }}
                  >
                    <span className='font-medium truncate'>{entry.name}</span>
                  </Button>
                </div>
                <div className='flex flex-wrap gap-4px text-12px text-t-secondary'>
                  <RevisionStatus entry={entry} />
                  {entry.stale && <Tag color='orange'>{t('conversation.memory.review')}</Tag>}
                  {entry.links && <span>{entry.links}</span>}
                  {entry.agentConversation ? (
                    <span>{t('conversation.memory.agent')}</span>
                  ) : (
                    entry.shareTeam && <span>{t('conversation.memory.team')}</span>
                  )}
                  {entry.origin && <span>{t(`conversation.memory.${entry.origin}`)}</span>}
                  {entry.reason && (
                    <span>
                      {t(`conversation.memory.${entry.reason === 'semantic' ? 'semanticMatch' : entry.reason}`)}
                    </span>
                  )}
                  {entry.expiresAt && entry.expiresAt > Date.now() && (
                    <span>{new Date(entry.expiresAt).toLocaleDateString()}</span>
                  )}
                </div>
                {entry.description && <span className='text-12px text-t-secondary'>{entry.description}</span>}
                <div className='flex flex-wrap gap-4px items-center justify-between text-12px text-t-secondary'>
                  {t('conversation.memory.updatedAt', { time: new Date(entry.updatedAt).toLocaleString() })}
                  <Button
                    type='text'
                    size='mini'
                    disabled={Boolean(busy)}
                    onClick={() => {
                      if (inspected?.file === entry.file && inspected.version === entry.version) state.closeHistory();
                      else void state.showHistory(entry);
                    }}
                  >
                    {t(
                      inspected?.file === entry.file && inspected.version === entry.version
                        ? 'conversation.memory.collapse'
                        : 'conversation.memory.manageHistory'
                    )}
                  </Button>
                </div>
                {state.history && inspected?.file === entry.file && inspected.version === entry.version && (
                  <RevisionPanel
                    key={entry.version}
                    entry={entry}
                    history={state.history}
                    busy={Boolean(busy)}
                    onReview={(decision) => void state.review(entry, decision)}
                    onRemove={() => void state.remove(entry.file, entry.version)}
                  />
                )}
              </div>
            )
          )}
      </div>
    </div>
  );
}
