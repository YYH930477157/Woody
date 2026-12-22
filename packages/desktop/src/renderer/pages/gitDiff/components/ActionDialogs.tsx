/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox, Input, Modal, Radio, Select } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { GitRemote, GitResetMode } from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';
import { defaultRemoteName } from '../shared/remoteTarget';

export type GitDiffDialogState =
  | null
  | { kind: 'createBranch'; startPoint: string; defaultName?: string; upstream?: string }
  | { kind: 'checkout'; name: string }
  | { kind: 'setUpstream'; ref: GitWorkbenchRef }
  | { kind: 'renameBranch'; ref: GitWorkbenchRef }
  | { kind: 'createTag'; target: string }
  | { kind: 'pushTag'; ref: GitWorkbenchRef }
  | { kind: 'saveStash' }
  | { kind: 'reset'; target: string; subject: string }
  | { kind: 'reword'; hash: string; initialMessage: string };

export type CreateBranchOptions = {
  checkoutAfter: boolean;
  upstream?: string;
  autoStash: boolean;
};

export type CreateTagOptions = {
  message?: string;
  pushTo?: string;
};

export type ActionDialogsProps = {
  dialog: GitDiffDialogState;
  busy: boolean;
  remotes: GitRemote[];
  refs: GitWorkbenchRef[];
  hasLocalChanges: boolean;
  onClose: () => void;
  onCreateBranch: (name: string, startPoint: string, options: CreateBranchOptions) => Promise<void>;
  onCheckout: (name: string, autoStash: boolean) => Promise<void>;
  onSetUpstream: (ref: GitWorkbenchRef, upstream: string | null) => Promise<void>;
  onRenameBranch: (ref: GitWorkbenchRef, newName: string) => Promise<void>;
  onCreateTag: (name: string, target: string, options: CreateTagOptions) => Promise<void>;
  onPushTag: (ref: GitWorkbenchRef, remote: string) => Promise<void>;
  onSaveStash: (message: string, includeUntracked: boolean) => Promise<void>;
  onReset: (target: string, mode: GitResetMode) => Promise<void>;
  onReword: (hash: string, message: string) => Promise<void>;
};

function getInitialText(dialog: GitDiffDialogState): string {
  if (!dialog) return '';
  if (dialog.kind === 'createBranch') return dialog.defaultName ?? '';
  if (dialog.kind === 'renameBranch') return dialog.ref.name;
  if (dialog.kind === 'reword') return dialog.initialMessage;
  return '';
}

function resolveInitialUpstream(dialog: GitDiffDialogState, refs: GitWorkbenchRef[]): string {
  if (dialog?.kind !== 'setUpstream' || !dialog.ref.upstream) return '';
  const matched = refs.find((r) => r.type === 'remote' && r.name === dialog.ref.upstream);
  return matched?.fullName ?? '';
}

/**
 * Shared modal dialogs for branch, tag, stash, reset, and commit reword actions.
 */
