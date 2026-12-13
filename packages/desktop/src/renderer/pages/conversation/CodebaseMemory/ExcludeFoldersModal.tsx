/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Empty, Input, Modal, Select, Spin, Tag } from '@arco-design/web-react';
import { FolderClose, Plus, Search } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { CodebaseMemoryConfig, CodebaseMemoryDirectoryItem } from '@/common/types/codebaseMemory/types';

export type ExcludeFoldersModalProps = {
  visible: boolean;
  repoPath: string;
  config: CodebaseMemoryConfig;
  defaultExcludeLibraries?: boolean;
  saving?: boolean;
  canStartIndex?: boolean;
  onCancel: () => void;
  onSave: (nextConfig: CodebaseMemoryConfig, startIndex: boolean) => Promise<void> | void;
};

const normalizePath = (raw: string): string =>
  raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');

const REASON_KEY: Record<NonNullable<CodebaseMemoryDirectoryItem['autoReason']>, string> = {
  project: 'conversation.codebaseMemory.scopeModal.reasons.project',
  driver: 'conversation.codebaseMemory.scopeModal.reasons.driver',
  thirdparty: 'conversation.codebaseMemory.scopeModal.reasons.thirdparty',
  build: 'conversation.codebaseMemory.scopeModal.reasons.build',
};

/**
 * Visual configuration dialog for Codebase Memory indexing scope, excluded directories,
 * and CPU worker concurrency cap.
 */
