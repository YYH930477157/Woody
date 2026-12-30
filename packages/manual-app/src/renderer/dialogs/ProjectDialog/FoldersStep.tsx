/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Input } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { Check } from '@renderer/components/icons';
import { projectCalls } from '../../../shared/calls';
import type { FolderLook } from '../../../shared/types';
import FolderField from '../../components/FolderField';
import styles from './ProjectDialog.module.css';

/** Typing a path must not search a folder for every letter. */
const TYPING_MS = 350;

export type Folders = { name: string; code: string; requirements: string };
type Looked = { folder: string; look: FolderLook };

/** What is in the folder chosen; null while it is being looked at. */
export function useLook(folder: string, kind: 'code' | 'requirements'): FolderLook | null {
  const [looked, setLooked] = useState<Looked | null>(null);
  const wanted = folder.trim();
  useEffect(() => {
    if (!wanted) return undefined;
    let isWanted = true;
    const timer = setTimeout(() => {
      projectCalls.look
        .invoke({ folder: wanted, kind })
        .then((look) => isWanted && setLooked({ folder: wanted, look }))
        .catch((error: unknown) => console.error('[ManualApp] looking into a folder failed:', error));
    }, TYPING_MS);
    return () => {
      isWanted = false;
      clearTimeout(timer);
    };
  }, [wanted, kind]);
  return looked?.folder === wanted ? looked.look : null;
}

function Found({ folder, look, kind }: { folder: string; look: FolderLook | null; kind: 'code' | 'requirements' }) {
  const { t } = useTranslation();
  const text = (key: string, values?: Record<string, number>) => t(`manualApp.project.${kind}.${key}`, values);
  if (!folder.trim()) return <p className={styles.got}>{text('hint')}</p>;
  if (!look) return <p className={`${styles.got} ${styles.busy}`}>{t('manualApp.project.looking')}</p>;
  if (!look.exists) return <p className={`${styles.got} ${styles.wrong}`}>{t('manualApp.project.noFolder')}</p>;
  if (look.encrypted) return <p className={`${styles.got} ${styles.wrong}`}>{t('manualApp.project.encrypted')}</p>;
  if (look.count === 0) return <p className={`${styles.got} ${styles.wrong}`}>{text('nothing')}</p>;
  const values = { count: look.count, lists: look.lists.length };
  return (
    <p className={`${styles.got} ${styles.ok}`} data-testid={`project-${kind}-found`}>
      <Check theme='outline' size='15' fill='currentColor' />
      {text(look.more ? 'many' : look.lists.length > 0 ? 'withLists' : 'found', values)}
    </p>
  );
}

/** Which code a manual is written from, and where the requirement documents are. */
export default function FoldersStep({
  folders,
  code,
  requirements,
  onChange,
}: {
  folders: Folders;
  code: FolderLook | null;
  requirements: FolderLook | null;
  onChange: (folders: Folders) => void;
}) {
  const { t } = useTranslation();
  const K = 'manualApp.project';
  return (
    <>
      <div>
        <h2>{t(`${K}.code.title`)}</h2>
        <FolderField
          value={folders.code}
          label={t(`${K}.code.title`)}
          placeholder={t(`${K}.code.placeholder`)}
          testId='project-code'
          onChange={(next) => onChange({ ...folders, code: next })}
        />
        <Found folder={folders.code} look={code} kind='code' />
      </div>
      <div>
        <h2>
          {t(`${K}.requirements.title`)}
          <small>{t(`${K}.optional`)}</small>
        </h2>
        <FolderField
          value={folders.requirements}
          label={t(`${K}.requirements.title`)}
          placeholder={t(`${K}.requirements.placeholder`)}
          testId='project-requirements'
          onChange={(next) => onChange({ ...folders, requirements: next })}
        />
        <Found folder={folders.requirements} look={requirements} kind='requirements' />
      </div>
      <div>
        <h2>{t(`${K}.name`)}</h2>
        <Input
          value={folders.name}
          maxLength={80}
          placeholder={t(`${K}.namePlaceholder`)}
          aria-label={t(`${K}.name`)}
          data-testid='project-name'
          onChange={(name) => onChange({ ...folders, name })}
        />
      </div>
    </>
  );
}
