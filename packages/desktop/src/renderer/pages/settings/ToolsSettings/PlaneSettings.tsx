/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Popconfirm, Spin, Switch, Tag } from '@arco-design/web-react';
import { DeleteFour, DocSearch, Edit, Plus, Refresh } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { plane } from '@/common/adapter/ipcBridge';
import type { PlaneConfigView, PlaneConnectionView, PlaneTestResult } from '@/common/types/todo/planeTypes';
import { isElectronDesktop } from '@/renderer/utils/platform';
import { planeErrorKey } from '@/renderer/pages/todo/plane/planeErrors';
import SettingsPageWrapper from '../components/SettingsPageWrapper';
import PlaneSurveyModal from './PlaneSurvey/PlaneSurveyModal';

type Draft = { id?: string; name: string; url: string; token: string; active: boolean; has_token: boolean };

const emptyDraft = (): Draft => ({ name: '', url: '', token: '', active: true, has_token: false });

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className='flex flex-col gap-6px'>
      <span className='text-13px text-t-primary'>{label}</span>
      {children}
      {hint && <span className='text-12px text-t-tertiary'>{hint}</span>}
    </div>
  );
}

function useTimeFormat() {
  const { i18n } = useTranslation();
  const locale = i18n?.language || 'en-US';
  return (time: number) =>
    new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(time));
}

