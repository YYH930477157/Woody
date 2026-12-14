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

export type RemoteSyncDialogProps = {
  mode: 'pull' | 'push' | null;
  busy: boolean;
  workingTree: { branch: string | null; upstream: string | null } | null;
  remotes: GitRemote[];
  refs: GitWorkbenchRef[];
  onClose: () => void;
  onPull: (remote: string, remoteBranch: string, strategy: GitPullStrategy) => Promise<void>;
  onPush: (remote: string, remoteBranch: string, setUpstream: boolean) => Promise<void>;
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
 * Modal dialog for choosing target remote, remote branch, and options before Pull or Push.
 */
export const RemoteSyncDialog: React.FC<RemoteSyncDialogProps> = ({
  mode,
  busy,
  workingTree,
  remotes,
  refs,
  onClose,
  onPull,
  onPush,
}) => {
  const { t } = useTranslation();
  const localBranch = workingTree?.branch ?? '';
  const upstream = useMemo(() => splitUpstream(workingTree?.upstream, remotes), [workingTree?.upstream, remotes]);

  const initialRemote = upstream?.remote ?? defaultRemoteName(remotes);
  const [remote, setRemote] = useState(initialRemote);
  const [remoteBranch, setRemoteBranch] = useState(() =>
    mode ? pickDefaultBranch(mode, initialRemote, upstream, localBranch, refs) : ''
  );
  const [strategy, setStrategy] = useState<GitPullStrategy>('ff-only');
  const [setUpstream, setSetUpstream] = useState(() => !upstream);

  const latestRef = useRef({ upstream, localBranch, remotes, refs });
  latestRef.current = { upstream, localBranch, remotes, refs };

  useEffect(() => {
    if (!mode) return;
    const {
      upstream: currentUpstream,
      localBranch: currentLocal,
      remotes: currentRemotes,
      refs: currentRefs,
    } = latestRef.current;
    const nextRemote = currentUpstream?.remote ?? defaultRemoteName(currentRemotes);
    setRemote(nextRemote);
    setRemoteBranch(pickDefaultBranch(mode, nextRemote, currentUpstream, currentLocal, currentRefs));
    setStrategy('ff-only');
    setSetUpstream(!currentUpstream);
  }, [mode]);

  const branchOptions = useMemo(() => remoteBranchesOf(refs, remote), [refs, remote]);
  const remoteSelectOptions = useMemo(() => remotes.map((r) => ({ label: r.name, value: r.name })), [remotes]);
  const branchSelectOptions = useMemo(() => branchOptions.map((b) => ({ label: b, value: b })), [branchOptions]);

  if (!mode) return null;

  const trimmedBranch = remoteBranch.trim();
  const noPullBranches = mode === 'pull' && branchOptions.length === 0;
  const isNewRemoteBranch = mode === 'push' && Boolean(trimmedBranch) && !branchOptions.includes(trimmedBranch);
  const isCurrentUpstream = Boolean(upstream && remote === upstream.remote && trimmedBranch === upstream.branch);
  const canSubmit = Boolean(localBranch && remote && trimmedBranch && !noPullBranches);

  const handleRemoteChange = (nextRemote: string) => {
    setRemote(nextRemote);
    setRemoteBranch(pickDefaultBranch(mode, nextRemote, upstream, localBranch, refs));
  };

  const title = mode === 'pull' ? t('sourceGit.syncDialog.pullTitle') : t('sourceGit.syncDialog.pushTitle');

  return (
    <Modal
      visible
      title={title}
      okText={title}
      cancelText={t('common.cancel')}
      confirmLoading={busy}
      okButtonProps={{ disabled: busy || !canSubmit }}
      onCancel={onClose}
      onOk={async () => {
        if (!canSubmit || busy) return;
        if (mode === 'pull') {
          await onPull(remote, trimmedBranch, strategy);
        } else {
          await onPush(remote, trimmedBranch, isCurrentUpstream ? false : setUpstream);
        }
        onClose();
      }}
    >
      <div className='flex flex-col gap-12px' data-testid='sourcegit-sync-dialog'>
        {mode === 'push' && (
          <div className='flex flex-col gap-4px'>
            <span className='text-12px text-t-secondary'>{t('sourceGit.syncDialog.localBranch')}</span>
            <div className='text-13px text-t-primary' data-testid='sourcegit-sync-local-branch'>
              <code>{localBranch}</code>
            </div>
          </div>
        )}

        <div className='flex flex-col gap-4px' data-testid='sourcegit-sync-remote-field'>
          <span className='text-12px text-t-secondary'>{t('sourceGit.syncDialog.remote')}</span>
          <Select
            className='w-full'
            aria-label={t('sourceGit.syncDialog.remote')}
            value={remote || undefined}
            disabled={busy || remotes.length === 0}
            onChange={(val) => handleRemoteChange(String(val ?? ''))}
            options={remoteSelectOptions}
          />
        </div>

        <div className='flex flex-col gap-4px' data-testid='sourcegit-sync-branch-field'>
          <span className='text-12px text-t-secondary'>{t('sourceGit.syncDialog.remoteBranch')}</span>
          {mode === 'pull' ? (
            <>
              <Select
                className='w-full'
                showSearch
                aria-label={t('sourceGit.syncDialog.remoteBranch')}
                value={remoteBranch || undefined}
                placeholder={t('sourceGit.syncDialog.remoteBranchPlaceholder')}
                disabled={busy || noPullBranches}
                onChange={(val) => setRemoteBranch(String(val ?? ''))}
                options={branchSelectOptions}
              />
              {noPullBranches && (
                <div className='text-12px text-warning' data-testid='sourcegit-sync-no-branches'>
                  {t('sourceGit.syncDialog.noRemoteBranches')}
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
                aria-label={t('sourceGit.syncDialog.remoteBranch')}
                value={remoteBranch || undefined}
                placeholder={t('sourceGit.syncDialog.remoteBranchPlaceholder')}
                disabled={busy}
                onChange={(val) => setRemoteBranch(val ? String(val) : '')}
                options={branchSelectOptions}
              />
              {isNewRemoteBranch && (
                <div className='text-12px text-t-secondary' data-testid='sourcegit-sync-new-branch'>
                  {t('sourceGit.syncDialog.newRemoteBranch')}
                </div>
              )}
            </>
          )}
        </div>

        {mode === 'pull' ? (
          <>
            <div className='flex flex-col gap-4px'>
              <span className='text-12px text-t-secondary'>{t('sourceGit.syncDialog.into')}</span>
              <div className='text-13px text-t-primary' data-testid='sourcegit-sync-into-branch'>
                <code>{localBranch}</code>
              </div>
            </div>

            <div className='flex flex-col gap-4px'>
              <span className='text-12px text-t-secondary'>{t('sourceGit.syncDialog.strategy')}</span>
              <Radio.Group
                direction='vertical'
                value={strategy}
                disabled={busy}
                onChange={(val) => setStrategy(val as GitPullStrategy)}
              >
                <Radio value='ff-only'>{t('sourceGit.syncDialog.ffOnly')}</Radio>
                <Radio value='rebase'>{t('sourceGit.syncDialog.rebase')}</Radio>
                <Radio value='merge'>{t('sourceGit.syncDialog.merge')}</Radio>
              </Radio.Group>
            </div>
          </>
        ) : (
          !isCurrentUpstream && (
            <Checkbox checked={setUpstream} disabled={busy} onChange={setSetUpstream}>
              {t('sourceGit.syncDialog.setUpstream')}
            </Checkbox>
          )
        )}
      </div>
    </Modal>
  );
};
