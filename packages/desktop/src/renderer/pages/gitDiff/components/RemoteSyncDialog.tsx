/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Checkbox, Modal, Radio, Select } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { GitPullStrategy, GitRemote } from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';
import { defaultRemoteName, remoteBranchesOf, splitUpstream } from '../shared/remoteTarget';

export type RemoteFetchOptions = {
  allRemotes: boolean;
  noTags: boolean;
  prune: boolean;
};

export type RemotePushOptions = {
  setUpstream: boolean;
  pushTags: boolean;
  noVerify: boolean;
  forceWithLease?: string;
};

export type RemoteSyncDialogProps = {
  mode: 'fetch' | 'pull' | 'push' | null;
  busy: boolean;
  workingTree: { branch: string | null; upstream: string | null } | null;
  hasLocalChanges: boolean;
  remotes: GitRemote[];
  refs: GitWorkbenchRef[];
  onClose: () => void;
  onFetch: (remote: string, options: RemoteFetchOptions) => Promise<void>;
  onPull: (remote: string, remoteBranch: string, strategy: GitPullStrategy, autoStash: boolean) => Promise<void>;
  onPush: (remote: string, remoteBranch: string, options: RemotePushOptions) => Promise<void>;
};

function pickDefaultBranch(
  mode: 'pull' | 'push',
  selectedRemote: string,
  upstream: { remote: string; branch: string } | null,
  localBranch: string,
  refs: GitWorkbenchRef[]
): string {
  const options = remoteBranchesOf(refs, selectedRemote);
  if (mode === 'pull') {
    if (options.length === 0) return '';
    if (upstream && selectedRemote === upstream.remote) return upstream.branch;
    if (localBranch && options.includes(localBranch)) return localBranch;
    return options[0] ?? '';
  }
  if (upstream && selectedRemote === upstream.remote) return upstream.branch;
  return localBranch;
}

/**
 * Modal dialog for configuring Fetch, Pull, or Push options before running the operation.
 * Force-push uses `--force-with-lease` and is never offered for `main` or `master`.
 */
