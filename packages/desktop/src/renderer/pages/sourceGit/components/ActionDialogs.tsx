/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Checkbox, Input, Modal, Radio } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { GitResetMode } from '@/common/types/sourceControl/operationTypes';
import type { GitWorkbenchRef } from '@/common/types/sourceControl/workbenchTypes';

export type SourceGitDialogState =
  | null
  | { kind: 'createBranch'; startPoint: string }
  | { kind: 'renameBranch'; ref: GitWorkbenchRef }
  | { kind: 'createTag'; target: string }
  | { kind: 'saveStash' }
  | { kind: 'reset'; target: string; subject: string }
  | { kind: 'reword'; hash: string; initialMessage: string };

export type ActionDialogsProps = {
  dialog: SourceGitDialogState;
  busy: boolean;
  onClose: () => void;
  onCreateBranch: (name: string, startPoint: string, checkoutAfter: boolean) => Promise<void>;
  onRenameBranch: (ref: GitWorkbenchRef, newName: string) => Promise<void>;
  onCreateTag: (name: string, target: string) => Promise<void>;
  onSaveStash: (message: string, includeUntracked: boolean) => Promise<void>;
  onReset: (target: string, mode: GitResetMode) => Promise<void>;
  onReword: (hash: string, message: string) => Promise<void>;
};

/**
 * Shared modal dialogs for SourceGit branch, tag, stash, reset, and commit reword actions.
 */
export const ActionDialogs: React.FC<ActionDialogsProps> = ({
  dialog,
  busy,
  onClose,
  onCreateBranch,
  onRenameBranch,
  onCreateTag,
  onSaveStash,
  onReset,
  onReword,
}) => {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [flag, setFlag] = useState(true);
  const [resetMode, setResetMode] = useState<GitResetMode>('mixed');

  useEffect(() => {
    if (!dialog) return;
    if (dialog.kind === 'renameBranch') setText(dialog.ref.name);
    else if (dialog.kind === 'reword') setText(dialog.initialMessage);
    else setText('');
    setFlag(true);
    setResetMode('mixed');
  }, [dialog]);

  if (!dialog) return null;

  if (dialog.kind === 'createBranch') {
    return (
      <Modal
        visible
        title={t('sourceGit.dialog.createBranchTitle')}
        okText={t('common.create')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ disabled: !text.trim() }}
        onCancel={onClose}
        onOk={async () => {
          await onCreateBranch(text.trim(), dialog.startPoint, flag);
          onClose();
        }}
      >
        <div className='flex flex-col gap-10px'>
          <div className='text-12px text-t-secondary'>
            {t('sourceGit.dialog.startPoint')}: <code>{dialog.startPoint}</code>
          </div>
          <Input autoFocus value={text} onChange={setText} placeholder={t('sourceGit.dialog.branchNamePlaceholder')} />
          <Checkbox checked={flag} onChange={setFlag}>
            {t('sourceGit.dialog.checkoutAfterCreate')}
          </Checkbox>
        </div>
      </Modal>
    );
  }

  if (dialog.kind === 'renameBranch') {
    return (
      <Modal
        visible
        title={t('sourceGit.dialog.renameBranchTitle')}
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
        <Input autoFocus value={text} onChange={setText} placeholder={t('sourceGit.dialog.branchNamePlaceholder')} />
      </Modal>
    );
  }

  if (dialog.kind === 'createTag') {
    return (
      <Modal
        visible
        title={t('sourceGit.dialog.createTagTitle')}
        okText={t('common.create')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        okButtonProps={{ disabled: !text.trim() }}
        onCancel={onClose}
        onOk={async () => {
          await onCreateTag(text.trim(), dialog.target);
          onClose();
        }}
      >
        <div className='flex flex-col gap-10px'>
          <div className='text-12px text-t-secondary'>
            {t('sourceGit.dialog.targetCommit')}: <code>{dialog.target.slice(0, 10)}</code>
          </div>
          <Input autoFocus value={text} onChange={setText} placeholder={t('sourceGit.dialog.tagNamePlaceholder')} />
        </div>
      </Modal>
    );
  }

  if (dialog.kind === 'saveStash') {
    return (
      <Modal
        visible
        title={t('sourceGit.dialog.saveStashTitle')}
        okText={t('sourceGit.toolbar.stash')}
        cancelText={t('common.cancel')}
        confirmLoading={busy}
        onCancel={onClose}
        onOk={async () => {
          await onSaveStash(text.trim() || 'WIP', flag);
          onClose();
        }}
      >
        <div className='flex flex-col gap-10px'>
          <Input
            autoFocus
            value={text}
            onChange={setText}
            placeholder={t('sourceGit.dialog.stashMessagePlaceholder')}
          />
          <Checkbox checked={flag} onChange={setFlag}>
            {t('sourceGit.dialog.includeUntracked')}
          </Checkbox>
        </div>
      </Modal>
    );
  }

  if (dialog.kind === 'reset') {
    return (
      <Modal
        visible
        title={t('sourceGit.dialog.resetTitle')}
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
            <Radio value='soft'>{t('sourceGit.dialog.resetSoft')}</Radio>
            <Radio value='mixed'>{t('sourceGit.dialog.resetMixed')}</Radio>
            <Radio value='hard'>{t('sourceGit.dialog.resetHard')}</Radio>
          </Radio.Group>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      visible
      title={t('sourceGit.dialog.rewordTitle')}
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
        autoSize={{ minRows: 3, maxRows: 8 }}
        value={text}
        onChange={setText}
        placeholder={t('sourceGit.dialog.rewordPlaceholder')}
      />
    </Modal>
  );
};