export const ActionDialogs: React.FC<ActionDialogsProps> = ({
  dialog,
  busy,
  remotes,
  refs,
  hasLocalChanges,
  onClose,
  onCreateBranch,
  onCheckout,
  onSetUpstream,
  onRenameBranch,
  onCreateTag,
  onPushTag,
  onSaveStash,
  onReset,
  onReword,
}) => {
  const { t } = useTranslation();
  const [text, setText] = useState(() => getInitialText(dialog));
  const [flag, setFlag] = useState(true);
  const [trackUpstream, setTrackUpstream] = useState(true);
  const [localChangesAction, setLocalChangesAction] = useState<'stash' | 'none'>('stash');
  const [selectedUpstream, setSelectedUpstream] = useState(() => resolveInitialUpstream(dialog, refs));
  const [resetMode, setResetMode] = useState<GitResetMode>('mixed');
  const [tagMessage, setTagMessage] = useState('');
  const [pushTagAfterCreate, setPushTagAfterCreate] = useState(false);
  const [selectedRemote, setSelectedRemote] = useState(() => defaultRemoteName(remotes));

  const latestRef = useRef({ remotes, refs });
  latestRef.current = { remotes, refs };

  useEffect(() => {
    if (!dialog) return;
    setText(getInitialText(dialog));
    setFlag(true);
    setTrackUpstream(true);
    setLocalChangesAction('stash');
    setSelectedUpstream(resolveInitialUpstream(dialog, latestRef.current.refs));
    setResetMode('mixed');
    setTagMessage('');
    setPushTagAfterCreate(false);
    setSelectedRemote(defaultRemoteName(latestRef.current.remotes));
  }, [dialog]);

  const localBranchNames = useMemo(() => new Set(refs.filter((r) => r.type === 'local').map((r) => r.name)), [refs]);
  const remoteRefs = useMemo(() => refs.filter((r) => r.type === 'remote'), [refs]);

  if (!dialog) return null;

  if (dialog.kind === 'createBranch') {
    const trimmedName = text.trim();
    const duplicateName = Boolean(trimmedName) && localBranchNames.has(trimmedName);
    const shortUpstream = dialog.upstream?.replace(/^refs\/remotes\//, '');
    return (
      <Modal
        visible
        title={t('gitDiff.dialog.createBranchTitle')}
        okText={t('common.create')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ disabled: busy || !trimmedName || duplicateName }}
        onCancel={onClose}
        onOk={async () => {
          if (!trimmedName || duplicateName) return;
          await onCreateBranch(trimmedName, dialog.startPoint, {
            checkoutAfter: flag,
            ...(dialog.upstream && trackUpstream ? { upstream: dialog.upstream } : {}),
            autoStash: Boolean(flag && hasLocalChanges && localChangesAction === 'stash'),
          });
          onClose();
        }}
      >
        <div className='flex flex-col gap-10px'>
          <div className='text-12px text-t-secondary'>
            {t('gitDiff.dialog.startPoint')}:{' '}
            <code>{dialog.startPoint.replace(/^refs\/(?:heads|remotes|tags)\//, '')}</code>
          </div>
          <Input
            autoFocus
            value={text}
            disabled={busy}
            onChange={setText}
            placeholder={t('gitDiff.dialog.branchNamePlaceholder')}
          />
          {duplicateName && (
            <div className='text-12px text-warning' data-testid='gitdiff-duplicate-branch'>
              {t('gitDiff.dialog.duplicateBranchName')}
            </div>
          )}
          {shortUpstream && (
            <Checkbox checked={trackUpstream} disabled={busy} onChange={setTrackUpstream}>
              {t('gitDiff.dialog.trackRemoteBranch', { upstream: shortUpstream })}
            </Checkbox>
          )}
          <Checkbox checked={flag} disabled={busy} onChange={setFlag}>
            {t('gitDiff.dialog.checkoutAfterCreate')}
          </Checkbox>
          {flag && hasLocalChanges && (
            <div className='flex flex-col gap-4px' data-testid='gitdiff-create-branch-local-changes'>
              <span className='text-12px text-t-secondary'>{t('gitDiff.syncDialog.localChanges')}</span>
              <Radio.Group
                direction='vertical'
                value={localChangesAction}
                disabled={busy}
                onChange={(v) => setLocalChangesAction(v as 'stash' | 'none')}
              >
                <Radio value='stash'>{t('gitDiff.dialog.checkoutStash')}</Radio>
                <Radio value='none'>{t('gitDiff.dialog.checkoutNone')}</Radio>
              </Radio.Group>
            </div>
          )}
        </div>
      </Modal>
    );
  }

  if (dialog.kind === 'checkout') {
    return (
      <Modal
        visible
        title={t('gitDiff.dialog.checkoutTitle')}
        okText={t('gitDiff.dialog.checkoutOk')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ disabled: busy }}
        onCancel={onClose}
        onOk={async () => {
          await onCheckout(dialog.name, localChangesAction === 'stash');
          onClose();
        }}
      >
        <div className='flex flex-col gap-10px' data-testid='gitdiff-checkout-dialog'>
          <div className='text-13px text-t-primary'>
            {t('gitDiff.dialog.checkoutLocalChangesPrompt', { name: dialog.name })}
          </div>
          <Radio.Group
            direction='vertical'
            value={localChangesAction}
            disabled={busy}
            onChange={(v) => setLocalChangesAction(v as 'stash' | 'none')}
          >
            <Radio value='stash'>{t('gitDiff.dialog.checkoutStash')}</Radio>
            <Radio value='none'>{t('gitDiff.dialog.checkoutNone')}</Radio>
          </Radio.Group>
        </div>
      </Modal>
    );
  }

  if (dialog.kind === 'setUpstream') {
    const currentRef = dialog.ref.upstream ? remoteRefs.find((r) => r.name === dialog.ref.upstream) : undefined;
    const isUnchanged = selectedUpstream ? selectedUpstream === currentRef?.fullName : !dialog.ref.upstream;
    const upstreamOptions = [
      { label: t('gitDiff.dialog.noUpstream'), value: '' },
      ...remoteRefs.map((r) => ({ label: r.name, value: r.fullName })),
    ];
    return (
      <Modal
        visible
        title={t('gitDiff.dialog.setUpstreamTitle')}
        okText={t('common.confirm')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ disabled: busy || isUnchanged }}
        onCancel={onClose}
        onOk={async () => {
          if (isUnchanged) return;
          await onSetUpstream(dialog.ref, selectedUpstream || null);
          onClose();
        }}
      >
        <div className='flex flex-col gap-10px' data-testid='gitdiff-set-upstream-dialog'>
          <div className='text-12px text-t-secondary'>
            {t('gitDiff.syncDialog.localBranch')}: <code>{dialog.ref.name}</code>
          </div>
          <Select
            className='w-full'
            showSearch
            aria-label={t('gitDiff.dialog.setUpstreamTitle')}
            value={selectedUpstream}
            disabled={busy}
            onChange={(val) => setSelectedUpstream(String(val ?? ''))}
            options={upstreamOptions}
          />
        </div>
      </Modal>
    );
  }

  if (dialog.kind === 'renameBranch') {
    return (
      <Modal
        visible
        title={t('gitDiff.dialog.renameBranchTitle')}
        okText={t('common.confirm')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ disabled: !text.trim() || text.trim() === dialog.ref.name }}
        onCancel={onClose}
        onOk={async () => {
          await onRenameBranch(dialog.ref, text.trim());
          onClose();
        }}
      >
        <Input autoFocus value={text} onChange={setText} placeholder={t('gitDiff.dialog.branchNamePlaceholder')} />
      </Modal>
    );
  }

  if (dialog.kind === 'createTag') {
    const trimmedMessage = tagMessage.trim();
    const canPush = remotes.length > 0;
    const remoteOptions = remotes.map((r) => ({ label: r.name, value: r.name }));
    return (
      <Modal
        visible
        title={t('gitDiff.dialog.createTagTitle')}
        okText={t('common.create')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ disabled: busy || !text.trim() || (canPush && pushTagAfterCreate && !selectedRemote) }}
        onCancel={onClose}
        onOk={async () => {
          await onCreateTag(text.trim(), dialog.target, {
            ...(trimmedMessage ? { message: trimmedMessage } : {}),
            ...(canPush && pushTagAfterCreate && selectedRemote ? { pushTo: selectedRemote } : {}),
          });
          onClose();
        }}
      >
        <div className='flex flex-col gap-10px'>
          <div className='text-12px text-t-secondary'>
            {t('gitDiff.dialog.targetCommit')}: <code>{dialog.target.slice(0, 10)}</code>
          </div>
          <Input autoFocus value={text} onChange={setText} placeholder={t('gitDiff.dialog.tagNamePlaceholder')} />
          <Input.TextArea
            rows={3}
            value={tagMessage}
            disabled={busy}
            onChange={setTagMessage}
            placeholder={t('gitDiff.dialog.tagMessagePlaceholder')}
          />
          {canPush && (
            <div className='flex items-center gap-8px'>
              <Checkbox checked={pushTagAfterCreate} disabled={busy} onChange={setPushTagAfterCreate}>
                {t('gitDiff.dialog.pushTagAfterCreate')}
              </Checkbox>
              <Select
                size='small'
                className='flex-1 min-w-0'
                aria-label={t('gitDiff.syncDialog.remote')}
                value={selectedRemote || undefined}
                disabled={busy || !pushTagAfterCreate}
                onChange={(val) => setSelectedRemote(String(val ?? ''))}
                options={remoteOptions}
              />
            </div>
          )}
        </div>
      </Modal>
    );
  }

  if (dialog.kind === 'pushTag') {
    const remoteOptions = remotes.map((r) => ({ label: r.name, value: r.name }));
    return (
      <Modal
        visible
        title={t('gitDiff.dialog.pushTagTitle')}
        okText={t('gitDiff.toolbar.push')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ disabled: busy || !selectedRemote }}
        onCancel={onClose}
        onOk={async () => {
          if (!selectedRemote) return;
          await onPushTag(dialog.ref, selectedRemote);
          onClose();
        }}
      >
        <div className='flex flex-col gap-10px'>
          <div className='text-12px text-t-secondary'>
            {t('gitDiff.dialog.tagName')}: <code>{dialog.ref.name}</code>
          </div>
          <Select
            className='w-full'
            aria-label={t('gitDiff.syncDialog.remote')}
            value={selectedRemote || undefined}
            disabled={busy || remotes.length === 0}
            onChange={(val) => setSelectedRemote(String(val ?? ''))}
            options={remoteOptions}
          />
        </div>
      </Modal>
    );
  }

  if (dialog.kind === 'saveStash') {
    return (
      <Modal
        visible
        title={t('gitDiff.dialog.saveStashTitle')}
        okText={t('gitDiff.toolbar.stash')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        onCancel={onClose}
        onOk={async () => {
          await onSaveStash(text.trim() || 'WIP', flag);
          onClose();
        }}
      >
        <div className='flex flex-col gap-10px'>
          <Input autoFocus value={text} onChange={setText} placeholder={t('gitDiff.dialog.stashMessagePlaceholder')} />
          <Checkbox checked={flag} onChange={setFlag}>
            {t('gitDiff.dialog.includeUntracked')}
          </Checkbox>
        </div>
      </Modal>
    );
  }

  if (dialog.kind === 'reset') {
    return (
      <Modal
        visible
        title={t('gitDiff.dialog.resetTitle')}
        okText={t('common.confirm')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ status: resetMode === 'hard' ? 'danger' : undefined }}
        onCancel={onClose}
        onOk={async () => {
          await onReset(dialog.target, resetMode);
          onClose();
        }}
      >
        <div className='flex flex-col gap-10px'>
          <div className='text-12px text-t-secondary'>
            <code>{dialog.target.slice(0, 10)}</code> · {dialog.subject}
          </div>
          <Radio.Group direction='vertical' value={resetMode} onChange={(v) => setResetMode(v as GitResetMode)}>
            <Radio value='soft'>{t('gitDiff.dialog.resetSoft')}</Radio>
            <Radio value='mixed'>{t('gitDiff.dialog.resetMixed')}</Radio>
            <Radio value='hard'>{t('gitDiff.dialog.resetHard')}</Radio>
          </Radio.Group>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      visible
      title={t('gitDiff.dialog.rewordTitle')}
      okText={t('common.save')}
      cancelText={t('common.cancel')}
      confirmLoading={busy}
      okButtonProps={{ disabled: !text.trim() }}
      onCancel={onClose}
      onOk={async () => {
        await onReword(dialog.hash, text.trim());
        onClose();
      }}
    >
      <Input.TextArea
        autoFocus
        rows={4}
        value={text}
        onChange={setText}
        placeholder={t('gitDiff.dialog.rewordPlaceholder')}
      />
    </Modal>
  );
};
