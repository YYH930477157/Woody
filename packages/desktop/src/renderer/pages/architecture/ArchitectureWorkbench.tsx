/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Dropdown,
  Empty,
  Menu,
  Modal,
  Select,
  Spin,
  Switch,
  Tabs,
  Tag,
  Tooltip,
} from '@arco-design/web-react';
import { FileCode, LinkOut, MoreOne, Refresh, SettingTwo } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { ExcludeFoldersModal } from '@renderer/pages/conversation/CodebaseMemory/ExcludeFoldersModal';
import { useArchitectureInspector, useArchitectureNav, type ArchitectureWorkbenchTab } from './store';
import { DependencyView, HealthView, SymbolView, TaskFlowView } from './views';
import styles from './ArchitectureWorkbench.module.css';

export type ArchitectureWorkbenchProps = {
  repoPath: string;
  active?: boolean;
};

/**
 * Full-width native Architecture Workbench & Index Inspector.
 * Replaces external CBM Lens with four verification-first views backed directly by the
 * live codebase-memory index, coverage data, architecture analyzer, and `.woody/experts.json`.
 */
export const ArchitectureWorkbench: React.FC<ArchitectureWorkbenchProps> = ({ repoPath, active = true }) => {
  const { t } = useTranslation();
  const nav = useArchitectureNav();
  const inspector = useArchitectureInspector(repoPath, active);
  const { status, inspection, loading, busy, error } = inspector;

  const [tab, setTab] = useState<ArchitectureWorkbenchTab>('health');
  const [symbolQuery, setSymbolQuery] = useState<string | undefined>(undefined);
  const [fileFocus, setFileFocus] = useState<string | undefined>(undefined);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);

  // Follow targeted navigation requests from the right sidebar or other views.
  useEffect(() => {
    if (!nav.nonce) return;
    if (nav.repoPath && nav.repoPath !== repoPath) return;
    if (nav.tab) setTab(nav.tab);
    if (nav.symbol) {
      setSymbolQuery(nav.symbol);
      setTab('symbols');
    }
    if (nav.file) {
      setFileFocus(nav.file);
      setTab('health');
    }
  }, [nav, repoPath]);

  const handleInspectSymbol = (symbol: string) => {
    setSymbolQuery(symbol);
    setTab('symbols');
  };

  const isRunning = status?.phase === 'running';
  const isIndexed = Boolean(status?.config.enabled && status?.phase === 'succeeded');
  const refused = status?.phase === 'failed' && status.precheckRefused === true;
  const driftCount = inspection?.summary.driftCount ?? 0;

  const moreMenu = (
    <Menu>
      <Menu.Item
        key='regen-arch'
        disabled={!isIndexed || Boolean(busy)}
        onClick={() => void inspector.regenerateArchitecture()}
      >
        {t('conversation.codebaseMemory.architecture.update')}
      </Menu.Item>
      <Menu.Item key='open-experts' disabled={Boolean(busy)} onClick={() => void inspector.openExpertsFile()}>
        {t('conversation.codebaseMemory.modules.openExpertsFile')}
      </Menu.Item>
      <Menu.Item key='open-lens' disabled={!isIndexed || Boolean(busy)} onClick={() => void inspector.openLens()}>
        <span className='inline-flex items-center gap-6px'>
          <LinkOut size='12' />
          {t('conversation.codebaseMemory.workbench.legacyLens')}
        </span>
      </Menu.Item>
    </Menu>
  );

  if (!repoPath) {
    return (
      <div className='h-full flex items-center justify-center' data-testid='architecture-workbench'>
        <Empty description={t('conversation.codebaseMemory.noFolder')} />
      </div>
    );
  }

  return (
    <div className={styles.root} data-testid='architecture-workbench'>
      <div className={styles.header}>
        <div className={styles.headerTop}>
          <div className={styles.titleGroup}>
            <span className='font-700 text-14px text-t-primary'>
              {t('conversation.codebaseMemory.workbench.title')}
            </span>
            {isRunning ? (
              <Tag size='small' color='arcoblue'>
                {t('conversation.codebaseMemory.phase.running')}
              </Tag>
            ) : !status?.config.enabled ? (
              <Tag size='small'>{t('conversation.codebaseMemory.workbench.disabledBadge')}</Tag>
            ) : !isIndexed ? (
              <Tag size='small' color='orange'>
                {t(`conversation.codebaseMemory.phase.${status?.phase ?? 'idle'}`)}
              </Tag>
            ) : status?.legacyScope ? (
              <Tooltip content={t('conversation.codebaseMemory.legacyScope')}>
                <Tag size='small' color='orange'>
                  {t('conversation.codebaseMemory.workbench.legacyScopeBadge')}
                </Tag>
              </Tooltip>
            ) : driftCount > 0 ? (
              <Tag size='small' color='orange' data-testid='arch-drift-badge'>
                {t('conversation.codebaseMemory.workbench.driftBadge', { count: driftCount })}
              </Tag>
            ) : (
              <Tag size='small' color='green' data-testid='arch-synced-badge'>
                {t('conversation.codebaseMemory.workbench.syncedBadge')}
              </Tag>
            )}
            <span className='text-11.5px font-mono text-t-tertiary truncate max-w-360px' title={repoPath}>
              {repoPath}
            </span>
          </div>

          <div className={styles.actions}>
            <Switch
              size='small'
              checked={Boolean(status?.config.enabled)}
              disabled={Boolean(busy) || isRunning || !status}
              aria-label={t('conversation.codebaseMemory.enabled')}
              onChange={(enabled) => void inspector.updateConfig({ enabled }, enabled)}
            />
            <Select
              size='small'
              style={{ width: 92 }}
              value={status?.config.mode ?? 'full'}
              disabled={Boolean(busy) || isRunning || !status}
              aria-label={t('conversation.codebaseMemory.mode')}
              onChange={(mode: 'fast' | 'moderate' | 'full') => void inspector.updateConfig({ mode })}
              options={[
                { value: 'fast', label: t('conversation.codebaseMemory.modes.fast') },
                { value: 'moderate', label: t('conversation.codebaseMemory.modes.moderate') },
                { value: 'full', label: t('conversation.codebaseMemory.modes.full') },
              ]}
            />
            <Button
              size='small'
              icon={<SettingTwo size='13' />}
              disabled={Boolean(busy) || isRunning || !status}
              data-testid='arch-scope-config-btn'
              onClick={() => setScopeOpen(true)}
            >
              {t('conversation.codebaseMemory.workbench.scopeConfigBtn')}
            </Button>
            {isRunning ? (
              <Button size='small' loading={busy === 'cancel'} onClick={() => void inspector.cancelIndex()}>
                {t('common.cancel')}
              </Button>
            ) : (
              <Button
                size='small'
                type='primary'
                icon={<Refresh size='13' />}
                loading={busy === 'sync'}
                disabled={Boolean(busy) || !status?.available}
                data-testid='arch-sync-btn'
                onClick={() => void inspector.syncIndex(false)}
              >
                {isIndexed && driftCount > 0
                  ? t('conversation.codebaseMemory.workbench.syncWithDrift', { count: driftCount })
                  : isIndexed
                    ? t('conversation.codebaseMemory.workbench.resync')
                    : t('conversation.codebaseMemory.workbench.startIndex')}
              </Button>
            )}
            <Button
              size='small'
              icon={<FileCode size='13' />}
              disabled={!inspection}
              data-testid='arch-json-btn'
              onClick={() => setJsonOpen(true)}
            >
              experts.json
            </Button>
            <Dropdown droplist={moreMenu} trigger='click' position='br'>
              <Button size='small' icon={<MoreOne size='14' />} aria-label={t('common.more')} />
            </Dropdown>
          </div>
        </div>

        <Tabs activeTab={tab} onChange={(next) => setTab(next as ArchitectureWorkbenchTab)} className={styles.subtabs}>
          <Tabs.TabPane
            key='health'
            title={
              <span className='inline-flex items-center gap-6px'>
                {t('conversation.codebaseMemory.workbench.tabs.health')}
                {inspection && inspection.summary.partialFiles > 0 ? (
                  <Tag size='small' color='orange'>
                    {inspection.summary.partialFiles}
                  </Tag>
                ) : null}
              </span>
            }
          />
          <Tabs.TabPane
            key='flow'
            title={
              <span className='inline-flex items-center gap-6px'>
                {t('conversation.codebaseMemory.workbench.tabs.flow')}
                {inspection ? (
                  <Tag size='small'>
                    {inspection.summary.tasksCount}/{inspection.summary.tablesCount}
                  </Tag>
                ) : null}
              </span>
            }
          />
          <Tabs.TabPane
            key='deps'
            title={
              <span className='inline-flex items-center gap-6px'>
                {t('conversation.codebaseMemory.workbench.tabs.deps')}
                {inspection ? <Tag size='small'>{inspection.experts.length}</Tag> : null}
              </span>
            }
          />
          <Tabs.TabPane key='symbols' title={t('conversation.codebaseMemory.workbench.tabs.symbols')} />
        </Tabs>
      </div>

      {isRunning && (
        <div className={styles.progressStrip} data-testid='arch-progress-strip'>
          <Spin size={14} />
          <span>{t('conversation.codebaseMemory.workbench.pipelineRunning')}</span>
        </div>
      )}

      {(error || refused || status?.error) && (
        <div className='px-16px pt-10px shrink-0'>
          <Alert
            type='error'
            content={
              error ||
              (refused
                ? t('conversation.codebaseMemory.precheckRefused')
                : status?.reason === 'unreadable'
                  ? t('conversation.codebaseMemory.unreadable')
                  : status?.error)
            }
            action={
              refused && !error ? (
                <Button size='mini' type='primary' onClick={() => void inspector.syncIndex(true)}>
                  {t('conversation.codebaseMemory.indexAnyway')}
                </Button>
              ) : undefined
            }
          />
        </div>
      )}

      <div className={styles.body}>
        {loading && !inspection ? (
          <div className='flex-1 flex items-center justify-center'>
            <Spin />
          </div>
        ) : !isIndexed && tab !== 'deps' ? (
          <div className='flex-1 flex flex-col items-center justify-center gap-12px p-24px'>
            <Empty description={t('conversation.codebaseMemory.workbench.notIndexedYet')} />
            <div className='flex items-center gap-8px'>
              <Button
                icon={<SettingTwo size='14' />}
                disabled={Boolean(busy) || isRunning || !status}
                onClick={() => setScopeOpen(true)}
              >
                {t('conversation.codebaseMemory.openScopeModal')}
              </Button>
              <Button
                type='primary'
                icon={<Refresh size='14' />}
                loading={busy === 'sync'}
                disabled={!status?.available || isRunning}
                onClick={() => void inspector.syncIndex(false)}
              >
                {t('conversation.codebaseMemory.workbench.startIndex')}
              </Button>
            </div>
          </div>
        ) : inspection ? (
          <>
            {tab === 'health' && (
              <HealthView
                inspection={inspection}
                initialFile={fileFocus}
                busy={Boolean(busy)}
                onIncludeFolder={(folder) => void inspector.includeFolder(folder)}
                onInspectSymbol={handleInspectSymbol}
                onReadFileSnippet={inspector.readFileSnippet}
              />
            )}
            {tab === 'flow' && <TaskFlowView inspection={inspection} onInspectSymbol={handleInspectSymbol} />}
            {tab === 'deps' && (
              <DependencyView
                inspection={inspection}
                busy={Boolean(busy)}
                onSaveExperts={inspector.saveExpertsFile}
                onRepairExperts={inspector.repairExperts}
                onResetExperts={inspector.resetExperts}
                onOpenExpertsFile={inspector.openExpertsFile}
                onInspectSymbol={handleInspectSymbol}
              />
            )}
            {tab === 'symbols' && (
              <SymbolView
                inspection={inspection}
                initialQuery={symbolQuery}
                onInspectSymbol={inspector.inspectSymbol}
              />
            )}
          </>
        ) : null}
      </div>

      <Modal
        visible={jsonOpen}
        title='.woody/experts.json (v1)'
        footer={null}
        onCancel={() => setJsonOpen(false)}
        style={{ width: 'min(560px, 92vw)' }}
      >
        <pre className={styles.jsonPre}>
          {JSON.stringify(
            {
              version: 1,
              experts: inspection?.experts ?? [],
              shared: inspection?.shared ?? [],
            },
            null,
            2
          )}
        </pre>
      </Modal>
      <ExcludeFoldersModal
        visible={scopeOpen}
        repoPath={repoPath}
        defaultExcludeLibraries={status?.defaultExcludeLibraries}
        config={status?.config ?? { version: 1, enabled: false, mode: 'full' }}
        saving={busy === 'config'}
        canStartIndex={Boolean(status?.available && !isRunning)}
        onCancel={() => setScopeOpen(false)}
        onSave={async (nextConfig, startIndex) => {
          const ok = await inspector.replaceConfig(nextConfig, startIndex);
          if (ok) setScopeOpen(false);
        }}
      />
    </div>
  );
};