export const ExcludeFoldersModal: React.FC<ExcludeFoldersModalProps> = ({
  visible,
  repoPath,
  config,
  defaultExcludeLibraries = true,
  saving = false,
  canStartIndex = false,
  onCancel,
  onSave,
}) => {
  const { t } = useTranslation();
  const [localConfig, setLocalConfig] = useState<CodebaseMemoryConfig>(config);
  const [dirs, setDirs] = useState<CodebaseMemoryDirectoryItem[]>([]);
  const [loadingDirs, setLoadingDirs] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [filterText, setFilterText] = useState('');
  const [customPath, setCustomPath] = useState('');
  const latestConfigRef = useRef(config);
  latestConfigRef.current = config;

  useEffect(() => {
    if (!visible) return;
    setLocalConfig(latestConfigRef.current);
    setFilterText('');
    setCustomPath('');
    const listDirs = ipcBridge.codebaseMemory?.listDirs?.invoke;
    if (!listDirs || !repoPath) {
      setDirs([]);
      return;
    }
    let cancelled = false;
    setLoadingDirs(true);
    setLoadError(undefined);
    void listDirs({ repoPath })
      .then((items) => {
        if (!cancelled) setDirs(items);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : String(error));
      })
      .finally(() => {
        if (!cancelled) setLoadingDirs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, repoPath]);

  const excludeLibraries = localConfig.excludeLibraries ?? defaultExcludeLibraries;
  const excludeList = localConfig.excludePaths ?? [];
  const includeList = localConfig.includePaths ?? [];

  const excludeSet = useMemo(() => new Set(excludeList.map((p) => p.toLowerCase())), [excludeList]);
  const includeSet = useMemo(() => new Set(includeList.map((p) => p.toLowerCase())), [includeList]);

  const isAutoExcluded = (item: CodebaseMemoryDirectoryItem): boolean => {
    if (!item.autoExcluded) return false;
    if (item.autoReason === 'build') return true;
    return excludeLibraries;
  };

  const resolvedDirs = useMemo(() => {
    const effectiveSkippedByPath = new Map<string, boolean>();
    return dirs.map((item) => {
      const lower = item.path.toLowerCase();
      const slash = lower.lastIndexOf('/');
      const parentLower = slash > 0 ? lower.slice(0, slash) : '';
      const manualExcluded = excludeSet.has(lower);
      const forceIncluded = includeSet.has(lower);
      const autoSkipped = isAutoExcluded(item);
      const ancestorSkipped = parentLower ? effectiveSkippedByPath.get(parentLower) === true : false;
      const effectiveSkipped = !forceIncluded && (manualExcluded || autoSkipped || ancestorSkipped);
      effectiveSkippedByPath.set(lower, effectiveSkipped);
      return {
        item,
        manualExcluded,
        forceIncluded,
        autoSkipped,
        ancestorSkipped,
        effectiveSkipped,
      };
    });
  }, [dirs, excludeSet, includeSet, excludeLibraries]);

  const filteredDirs = useMemo(() => {
    const needle = filterText.trim().toLowerCase();
    if (!needle) return resolvedDirs;
    return resolvedDirs.filter((entry) => entry.item.path.toLowerCase().includes(needle));
  }, [resolvedDirs, filterText]);

  const includedCount = resolvedDirs.filter((entry) => !entry.effectiveSkipped).length;
  const skippedCount = resolvedDirs.length - includedCount;

  const updateLists = (nextExcludes: string[], nextIncludes: string[]) => {
    const { excludePaths: _e, includePaths: _i, ...rest } = localConfig;
    setLocalConfig({
      ...rest,
      ...(nextExcludes.length > 0 ? { excludePaths: nextExcludes } : {}),
      ...(nextIncludes.length > 0 ? { includePaths: nextIncludes } : {}),
    });
  };

  const toggleDirectoryScan = (entry: (typeof resolvedDirs)[number], shouldScan: boolean) => {
    const target = entry.item.path;
    const lower = target.toLowerCase();
    const nextExcludes = excludeList.filter((p) => p.toLowerCase() !== lower);
    const nextIncludes = includeList.filter((p) => p.toLowerCase() !== lower);

    if (shouldScan) {
      // User wants this directory included in scan.
      if (entry.autoSkipped || entry.ancestorSkipped) {
        nextIncludes.push(target);
      }
    } else {
      // User wants this directory skipped.
      if (!entry.autoSkipped && !entry.ancestorSkipped) {
        nextExcludes.push(target);
      }
    }
    updateLists(nextExcludes, nextIncludes);
  };

  const handleAddCustomExclude = () => {
    const normalized = normalizePath(customPath);
    if (!normalized || normalized.includes('..')) return;
    const lower = normalized.toLowerCase();
    const nextExcludes = excludeSet.has(lower) ? excludeList : [...excludeList, normalized];
    const nextIncludes = includeList.filter((p) => p.toLowerCase() !== lower);
    updateLists(nextExcludes, nextIncludes);
    setCustomPath('');
  };

  const handleRemoveCustomExclude = (target: string) => {
    const lower = target.toLowerCase();
    updateLists(
      excludeList.filter((p) => p.toLowerCase() !== lower),
      includeList
    );
  };

  const finalizeConfig = (): CodebaseMemoryConfig => ({
    ...localConfig,
    enabled: localConfig.enabled || canStartIndex,
  });

  return (
    <Modal
      visible={visible}
      title={t('conversation.codebaseMemory.scopeModal.title')}
      style={{ width: 640, maxWidth: '92vw' }}
      onCancel={onCancel}
      footer={
        <div className='flex items-center justify-between gap-8px'>
          <span className='text-12px text-t-tertiary'>
            {t('conversation.codebaseMemory.scopeModal.summary', {
              included: includedCount,
              skipped: skippedCount,
            })}
          </span>
          <div className='flex items-center gap-8px'>
            <Button size='small' disabled={saving} onClick={onCancel}>
              {t('common.cancel')}
            </Button>
            <Button
              size='small'
              loading={saving}
              data-testid='codebase-scope-save'
              onClick={() => void onSave(localConfig, false)}
            >
              {t('common.save')}
            </Button>
            {canStartIndex && (
              <Button
                size='small'
                type='primary'
                loading={saving}
                data-testid='codebase-scope-save-and-index'
                onClick={() => void onSave(finalizeConfig(), true)}
              >
                {t('conversation.codebaseMemory.scopeModal.saveAndIndex')}
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className='flex flex-col gap-12px' data-testid='codebase-scope-modal'>
        {/* Top settings: Mode, Workers, Business-code-only */}
        <div className='flex flex-col gap-10px p-10px rounded-8px bg-2 border border-solid border-[var(--border-base)]'>
          <div className='grid grid-cols-2 gap-10px'>
            <div className='flex flex-col gap-4px'>
              <span className='text-12px font-500 text-t-secondary'>{t('conversation.codebaseMemory.mode')}</span>
              <Select
                size='small'
                aria-label={t('conversation.codebaseMemory.mode')}
                value={localConfig.mode}
                disabled={saving}
                onChange={(mode: 'fast' | 'moderate' | 'full') => setLocalConfig({ ...localConfig, mode })}
                options={[
                  { value: 'fast', label: t('conversation.codebaseMemory.modes.fast') },
                  { value: 'moderate', label: t('conversation.codebaseMemory.modes.moderate') },
                  { value: 'full', label: t('conversation.codebaseMemory.modes.full') },
                ]}
              />
            </div>

            <div className='flex flex-col gap-4px'>
              <span className='text-12px font-500 text-t-secondary'>{t('conversation.codebaseMemory.workers')}</span>
              <Select
                size='small'
                aria-label={t('conversation.codebaseMemory.workers')}
                value={localConfig.workers ?? 0}
                disabled={saving}
                data-testid='codebase-scope-workers'
                onChange={(value: number) => {
                  const { workers: _prev, ...rest } = localConfig;
                  setLocalConfig(value > 0 ? { ...rest, workers: value } : rest);
                }}
                options={[
                  { value: 0, label: t('conversation.codebaseMemory.workerOptions.auto') },
                  { value: 1, label: t('conversation.codebaseMemory.workerOptions.one') },
                  { value: 2, label: t('conversation.codebaseMemory.workerOptions.two') },
                  { value: 4, label: t('conversation.codebaseMemory.workerOptions.four') },
                  { value: 8, label: t('conversation.codebaseMemory.workerOptions.eight') },
                ]}
              />
            </div>
          </div>

          <div className='flex flex-col gap-2px'>
            <Checkbox
              checked={excludeLibraries}
              disabled={saving}
              data-testid='codebase-scope-exclude-libraries'
              onChange={(checked) => setLocalConfig({ ...localConfig, excludeLibraries: checked })}
            >
              <span className='text-12px font-500 text-t-primary'>
                {t('conversation.codebaseMemory.excludeLibraries')}
              </span>
            </Checkbox>
            <div className='text-11px text-t-tertiary ps-20px'>
              {t('conversation.codebaseMemory.excludeLibrariesHint')}
            </div>
          </div>
        </div>

        {/* Visual directory tree */}
        <div className='flex flex-col gap-6px'>
          <div className='flex items-center justify-between gap-8px'>
            <span className='text-12px font-600 text-t-primary'>
              {t('conversation.codebaseMemory.scopeModal.directoryListTitle')}
            </span>
            <Input
              size='mini'
              allowClear
              className='w-220px'
              prefix={<Search size='12' />}
              value={filterText}
              onChange={setFilterText}
              placeholder={t('conversation.codebaseMemory.scopeModal.filterPlaceholder')}
            />
          </div>

          {loadError && <Alert type='error' content={loadError} />}

          <div className='h-280px overflow-y-auto rounded-8px border border-solid border-[var(--border-base)] bg-1 p-6px flex flex-col gap-2px'>
            {loadingDirs ? (
              <div className='h-full flex items-center justify-center'>
                <Spin />
              </div>
            ) : filteredDirs.length === 0 ? (
              <div className='h-full flex items-center justify-center'>
                <Empty description={t('conversation.codebaseMemory.scopeModal.noDirs')} />
              </div>
            ) : (
              filteredDirs.map((entry) => {
                const { item, effectiveSkipped, manualExcluded, autoSkipped, ancestorSkipped, forceIncluded } = entry;
                const indentPx = (item.depth - 1) * 18;
                return (
                  <div
                    key={item.path}
                    className='flex items-center justify-between gap-8px px-8px py-5px rounded-6px hover:bg-fill-1 text-12px'
                    style={{ paddingLeft: `${8 + indentPx}px` }}
                    data-testid={`codebase-dir-row-${item.path}`}
                  >
                    <div className='flex items-center gap-6px min-w-0 flex-1'>
                      <Checkbox
                        checked={!effectiveSkipped}
                        disabled={saving}
                        aria-label={item.path}
                        data-testid={`codebase-dir-check-${item.path}`}
                        onChange={(checked) => toggleDirectoryScan(entry, checked)}
                      />
                      <FolderClose size='13' className='shrink-0 text-t-tertiary' />
                      <span
                        className={`font-mono truncate ${effectiveSkipped ? 'text-t-tertiary line-through' : 'text-t-primary'}`}
                        title={item.path}
                      >
                        {item.path}
                      </span>
                    </div>

                    <div className='flex items-center gap-4px shrink-0'>
                      {forceIncluded ? (
                        <Tag size='small' color='arcoblue'>
                          {t('conversation.codebaseMemory.scopeModal.statusForceIncluded')}
                        </Tag>
                      ) : manualExcluded ? (
                        <Tag size='small' color='red'>
                          {t('conversation.codebaseMemory.scopeModal.statusManualSkipped')}
                        </Tag>
                      ) : autoSkipped ? (
                        <Tag size='small' color='orange'>
                          {item.autoReason
                            ? t(REASON_KEY[item.autoReason])
                            : t('conversation.codebaseMemory.scopeModal.statusAutoSkipped')}
                        </Tag>
                      ) : ancestorSkipped ? (
                        <Tag size='small' color='gray'>
                          {t('conversation.codebaseMemory.scopeModal.statusInheritedSkipped')}
                        </Tag>
                      ) : (
                        <Tag size='small' color='green'>
                          {t('conversation.codebaseMemory.scopeModal.statusIncluded')}
                        </Tag>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Custom deeper path entry */}
        <div className='flex flex-col gap-6px'>
          <span className='text-12px font-500 text-t-secondary'>
            {t('conversation.codebaseMemory.scopeModal.customAddLabel')}
          </span>
          <div className='flex items-center gap-6px'>
            <Input
              size='small'
              value={customPath}
              disabled={saving}
              placeholder={t('conversation.codebaseMemory.scopeModal.customPlaceholder')}
              data-testid='codebase-scope-custom-input'
              onChange={setCustomPath}
              onPressEnter={handleAddCustomExclude}
            />
            <Button
              size='small'
              type='outline'
              disabled={saving || !customPath.trim()}
              icon={<Plus size='12' />}
              data-testid='codebase-scope-custom-add'
              onClick={handleAddCustomExclude}
            >
              {t('conversation.codebaseMemory.scopeModal.customAddBtn')}
            </Button>
          </div>
          {excludeList.length > 0 && (
            <div className='flex flex-wrap gap-4px'>
              {excludeList.map((item) => (
                <Tag
                  key={item}
                  size='small'
                  color='red'
                  closable={!saving}
                  onClose={() => handleRemoveCustomExclude(item)}
                >
                  <span className='font-mono'>{item}</span>
                </Tag>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
