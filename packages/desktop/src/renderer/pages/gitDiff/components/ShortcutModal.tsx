/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Modal, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';

export type ShortcutModalProps = {
  visible: boolean;
  onClose: () => void;
};

const SHORTCUT_ITEMS: ReadonlyArray<{ keyLabel: string; descKey: string }> = [
  { keyLabel: 'F7 / Shift+F7', descKey: 'gitDiff.shortcuts.nextPrevChange' },
  { keyLabel: '↑ / ↓ · Space', descKey: 'gitDiff.shortcuts.navigateFiles' },
  { keyLabel: 'Alt+N', descKey: 'gitDiff.workingCopy.nextReview' },
  { keyLabel: 'Alt+V', descKey: 'gitDiff.shortcuts.toggleSplit' },
  { keyLabel: 'Ctrl+F', descKey: 'gitDiff.shortcuts.findInDiff' },
  { keyLabel: 'Ctrl+K', descKey: 'gitDiff.shortcuts.focusCommit' },
  { keyLabel: 'Ctrl+Enter', descKey: 'gitDiff.shortcuts.commit' },
  { keyLabel: 'Ctrl+Alt+K', descKey: 'gitDiff.shortcuts.commitAndPush' },
  { keyLabel: 'Ctrl+S', descKey: 'gitDiff.shortcuts.saveEdit' },
  { keyLabel: 'Ctrl+Z', descKey: 'gitDiff.shortcuts.undoRollback' },
  { keyLabel: 'Ctrl+/', descKey: 'gitDiff.shortcuts.showShortcuts' },
];

/**
 * DiffCode-style Keyboard Shortcuts cheat-sheet (`Ctrl+/`).
 */
export const ShortcutModal: React.FC<ShortcutModalProps> = ({ visible, onClose }) => {
  const { t } = useTranslation();
  return (
    <Modal visible={visible} title={t('gitDiff.shortcuts.title')} footer={null} onCancel={onClose}>
      <div className='flex flex-col gap-8px' data-testid='gitdiff-shortcuts-modal'>
        {SHORTCUT_ITEMS.map((item) => (
          <div
            key={item.keyLabel}
            className='flex items-center justify-between gap-12px py-4px border-b border-solid border-[var(--border-base)] last:border-b-0'
          >
            <span className='text-13px text-t-primary'>{t(item.descKey)}</span>
            <Tag size='small' className='font-mono'>
              {item.keyLabel}
            </Tag>
          </div>
        ))}
      </div>
    </Modal>
  );
};
