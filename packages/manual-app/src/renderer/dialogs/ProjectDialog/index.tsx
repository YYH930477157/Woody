/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Button, Message, Modal, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import { projectCalls } from '../../../shared/calls';
import type { FolderLook, Project } from '../../../shared/types';
import { appError } from '../../hooks/appError';
import FoldersStep, { useLook, type Folders } from './FoldersStep';
import styles from './ProjectDialog.module.css';
import WritingStep, { type Order } from './WritingStep';

const K = 'manualApp.project';
/** The folder of a file, with either kind of separator. */
const folderOf = (file: string): string => file.replace(/[\\/][^\\/]*$/, '');
const lastPart = (folder: string): string => folder.split(/[\\/]/).findLast(Boolean) ?? '';

export type ProjectDialogProps = {
  /** Null for a new one. */
  project: Project | null;
  /** `folders` only changes the folders of a project; `writing` starts its manual. */
  opensAt: 'new' | 'folders' | 'writing';
  hasModel: boolean;
  onClose: () => void;
  onSaved: (project: Project) => void;
  onStarted: (project: Project) => void;
  onModel: () => void;
};

/** Makes a project out of a folder of code, and starts the manual for it. */
export default function ProjectDialog({
  project: given,
  opensAt,
  hasModel,
  onClose,
  onSaved,
  onStarted,
  onModel,
}: ProjectDialogProps) {
  const { t } = useTranslation();
  const [project, setProject] = useState(given);
  const [step, setStep] = useState<'folders' | 'writing'>(opensAt === 'writing' ? 'writing' : 'folders');
  const [folders, setFolders] = useState<Folders>({
    name: given?.name ?? '',
    code: given?.code ?? '',
    requirements: given?.requirements ?? '',
  });
  const [order, setOrder] = useState<Order>(null);
  const [busy, setBusy] = useState(false);
  const code = useLook(folders.code, 'code');
  const requirements = useLook(folders.requirements, 'requirements');
  const { data: state } = useSWR(step === 'writing' && project ? `manual-app/start/${project.id}` : null, () =>
    ipcBridge.manualRun.state.invoke({ team_id: project!.id })
  );
  // The folder is mostly named after the product.
  const name = folders.name.trim() || lastPart(folders.code.trim());
  const isComplete = Boolean(code?.exists && name && (!folders.requirements.trim() || requirements?.exists));

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      console.error('[ManualApp] the project dialog failed:', error);
      Message.error(appError(t, error));
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    act(async () => {
      const saved = await projectCalls.save.invoke({
        ...(project ? { id: project.id } : {}),
        name,
        code: folders.code.trim(),
        requirements: folders.requirements.trim(),
        output: project?.output ?? (await projectCalls.proposedOutput.invoke({ name })),
      });
      setProject(saved);
      setFolders((before) => ({ ...before, name: saved.name }));
      onSaved(saved);
      if (opensAt === 'folders') onClose();
      else setStep('writing');
    });
  const start = () =>
    act(async () => {
      if (!project || !order) return;
      const output = folderOf(order.output);
      const kept = output === project.output ? project : await projectCalls.save.invoke({ ...project, output });
      await ipcBridge.manualRun.start.invoke({ team_id: project.id, ...order });
      onStarted(kept);
    });

  const isWriting = step === 'writing';
  const title = isWriting ? 'writing' : opensAt === 'folders' ? 'folders' : 'new';
  return (
    <Modal
      visible
      className={styles.dialog}
      title={null}
      footer={null}
      maskClosable={false}
      closable={false}
      unmountOnExit
      onCancel={onClose}
    >
      {opensAt === 'new' && (
        <ol className={styles.where}>
          <li className={styles.on}>{t(`${K}.steps.folders`)}</li>
          <li className={isWriting ? styles.on : undefined}>{t(`${K}.steps.writing`)}</li>
        </ol>
      )}
      <div key={step} className={styles.slide} data-testid={`project-${step}`}>
        <h1>{t(`${K}.titles.${title}`)}</h1>
        {!isWriting && (
          <FoldersStep
            folders={{ ...folders, name: folders.name || (code?.exists ? name : '') }}
            code={code}
            requirements={requirements}
            onChange={setFolders}
          />
        )}
        {isWriting && project && state && (
          <WritingStep
            project={project}
            state={state}
            requirements={folders.requirements.trim() ? requirements : EMPTY}
            onOrder={setOrder}
          />
        )}
        {isWriting && !state && <Spin className='justify-self-center' />}
        {isWriting && !hasModel && (
          <Alert
            type='warning'
            content={t(`${K}.noModel`)}
            action={
              <Button size='small' onClick={onModel}>
                {t(`${K}.toModel`)}
              </Button>
            }
          />
        )}
      </div>
      <div className={styles.footer}>
        {isWriting && opensAt === 'new' && (
          <Button type='text' onClick={() => setStep('folders')}>
            {t(`${K}.back`)}
          </Button>
        )}
        <span />
        <Button onClick={onClose}>{t(isWriting && opensAt === 'new' ? `${K}.later` : 'common.cancel')}</Button>
        {isWriting ? (
          <Button
            type='primary'
            loading={busy}
            disabled={!order || !hasModel}
            data-testid='writing-start'
            onClick={() => void start()}
          >
            {t(`${K}.start`)}
          </Button>
        ) : (
          <Button
            type='primary'
            loading={busy}
            disabled={!isComplete}
            data-testid='project-next'
            onClick={() => void save()}
          >
            {t(opensAt === 'folders' ? 'common.save' : `${K}.next`)}
          </Button>
        )}
      </div>
    </Modal>
  );
}

/** No folder of requirements: there is nothing to look at, and nothing to wait for. */
const EMPTY: FolderLook = { exists: false, count: 0, more: false, lists: [], encrypted: false };