/** One Plane deployment: its account, last sync and activation switch. */
function ConnectionCard({
  connection,
  busy,
  syncing,
  onToggle,
  onSync,
  onSurvey,
  onEdit,
  onRemove,
}: {
  connection: PlaneConnectionView;
  busy: boolean;
  /** A sync of this connection is running. */
  syncing: boolean;
  onToggle: (active: boolean) => void;
  onSync: () => void;
  /** Collect how this Plane is set up for its close templates. */
  onSurvey: () => void;
  onEdit: () => void;
  onRemove: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const formatTime = useTimeFormat();
  const lastSync = connection.last_sync_at ? formatTime(connection.last_sync_at) : null;
  let status: string;
  if (syncing) status = t('settings.plane.syncing');
  else if (!connection.has_token) status = t('settings.plane.tokenLost');
  else if (!connection.active) status = t('settings.plane.inactive');
  else if (!lastSync) status = t('settings.plane.neverSynced');
  else if (connection.last_sync_error) {
    status = t('settings.plane.lastSyncFailed', {
      time: lastSync,
      reason: t(`todo.plane.errors.${connection.last_sync_error}`),
    });
  } else status = t('settings.plane.lastSync', { time: lastSync, count: connection.last_sync_count ?? 0 });
  const failed = !syncing && (!connection.has_token || (connection.active && Boolean(connection.last_sync_error)));

  return (
    <li
      data-testid={`plane-connection-${connection.id}`}
      className='flex items-start justify-between flex-wrap gap-12px p-16px rd-12px border border-solid border-[var(--border-base)] bg-base'
    >
      <div className='min-w-0 flex-1 flex flex-col gap-4px'>
        <div className='flex items-center flex-wrap gap-8px'>
          <span className='text-15px font-medium text-t-primary'>{connection.name}</span>
          <Tag size='small' color={connection.active ? 'green' : undefined}>
            {connection.active ? t('settings.plane.activeTag') : t('settings.plane.inactiveTag')}
          </Tag>
        </div>
        <div className='text-12px text-t-secondary break-all'>{connection.url}</div>
        {connection.user && (
          <div className='text-13px text-t-primary'>
            {t('settings.plane.account', { name: connection.user.display_name })}
          </div>
        )}
        <div
          role='status'
          className={`inline-flex items-center gap-6px text-12px ${failed ? 'text-danger' : 'text-t-tertiary'}`}
        >
          {syncing && <Spin size={12} />}
          {status}
        </div>
      </div>
      <div className='flex items-center gap-4px shrink-0'>
        <Switch
          aria-label={t('settings.plane.activate', { name: connection.name })}
          checked={connection.active}
          disabled={busy || syncing || !connection.has_token}
          onChange={onToggle}
        />
        <Button
          type='text'
          icon={<Refresh theme='outline' fill='currentColor' size='16' />}
          aria-label={t('settings.plane.syncNow')}
          title={t('settings.plane.syncNow')}
          loading={syncing}
          disabled={busy || syncing || !connection.active || !connection.has_token}
          onClick={onSync}
        />
        <Button
          type='text'
          icon={<DocSearch theme='outline' fill='currentColor' size='16' />}
          aria-label={t('settings.plane.survey.open')}
          title={t('settings.plane.survey.open')}
          disabled={busy || !connection.has_token}
          onClick={onSurvey}
        />
        <Button
          type='text'
          icon={<Edit theme='outline' fill='currentColor' size='16' />}
          aria-label={t('settings.plane.edit')}
          title={t('settings.plane.edit')}
          disabled={busy}
          onClick={onEdit}
        />
        <Popconfirm
          title={t('settings.plane.removeTitle', { name: connection.name })}
          content={t('settings.plane.removeConfirm')}
          okText={t('settings.plane.remove')}
          cancelText={t('common.cancel')}
          okButtonProps={{ status: 'danger' }}
          onOk={onRemove}
        >
          <Button
            type='text'
            status='danger'
            icon={<DeleteFour theme='outline' fill='currentColor' size='16' />}
            aria-label={t('settings.plane.remove')}
            title={t('settings.plane.remove')}
            disabled={busy}
          />
        </Popconfirm>
      </div>
    </li>
  );
}

/** Plane connections (intranet, internet, ...), each with its own address, token and activation switch. */
function DesktopPlaneSettings() {
  const { t } = useTranslation();
  const [config, setConfig] = useState<PlaneConfigView>();
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  const [draftBusy, setDraftBusy] = useState<'save' | 'test' | null>(null);
  const [draftError, setDraftError] = useState<string>();
  const [test, setTest] = useState<PlaneTestResult>();
  const [syncing, setSyncing] = useState<string[]>([]);
  const [surveyFor, setSurveyFor] = useState<PlaneConnectionView>();
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    plane.config
      .invoke()
      .then((view) => mounted.current && setConfig(view))
      .catch((error: unknown) => mounted.current && setErrorKey(planeErrorKey(error)));
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setErrorKey(undefined);
    setNotice(undefined);
    try {
      await action();
    } catch (error) {
      if (mounted.current) setErrorKey(planeErrorKey(error));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }, []);

  /** Sync one connection now, showing the progress on its card. */
  const syncConnection = useCallback(
    async (id: string) => {
      setSyncing((ids) => [...ids, id]);
      try {
        const { results } = await plane.sync.invoke({ id });
        const view = await plane.config.invoke();
        if (!mounted.current) return;
        setConfig(view);
        const result = results[0];
        if (result?.ok) setNotice(t('settings.plane.synced', { name: result.name, count: result.count }));
      } catch (error) {
        if (mounted.current) setErrorKey(planeErrorKey(error));
      } finally {
        if (mounted.current) setSyncing((ids) => ids.filter((current) => current !== id));
      }
    },
    [t]
  );

  const openDraft = (connection?: PlaneConnectionView) => {
    setDraft(
      connection
        ? {
            id: connection.id,
            name: connection.name,
            url: connection.url,
            token: '',
            active: connection.active,
            has_token: connection.has_token,
          }
        : emptyDraft()
    );
    setDraftError(undefined);
    setTest(undefined);
  };

  const changeDraft = (patch: Partial<Draft>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
    if ('url' in patch || 'token' in patch) setTest(undefined);
  };

  const draftReady = Boolean(draft?.url.trim()) && (Boolean(draft?.token.trim()) || Boolean(draft?.has_token));

  const saveDraft = async () => {
    if (!draft) return;
    setDraftBusy('save');
    setDraftError(undefined);
    try {
      const saved = await plane.save.invoke({
        ...(draft.id ? { id: draft.id } : {}),
        name: draft.name,
        url: draft.url,
        active: draft.active,
        ...(draft.token.trim() ? { token: draft.token.trim() } : {}),
      });
      if (!mounted.current) return;
      setConfig(saved.config);
      setDraft(undefined);
      setErrorKey(undefined);
      setNotice(t(draft.active ? 'settings.plane.savedSyncing' : 'settings.plane.saved'));
      if (draft.active) void syncConnection(saved.id);
    } catch (error) {
      if (mounted.current) setDraftError(planeErrorKey(error));
    } finally {
      if (mounted.current) setDraftBusy(null);
    }
  };

  const testDraft = async () => {
    if (!draft) return;
    setDraftBusy('test');
    setDraftError(undefined);
    try {
      const result = await plane.test.invoke({
        ...(draft.id ? { id: draft.id } : {}),
        url: draft.url,
        ...(draft.token.trim() ? { token: draft.token.trim() } : {}),
      });
      if (mounted.current) setTest(result);
    } catch (error) {
      if (mounted.current) setDraftError(planeErrorKey(error));
    } finally {
      if (mounted.current) setDraftBusy(null);
    }
  };

  if (!config) {
    return errorKey ? (
      <Alert type='error' content={t(errorKey)} />
    ) : (
      <div className='flex justify-center py-40px'>
        <Spin />
      </div>
    );
  }

  const encryption = config.encryption_available;

  return (
    <section className='flex flex-col gap-16px py-8px max-w-720px' aria-busy={busy}>
      <div className='flex items-start justify-between flex-wrap gap-12px'>
        <div className='flex flex-col gap-6px min-w-0 flex-1'>
          <h1 className='m-0 text-24px font-semibold text-t-primary'>{t('settings.plane.title')}</h1>
          <p className='m-0 text-13px leading-21px text-t-secondary'>{t('settings.plane.description')}</p>
        </div>
        <Button
          type='primary'
          icon={<Plus theme='outline' fill='currentColor' size='14' />}
          disabled={busy || !encryption}
          onClick={() => openDraft()}
        >
          {t('settings.plane.add')}
        </Button>
      </div>

      {!encryption && <Alert type='warning' content={t('todo.plane.errors.UNAVAILABLE')} />}
      {errorKey && <Alert type='error' content={t(errorKey)} />}
      {notice && <Alert type='success' content={notice} />}

      {config.connections.length === 0 ? (
        <div className='flex flex-col items-center gap-8px py-40px rd-12px border border-dashed border-[var(--border-base)] text-center'>
          <span className='text-14px text-t-primary'>{t('settings.plane.emptyTitle')}</span>
          <span className='text-12px text-t-tertiary max-w-420px'>{t('settings.plane.emptyHint')}</span>
        </div>
      ) : (
        <ul className='list-none p-0 m-0 flex flex-col gap-12px'>
          {config.connections.map((connection) => (
            <ConnectionCard
              key={connection.id}
              connection={connection}
              busy={busy}
              syncing={syncing.includes(connection.id)}
              onToggle={(active) =>
                void run(async () => {
                  const saved = await plane.save.invoke({
                    id: connection.id,
                    name: connection.name,
                    url: connection.url,
                    active,
                  });
                  if (!mounted.current) return;
                  setConfig(saved.config);
                  if (active) void syncConnection(connection.id);
                })
              }
              onSync={() => {
                setErrorKey(undefined);
                setNotice(undefined);
                void syncConnection(connection.id);
              }}
              onSurvey={() => setSurveyFor(connection)}
              onEdit={() => openDraft(connection)}
              onRemove={() =>
                run(async () => {
                  const view = await plane.remove.invoke({ id: connection.id });
                  if (mounted.current) setConfig(view);
                })
              }
            />
          ))}
        </ul>
      )}
      <p className='m-0 text-12px leading-20px text-t-tertiary'>{t('settings.plane.activeHint')}</p>

      <PlaneSurveyModal connection={surveyFor} onClose={() => setSurveyFor(undefined)} />

      <Modal
        visible={Boolean(draft)}
        title={draft?.id ? t('settings.plane.editTitle') : t('settings.plane.addTitle')}
        onCancel={() => draftBusy === null && setDraft(undefined)}
        maskClosable={false}
        unmountOnExit
        footer={
          <div className='flex items-center justify-between gap-8px'>
            <Button loading={draftBusy === 'test'} disabled={!draftReady || draftBusy === 'save'} onClick={testDraft}>
              {t('settings.plane.test')}
            </Button>
            <div className='flex items-center gap-8px'>
              <Button disabled={draftBusy !== null} onClick={() => setDraft(undefined)}>
                {t('common.cancel')}
              </Button>
              <Button
                type='primary'
                loading={draftBusy === 'save'}
                disabled={!draftReady || draftBusy === 'test' || !encryption}
                onClick={saveDraft}
              >
                {t('settings.plane.save')}
              </Button>
            </div>
          </div>
        }
      >
        {draft && (
          <div className='flex flex-col gap-16px'>
            <Field label={t('settings.plane.name')}>
              <Input
                aria-label={t('settings.plane.name')}
                placeholder={t('settings.plane.namePlaceholder')}
                maxLength={40}
                value={draft.name}
                onChange={(name) => changeDraft({ name })}
                disabled={draftBusy !== null}
              />
            </Field>
            <Field label={t('settings.plane.url')} hint={t('settings.plane.urlHint')}>
              <Input
                aria-label={t('settings.plane.url')}
                placeholder='https://plane.example.com/my-team/'
                value={draft.url}
                onChange={(url) => changeDraft({ url })}
                disabled={draftBusy !== null}
              />
            </Field>
            <Field label={t('settings.plane.token')} hint={t('settings.plane.tokenHint')}>
              <Input.Password
                aria-label={t('settings.plane.token')}
                placeholder={draft.has_token ? t('settings.plane.tokenSaved') : t('settings.plane.tokenPlaceholder')}
                autoComplete='off'
                value={draft.token}
                onChange={(token) => changeDraft({ token })}
                disabled={draftBusy !== null || !encryption}
              />
            </Field>
            <div className='flex items-center justify-between gap-16px'>
              <div className='flex flex-col gap-2px'>
                <span className='text-13px text-t-primary'>{t('settings.plane.active')}</span>
                <span className='text-12px text-t-tertiary'>{t('settings.plane.activeFieldHint')}</span>
              </div>
              <Switch
                aria-label={t('settings.plane.active')}
                checked={draft.active}
                disabled={draftBusy !== null}
                onChange={(active) => changeDraft({ active })}
              />
            </div>
            {test && (
              <Alert
                type={test.ok ? 'success' : 'error'}
                content={
                  'user' in test
                    ? t('settings.plane.testOk', {
                        name: test.user.display_name,
                        workspace: test.workspace_slug,
                        count: test.projects,
                      })
                    : t(`todo.plane.errors.${test.error}`)
                }
              />
            )}
            {draftError && <Alert type='error' content={t(draftError)} />}
          </div>
        )}
      </Modal>
    </section>
  );
}

export default function PlaneSettings() {
  return isElectronDesktop() ? (
    <SettingsPageWrapper>
      <DesktopPlaneSettings />
    </SettingsPageWrapper>
  ) : null;
}