export const RemoteSyncDialog: React.FC<RemoteSyncDialogProps> = ({
  mode,
  busy,
  workingTree,
  hasLocalChanges,
  remotes,
  refs,
  onClose,
  onFetch,
  onPull,
  onPush,
}) => {
  const { t } = useTranslation();
  const localBranch = workingTree?.branch ?? '';
  const upstream = useMemo(() => splitUpstream(workingTree?.upstream, remotes), [workingTree?.upstream, remotes]);

  const initialRemote = upstream?.remote ?? defaultRemoteName(remotes);
  const [remote, setRemote] = useState(initialRemote);
  const [remoteBranch, setRemoteBranch] = useState(() =>
    mode === 'pull' || mode === 'push' ? pickDefaultBranch(mode, initialRemote, upstream, localBranch, refs) : ''
  );
  const [strategy, setStrategy] = useState<GitPullStrategy>('ff-only');
  const [localChangesAction, setLocalChangesAction] = useState<'stash' | 'none'>('stash');
  const [setUpstream, setSetUpstream] = useState(() => !upstream);
  const [allRemotes, setAllRemotes] = useState(false);
  const [noTags, setNoTags] = useState(false);
  const [prune, setPrune] = useState(false);
  const [pushTags, setPushTags] = useState(false);
  const [noVerify, setNoVerify] = useState(false);
  const [forcePush, setForcePush] = useState(false);
  const [confirmForceOpen, setConfirmForceOpen] = useState(false);

  const latestRef = useRef({ upstream, localBranch, remotes, refs });
  latestRef.current = { upstream, localBranch, remotes, refs };

  useEffect(() => {
    if (!mode) {
      setConfirmForceOpen(false);
      return;
    }
    const {
      upstream: currentUpstream,
      localBranch: currentLocal,
      remotes: currentRemotes,
      refs: currentRefs,
    } = latestRef.current;
    const nextRemote = currentUpstream?.remote ?? defaultRemoteName(currentRemotes);
    setRemote(nextRemote);
    setRemoteBranch(
      mode === 'pull' || mode === 'push'
        ? pickDefaultBranch(mode, nextRemote, currentUpstream, currentLocal, currentRefs)
        : ''
    );
    setStrategy('ff-only');
    setLocalChangesAction('stash');
    setSetUpstream(!currentUpstream);
    setAllRemotes(false);
    setNoTags(false);
    setPrune(false);
    setPushTags(false);
    setNoVerify(false);
    setForcePush(false);
    setConfirmForceOpen(false);
  }, [mode]);

  const branchOptions = useMemo(() => remoteBranchesOf(refs, remote), [refs, remote]);
  const remoteSelectOptions = useMemo(() => remotes.map((r) => ({ label: r.name, value: r.name })), [remotes]);
  const branchSelectOptions = useMemo(() => branchOptions.map((b) => ({ label: b, value: b })), [branchOptions]);
  const trimmedBranch = remoteBranch.trim();
  const targetRemoteRef = useMemo(() => {
    if (mode !== 'push' || !remote || !trimmedBranch) return undefined;
    const expectedName = `${remote}/${trimmedBranch}`;
    return refs.find((ref) => ref.type === 'remote' && ref.name === expectedName);
  }, [mode, refs, remote, trimmedBranch]);

  if (!mode) return null;

  const noPullBranches = mode === 'pull' && branchOptions.length === 0;
  const isNewRemoteBranch = mode === 'push' && Boolean(trimmedBranch) && !branchOptions.includes(trimmedBranch);
  const isCurrentUpstream = Boolean(upstream && remote === upstream.remote && trimmedBranch === upstream.branch);
  const isProtectedTrunk = trimmedBranch === 'main' || trimmedBranch === 'master';
  const canForcePush = mode === 'push' && Boolean(targetRemoteRef) && !isProtectedTrunk;
  const forceEnabled = canForcePush && forcePush;
  const canSubmit =
    mode === 'fetch'
      ? remotes.length > 0 && (allRemotes || Boolean(remote))
      : Boolean(localBranch && remote && trimmedBranch && !noPullBranches);

  const handleRemoteChange = (nextRemote: string) => {
    setRemote(nextRemote);
    if (mode === 'pull' || mode === 'push') {
      setRemoteBranch(pickDefaultBranch(mode, nextRemote, upstream, localBranch, refs));
    }
    setForcePush(false);
    setConfirmForceOpen(false);
  };

  const handlePushBranchChange = (nextBranch: string) => {
    setRemoteBranch(nextBranch);
    setForcePush(false);
    setConfirmForceOpen(false);
  };

  const title =
    mode === 'fetch'
      ? t('gitDiff.toolbar.fetch')
      : mode === 'pull'
        ? t('gitDiff.syncDialog.pullTitle')
        : t('gitDiff.syncDialog.pushTitle');
  const pushTargetLabel = `${remote}/${trimmedBranch}`;

  return (
    <>
      <Modal
        visible
        title={title}
        okText={title}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ disabled: busy || !canSubmit, status: forceEnabled ? 'danger' : undefined }}
        onCancel={onClose}
        onOk={async () => {
          if (!canSubmit || busy) return;
          if (mode === 'fetch') {
            await onFetch(remote, {
              allRemotes: remotes.length > 1 && allRemotes,
              noTags,
              prune,
            });
            onClose();
            return;
          }
          if (mode === 'pull') {
            await onPull(remote, trimmedBranch, strategy, Boolean(hasLocalChanges && localChangesAction === 'stash'));
            onClose();
            return;
          }
          if (forceEnabled) {
            setConfirmForceOpen(true);
            return;
          }
          await onPush(remote, trimmedBranch, {
            setUpstream: isCurrentUpstream ? false : setUpstream,
            pushTags,
            noVerify,
          });
          onClose();
        }}
      >
        <div className='flex flex-col gap-12px' data-testid='gitdiff-sync-dialog'>
          {mode === 'push' && (
            <div className='flex flex-col gap-4px'>
              <span className='text-12px text-t-secondary'>{t('gitDiff.syncDialog.localBranch')}</span>
              <div className='text-13px text-t-primary' data-testid='gitdiff-sync-local-branch'>
                <code>{localBranch}</code>
              </div>
            </div>
          )}

          <div className='flex flex-col gap-4px' data-testid='gitdiff-sync-remote-field'>
            <span className='text-12px text-t-secondary'>{t('gitDiff.syncDialog.remote')}</span>
            <Select
              className='w-full'
              aria-label={t('gitDiff.syncDialog.remote')}
              value={remote || undefined}
              disabled={busy || remotes.length === 0 || (mode === 'fetch' && allRemotes)}
              onChange={(val) => handleRemoteChange(String(val ?? ''))}
              options={remoteSelectOptions}
            />
          </div>

          {mode === 'fetch' && (
            <div className='flex flex-col gap-8px'>
              {remotes.length > 1 && (
                <Checkbox checked={allRemotes} disabled={busy} onChange={setAllRemotes}>
                  {t('gitDiff.syncDialog.allRemotes')}
                </Checkbox>
              )}
              <Checkbox checked={noTags} disabled={busy} onChange={setNoTags}>
                {t('gitDiff.syncDialog.noTags')}
              </Checkbox>
              <div className='flex flex-col gap-2px'>
                <Checkbox checked={prune} disabled={busy} onChange={setPrune}>
                  {t('gitDiff.syncDialog.prune')}
                </Checkbox>
                <div className='ps-22px text-12px text-t-tertiary'>{t('gitDiff.syncDialog.pruneHint')}</div>
              </div>
            </div>
          )}

          {(mode === 'pull' || mode === 'push') && (
            <div className='flex flex-col gap-4px' data-testid='gitdiff-sync-branch-field'>
              <span className='text-12px text-t-secondary'>{t('gitDiff.syncDialog.remoteBranch')}</span>
              {mode === 'pull' ? (
                <>
                  <Select
                    className='w-full'
                    showSearch
                    aria-label={t('gitDiff.syncDialog.remoteBranch')}
                    value={remoteBranch || undefined}
                    placeholder={t('gitDiff.syncDialog.remoteBranchPlaceholder')}
                    disabled={busy || noPullBranches}
                    onChange={(val) => setRemoteBranch(String(val ?? ''))}
                    options={branchSelectOptions}
                  />
                  {noPullBranches && (
                    <div className='text-12px text-warning' data-testid='gitdiff-sync-no-branches'>
                      {t('gitDiff.syncDialog.noRemoteBranches')}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <Select
                    className='w-full'
                    showSearch
                    allowCreate
                    allowClear
                    aria-label={t('gitDiff.syncDialog.remoteBranch')}
                    value={remoteBranch || undefined}
                    placeholder={t('gitDiff.syncDialog.remoteBranchPlaceholder')}
                    disabled={busy}
                    onChange={(val) => handlePushBranchChange(val ? String(val) : '')}
                    options={branchSelectOptions}
                  />
                  {isNewRemoteBranch && (
                    <div className='text-12px text-t-secondary' data-testid='gitdiff-sync-new-branch'>
                      {t('gitDiff.syncDialog.newRemoteBranch')}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {mode === 'pull' && (
            <>
              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>{t('gitDiff.syncDialog.into')}</span>
                <div className='text-13px text-t-primary' data-testid='gitdiff-sync-into-branch'>
                  <code>{localBranch}</code>
                </div>
              </div>

              <div className='flex flex-col gap-4px'>
                <span className='text-12px text-t-secondary'>{t('gitDiff.syncDialog.strategy')}</span>
                <Radio.Group
                  direction='vertical'
                  value={strategy}
                  disabled={busy}
                  onChange={(val) => setStrategy(val as GitPullStrategy)}
                >
                  <Radio value='ff-only'>{t('gitDiff.syncDialog.ffOnly')}</Radio>
                  <Radio value='rebase'>{t('gitDiff.syncDialog.rebase')}</Radio>
                  <Radio value='merge'>{t('gitDiff.syncDialog.merge')}</Radio>
                </Radio.Group>
              </div>

              {hasLocalChanges && (
                <div className='flex flex-col gap-4px' data-testid='gitdiff-sync-local-changes'>
                  <span className='text-12px text-t-secondary'>{t('gitDiff.syncDialog.localChanges')}</span>
                  <Radio.Group
                    direction='vertical'
                    value={localChangesAction}
                    disabled={busy}
                    onChange={(val) => setLocalChangesAction(val as 'stash' | 'none')}
                  >
                    <Radio value='stash'>{t('gitDiff.syncDialog.localChangesStash')}</Radio>
                    <Radio value='none'>{t('gitDiff.syncDialog.localChangesNone')}</Radio>
                  </Radio.Group>
                </div>
              )}
            </>
          )}

          {mode === 'push' && (
            <div className='flex flex-col gap-8px'>
              {!isCurrentUpstream && (
                <Checkbox checked={setUpstream} disabled={busy} onChange={setSetUpstream}>
                  {t('gitDiff.syncDialog.setUpstream')}
                </Checkbox>
              )}
              <Checkbox checked={pushTags} disabled={busy} onChange={setPushTags}>
                {t('gitDiff.syncDialog.pushTags')}
              </Checkbox>
              <Checkbox checked={noVerify} disabled={busy} onChange={setNoVerify}>
                {t('gitDiff.syncDialog.noVerify')}
              </Checkbox>
              {canForcePush && (
                <div className='flex flex-col gap-4px'>
                  <Checkbox checked={forcePush} disabled={busy} onChange={setForcePush}>
                    {t('gitDiff.syncDialog.forcePush')}
                  </Checkbox>
                  {forceEnabled && (
                    <div className='text-12px text-danger' data-testid='gitdiff-sync-force-warning'>
                      {t('gitDiff.syncDialog.forcePushWarning', { target: pushTargetLabel })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>

      {mode === 'push' && confirmForceOpen && targetRemoteRef && (
        <Modal
          visible
          title={t('gitDiff.syncDialog.forceConfirmTitle')}
          okText={t('gitDiff.syncDialog.forcePush')}
          cancelText={t('common.cancel')}
          confirmLoading={busy}
          okButtonProps={{ disabled: busy, status: 'danger' }}
          onCancel={() => setConfirmForceOpen(false)}
          onOk={async () => {
            if (busy) return;
            await onPush(remote, trimmedBranch, {
              setUpstream: isCurrentUpstream ? false : setUpstream,
              pushTags,
              noVerify,
              forceWithLease: targetRemoteRef.hash,
            });
            setConfirmForceOpen(false);
            onClose();
          }}
        >
          <div className='text-13px text-t-primary' data-testid='gitdiff-sync-force-confirm'>
            {t('gitDiff.syncDialog.forceConfirmContent', {
              local: localBranch,
              target: pushTargetLabel,
            })}
          </div>
        </Modal>
      )}
    </>
  );
};
