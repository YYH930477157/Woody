/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Button, Empty, Input, Message, Popconfirm, Tag } from '@arco-design/web-react';
import { Delete, Plus } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { CodebaseMemoryInspection } from '@/common/types/codebaseMemory/types';
import {
  expertIssue,
  MODULE_EXPERTS_LIMIT,
  normalizeExpertPath,
  parseExpertPaths,
  type ModuleExpert,
  type ModuleExpertsFile,
} from '@/common/types/team/moduleExperts';
import styles from './DependencyView.module.css';

type ExpertOwnershipPaneProps = {
  inspection: CodebaseMemoryInspection;
  selectedNodeId: string | null;
  busy: boolean;
  onSaveExperts: (next: ModuleExpertsFile) => Promise<boolean>;
  onRepairExperts: () => Promise<boolean>;
  onResetExperts: () => Promise<boolean>;
  onOpenExpertsFile: () => Promise<boolean>;
};

export const ExpertOwnershipPane: React.FC<ExpertOwnershipPaneProps> = ({
  inspection,
  selectedNodeId,
  busy,
  onSaveExperts,
  onRepairExperts,
  onResetExperts,
  onOpenExpertsFile,
}) => {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'experts' | 'folders'>('experts');
  const [pathDrafts, setPathDrafts] = useState<Record<string, string>>({});
  const [sharedDraft, setSharedDraft] = useState('');
  const [creating, setCreating] = useState(false);
  const [newExpert, setNewExpert] = useState({ id: '', name: '', summary: '', paths: '' });

  const { experts, shared, expertsError, cardStates, unownedDirs } = inspection;

  const commitExperts = async (nextExperts: ModuleExpert[], nextShared: string[] = shared) => {
    const ok = await onSaveExperts({ version: 1, experts: nextExperts, shared: nextShared });
    if (ok) Message.success(t('conversation.codebaseMemory.workbench.deps.savedToast'));
  };

  const addPathToExpert = async (expertId: string, rawInput: string) => {
    const additions = parseExpertPaths(rawInput);
    if (additions.length === 0) return;
    const nextExperts = experts.map((expert) =>
      expert.id === expertId ? { ...expert, paths: [...new Set([...expert.paths, ...additions])] } : expert
    );
    await commitExperts(nextExperts);
    setPathDrafts((prev) => ({ ...prev, [expertId]: '' }));
  };

  const removePathFromExpert = async (expertId: string, targetPath: string) => {
    const owner = experts.find((e) => e.id === expertId);
    if (!owner) return;
    if (owner.paths.length <= 1) {
      Message.warning(t('conversation.codebaseMemory.workbench.deps.minOnePath'));
      return;
    }
    const nextExperts = experts.map((expert) =>
      expert.id === expertId ? { ...expert, paths: expert.paths.filter((p) => p !== targetPath) } : expert
    );
    await commitExperts(nextExperts);
  };

  const deleteExpert = async (expertId: string) => {
    await commitExperts(experts.filter((e) => e.id !== expertId));
  };

  const addSharedPath = async (rawInput: string) => {
    const additions = parseExpertPaths(rawInput);
    if (additions.length === 0) return;
    await commitExperts(experts, [...new Set([...shared, ...additions])]);
    setSharedDraft('');
  };

  const removeSharedPath = async (targetPath: string) => {
    await commitExperts(
      experts,
      shared.filter((p) => p !== targetPath)
    );
  };

  const createExpert = async () => {
    const candidate: ModuleExpert = {
      id: newExpert.id.trim().toLowerCase(),
      name: newExpert.name.trim(),
      summary: newExpert.summary.trim() || newExpert.name.trim(),
      paths: parseExpertPaths(newExpert.paths),
    };
    const issue = expertIssue(candidate, experts);
    if (issue) {
      Message.warning(t(`team.experts.issues.${issue}`));
      return;
    }
    await commitExperts([...experts, candidate]);
    setCreating(false);
    setNewExpert({ id: '', name: '', summary: '', paths: '' });
  };

  const assignDir = async (dirPath: string, target: string) => {
    const normalized = normalizeExpertPath(dirPath);
    if (target === '__shared__') {
      await commitExperts(experts, [...new Set([...shared, normalized])]);
      return;
    }
    const nextExperts = experts.map((expert) =>
      expert.id === target ? { ...expert, paths: [...new Set([...expert.paths, normalized])] } : expert
    );
    await commitExperts(nextExperts);
  };

  return (
    <div className={styles.expertSide} data-testid='arch-expert-editor'>
      <div className={styles.sideHead}>
        <span className='font-600 text-12.5px text-t-primary'>
          {t('conversation.codebaseMemory.workbench.deps.editorTitle')}
        </span>
        <div className='flex items-center gap-4px'>
          <Button
            size='mini'
            type={mode === 'experts' ? 'primary' : 'secondary'}
            onClick={() => setMode('experts')}
            data-testid='arch-editor-mode-experts'
          >
            {t('conversation.codebaseMemory.workbench.deps.modeExperts')}
          </Button>
          <Button
            size='mini'
            type={mode === 'folders' ? 'primary' : 'secondary'}
            onClick={() => setMode('folders')}
            data-testid='arch-editor-mode-folders'
          >
            {t('conversation.codebaseMemory.workbench.deps.modeFolders')}
          </Button>
        </div>
      </div>

      <div className={styles.sideScroll}>
        {expertsError ? (
          <Alert
            type='warning'
            content={
              <div className='flex flex-col gap-6px'>
                <div>{t('conversation.codebaseMemory.modules.expertsUnreadable', { error: expertsError })}</div>
                <div className='text-12px text-t-secondary'>
                  {t('conversation.codebaseMemory.modules.expertsUnreadableHint')}
                </div>
                <div className='flex flex-wrap gap-6px'>
                  <Popconfirm
                    title={t('conversation.codebaseMemory.modules.repairExpertsConfirm')}
                    okText={t('common.confirm')}
                    cancelText={t('common.cancel')}
                    onOk={() => void onRepairExperts()}
                  >
                    <Button size='mini' type='primary' disabled={busy}>
                      {t('conversation.codebaseMemory.modules.repairExperts')}
                    </Button>
                  </Popconfirm>
                  <Button size='mini' disabled={busy} onClick={() => void onOpenExpertsFile()}>
                    {t('conversation.codebaseMemory.modules.openExpertsFile')}
                  </Button>
                  <Popconfirm
                    title={t('conversation.codebaseMemory.modules.resetExpertsConfirm')}
                    okText={t('common.confirm')}
                    cancelText={t('common.cancel')}
                    okButtonProps={{ status: 'danger' }}
                    onOk={() => void onResetExperts()}
                  >
                    <Button size='mini' status='danger' disabled={busy}>
                      {t('conversation.codebaseMemory.modules.resetExperts')}
                    </Button>
                  </Popconfirm>
                </div>
              </div>
            }
          />
        ) : mode === 'experts' ? (
          <>
            <div className='flex items-center justify-between'>
              <span className='text-11.5px text-t-tertiary'>
                {t('conversation.codebaseMemory.workbench.deps.expertCount', {
                  count: experts.length,
                  limit: MODULE_EXPERTS_LIMIT,
                })}
              </span>
              {!creating && experts.length < MODULE_EXPERTS_LIMIT && (
                <Button
                  size='mini'
                  type='outline'
                  icon={<Plus size='12' />}
                  disabled={busy}
                  data-testid='arch-add-expert-btn'
                  onClick={() => setCreating(true)}
                >
                  {t('team.experts.add')}
                </Button>
              )}
            </div>

            {creating && (
              <div className={styles.expertCard} data-testid='arch-new-expert-form'>
                <Input
                  size='mini'
                  placeholder={t('team.experts.fields.name')}
                  value={newExpert.name}
                  onChange={(name) => setNewExpert((prev) => ({ ...prev, name }))}
                />
                <Input
                  size='mini'
                  placeholder={t('team.experts.fields.id')}
                  value={newExpert.id}
                  onChange={(id) => setNewExpert((prev) => ({ ...prev, id }))}
                />
                <Input
                  size='mini'
                  placeholder={t('team.experts.fields.summary')}
                  value={newExpert.summary}
                  onChange={(summary) => setNewExpert((prev) => ({ ...prev, summary }))}
                />
                <Input
                  size='mini'
                  placeholder={t('conversation.codebaseMemory.workbench.deps.pathInputPlaceholder')}
                  value={newExpert.paths}
                  onChange={(paths) => setNewExpert((prev) => ({ ...prev, paths }))}
                />
                <div className='flex justify-end gap-6px'>
                  <Button size='mini' onClick={() => setCreating(false)}>
                    {t('common.cancel')}
                  </Button>
                  <Button size='mini' type='primary' disabled={busy} onClick={() => void createExpert()}>
                    {t('common.save')}
                  </Button>
                </div>
              </div>
            )}

            {experts.map((expert) => {
              const cardState = cardStates[expert.id] ?? 'nobrief';
              const isSelected = selectedNodeId === `expert:${expert.id}`;
              return (
                <div
                  key={expert.id}
                  className={classNames(styles.expertCard, isSelected && styles.expertCardActive)}
                  data-testid={`arch-expert-card-${expert.id}`}
                >
                  <div className='flex items-center justify-between gap-6px'>
                    <div className='min-w-0 truncate'>
                      <span className='font-600 text-12.5px text-t-primary'>{expert.name}</span>{' '}
                      <span className='font-mono text-11px text-t-tertiary'>({expert.id})</span>
                    </div>
                    <div className='flex items-center gap-4px shrink-0'>
                      <Tag
                        size='small'
                        color={cardState === 'ready' ? 'green' : cardState === 'stale' ? 'orange' : undefined}
                      >
                        {t(`conversation.codebaseMemory.modules.states.${cardState}`)}
                      </Tag>
                      <Popconfirm
                        title={t('conversation.codebaseMemory.workbench.deps.deleteExpertConfirm', {
                          name: expert.name,
                        })}
                        okText={t('common.confirm')}
                        cancelText={t('common.cancel')}
                        okButtonProps={{ status: 'danger' }}
                        onOk={() => void deleteExpert(expert.id)}
                      >
                        <Button size='mini' type='text' status='danger' disabled={busy} icon={<Delete size='12' />} />
                      </Popconfirm>
                    </div>
                  </div>
                  <div className='text-11.5px text-t-secondary'>{expert.summary}</div>
                  <div className={styles.pathChips}>
                    {expert.paths.map((filePath) => (
                      <Tag
                        key={filePath}
                        size='small'
                        closable={!busy && expert.paths.length > 1}
                        onClose={() => void removePathFromExpert(expert.id, filePath)}
                      >
                        <span className='font-mono text-11px'>{filePath}</span>
                      </Tag>
                    ))}
                  </div>
                  <div className='flex items-center gap-4px'>
                    <Input
                      size='mini'
                      value={pathDrafts[expert.id] ?? ''}
                      disabled={busy}
                      placeholder={t('conversation.codebaseMemory.workbench.deps.pathInputPlaceholder')}
                      onChange={(value) => setPathDrafts((prev) => ({ ...prev, [expert.id]: value }))}
                      onPressEnter={() => void addPathToExpert(expert.id, pathDrafts[expert.id] ?? '')}
                    />
                    <Button
                      size='mini'
                      disabled={busy || !(pathDrafts[expert.id] ?? '').trim()}
                      onClick={() => void addPathToExpert(expert.id, pathDrafts[expert.id] ?? '')}
                    >
                      <Plus size='12' />
                    </Button>
                  </div>
                </div>
              );
            })}

            {/* Shared files manager (e.g. obis_table.c, mtask.c, ic01) */}
            <div className={styles.expertCard} data-testid='arch-shared-card'>
              <div className='font-600 text-12px text-t-primary'>
                {t('conversation.codebaseMemory.workbench.deps.sharedTitle')}
              </div>
              <div className='text-11px text-t-tertiary'>
                {t('conversation.codebaseMemory.workbench.deps.sharedHint')}
              </div>
              <div className={styles.pathChips}>
                {shared.length === 0 ? (
                  <span className='text-11px text-t-tertiary'>
                    {t('conversation.codebaseMemory.workbench.deps.sharedEmpty')}
                  </span>
                ) : (
                  shared.map((filePath) => (
                    <Tag key={filePath} size='small' closable={!busy} onClose={() => void removeSharedPath(filePath)}>
                      <span className='font-mono text-11px'>{filePath}</span>
                    </Tag>
                  ))
                )}
              </div>
              <div className='flex items-center gap-4px'>
                <Input
                  size='mini'
                  value={sharedDraft}
                  disabled={busy}
                  placeholder={t('conversation.codebaseMemory.workbench.deps.sharedInputPlaceholder')}
                  onChange={setSharedDraft}
                  onPressEnter={() => void addSharedPath(sharedDraft)}
                  data-testid='arch-shared-input'
                />
                <Button
                  size='mini'
                  disabled={busy || !sharedDraft.trim()}
                  data-testid='arch-shared-add'
                  onClick={() => void addSharedPath(sharedDraft)}
                >
                  <Plus size='12' />
                </Button>
              </div>
            </div>
          </>
        ) : unownedDirs.length === 0 ? (
          <Empty description={t('conversation.codebaseMemory.workbench.deps.allAssigned')} />
        ) : (
          <>
            <div className='text-11.5px text-t-secondary'>
              {t('conversation.codebaseMemory.workbench.deps.unownedDirsHint')}
            </div>
            {unownedDirs.map((dir) => (
              <div key={dir.path} className={styles.expertCard} data-testid={`arch-unowned-dir-${dir.path}`}>
                <div className='flex items-center justify-between gap-6px'>
                  <span className='font-mono font-600 text-12px text-t-primary truncate'>{dir.path}</span>
                  <Tag size='small'>{dir.filesCount}</Tag>
                </div>
                <div className='text-11px font-mono text-t-tertiary truncate'>{dir.sampleFiles.join(', ')}</div>
                <div className='flex flex-wrap gap-4px'>
                  {experts.map((expert) => (
                    <Button
                      key={expert.id}
                      size='mini'
                      disabled={busy}
                      onClick={() => void assignDir(dir.path, expert.id)}
                    >
                      → {expert.name}
                    </Button>
                  ))}
                  <Button
                    size='mini'
                    disabled={busy}
                    data-testid={`arch-assign-shared-${dir.path}`}
                    onClick={() => void assignDir(dir.path, '__shared__')}
                  >
                    → shared
                  </Button>
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
};
