/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Empty, Input, Spin, Tag } from '@arco-design/web-react';
import { ArrowRight, Plus, Search } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type {
  CodebaseMemoryFileSnippet,
  CodebaseMemoryInspection,
  InspectionFileEntry,
  InspectionRange,
} from '@/common/types/codebaseMemory/types';
import styles from './HealthView.module.css';

type KpiFilter = 'all' | 'partial' | 'skipped' | 'drift';

type HealthViewProps = {
  inspection: CodebaseMemoryInspection;
  initialFile?: string;
  busy: boolean;
  onIncludeFolder: (folder: string) => void;
  onInspectSymbol: (symbol: string) => void;
  onReadFileSnippet: (relativePath: string, highlightRanges?: InspectionRange[]) => Promise<CodebaseMemoryFileSnippet>;
};

export const HealthView: React.FC<HealthViewProps> = ({
  inspection,
  initialFile,
  busy,
  onIncludeFolder,
  onInspectSymbol,
  onReadFileSnippet,
}) => {
  const { t } = useTranslation();
  const [kpiFilter, setKpiFilter] = useState<KpiFilter>('all');
  const [query, setQuery] = useState('');
  const [selectedPath, setSelectedPath] = useState<string>(
    () =>
      initialFile ||
      inspection.files.find((f) => f.status === 'partial')?.path ||
      inspection.files.find((f) => f.drift)?.path ||
      inspection.files[0]?.path ||
      ''
  );
  const [snippet, setSnippet] = useState<CodebaseMemoryFileSnippet | null>(null);
  const [snippetLoading, setSnippetLoading] = useState(false);
  const [snippetError, setSnippetError] = useState<string | null>(null);

  useEffect(() => {
    if (initialFile) setSelectedPath(initialFile);
  }, [initialFile]);

  const expertNameById = useMemo(
    () => new Map(inspection.experts.map((expert) => [expert.id, expert.name] as const)),
    [inspection.experts]
  );

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inspection.files.filter((entry) => {
      if (q && !entry.path.toLowerCase().includes(q)) return false;
      if (kpiFilter === 'partial') return entry.status === 'partial' || entry.status === 'unusable';
      if (kpiFilter === 'skipped') return entry.status === 'skipped';
      if (kpiFilter === 'drift') return Boolean(entry.drift);
      return true;
    });
  }, [inspection.files, kpiFilter, query]);

  const groupedDirs = useMemo(() => {
    const map = new Map<string, InspectionFileEntry[]>();
    for (const file of filteredFiles) {
      const key = file.dir || '.';
      const list = map.get(key) ?? [];
      list.push(file);
      map.set(key, list);
    }
    return [...map.entries()];
  }, [filteredFiles]);

  const selectedFile = useMemo(
    () => inspection.files.find((f) => f.path === selectedPath) ?? filteredFiles[0] ?? null,
    [filteredFiles, inspection.files, selectedPath]
  );

  useEffect(() => {
    if (!selectedFile || selectedFile.path.endsWith('/')) {
      setSnippet(null);
      setSnippetError(null);
      setSnippetLoading(false);
      return;
    }
    let cancelled = false;
    setSnippetLoading(true);
    setSnippetError(null);
    void onReadFileSnippet(selectedFile.path, selectedFile.partialRanges)
      .then((res) => {
        if (!cancelled) setSnippet(res);
      })
      .catch((cause) => {
        if (!cancelled) {
          setSnippet(null);
          setSnippetError(cause instanceof Error ? cause.message : String(cause));
        }
      })
      .finally(() => {
        if (!cancelled) setSnippetLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onReadFileSnippet, selectedFile]);

  const { summary } = inspection;
  const kpiCards: Array<{ key: KpiFilter; label: string; value: number; color: string; meta: string }> = [
    {
      key: 'all',
      label: t('conversation.codebaseMemory.workbench.health.okFiles'),
      value: summary.okFiles,
      color: 'var(--success)',
      meta: t('conversation.codebaseMemory.workbench.health.totalIndexed', { count: summary.indexedFiles }),
    },
    {
      key: 'partial',
      label: t('conversation.codebaseMemory.workbench.health.partialFiles'),
      value: summary.partialFiles + summary.unreadableFiles,
      color: 'var(--warning)',
      meta: t('conversation.codebaseMemory.workbench.health.partialHint'),
    },
    {
      key: 'skipped',
      label: t('conversation.codebaseMemory.workbench.health.skippedFiles'),
      value: summary.skippedFiles,
      color: 'var(--text-secondary)',
      meta: t('conversation.codebaseMemory.workbench.health.skippedHint'),
    },
    {
      key: 'drift',
      label: t('conversation.codebaseMemory.workbench.health.driftFiles'),
      value: summary.driftCount,
      color: summary.driftCount > 0 ? 'var(--info)' : 'var(--success)',
      meta:
        summary.driftCount > 0
          ? t('conversation.codebaseMemory.workbench.health.driftPending')
          : t('conversation.codebaseMemory.workbench.health.driftClean'),
    },
  ];

  const skippedFolderForSelected =
    selectedFile?.status === 'skipped' && selectedFile.path.endsWith('/')
      ? inspection.skippedFolders.find((f) => `${f.path.replace(/\/+$/, '')}/` === selectedFile.path)
      : undefined;

  return (
    <div className={styles.root} data-testid='arch-health-view'>
      <div className={styles.kpiGrid}>
        {kpiCards.map((card) => (
          <div
            key={card.key}
            role='button'
            tabIndex={0}
            className={classNames(styles.kpiCard, kpiFilter === card.key && styles.kpiCardActive)}
            data-testid={`arch-kpi-${card.key}`}
            onClick={() => setKpiFilter(card.key)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                setKpiFilter(card.key);
              }
            }}
          >
            <div className={styles.kpiLabel}>{card.label}</div>
            <div className={styles.kpiValue} style={{ color: card.color }}>
              {card.value}
            </div>
            <div className={styles.kpiMeta}>{card.meta}</div>
          </div>
        ))}
      </div>

      <div className={styles.split}>
        <div className={styles.treePane}>
          <div className={styles.treeToolbar}>
            <Input
              size='small'
              allowClear
              prefix={<Search size='13' />}
              value={query}
              placeholder={t('conversation.codebaseMemory.workbench.health.filterPlaceholder')}
              onChange={setQuery}
              data-testid='arch-health-filter'
            />
          </div>
          <div className={styles.treeScroll}>
            {groupedDirs.length === 0 ? (
              <Empty description={t('conversation.codebaseMemory.workbench.health.noFiles')} />
            ) : (
              groupedDirs.map(([dir, entries]) => (
                <div key={dir}>
                  <div className={styles.dirHeader}>
                    <span className='truncate'>{dir === '.' ? '/' : `${dir}/`}</span>
                    <span>{entries.length}</span>
                  </div>
                  {entries.map((entry) => {
                    const dotClass =
                      entry.status === 'ok'
                        ? styles.dotOk
                        : entry.status === 'partial'
                          ? styles.dotPartial
                          : entry.status === 'unusable'
                            ? styles.dotUnusable
                            : styles.dotSkipped;
                    const baseName = entry.path.endsWith('/')
                      ? entry.path
                      : (entry.path.split('/').pop() ?? entry.path);
                    return (
                      <div
                        key={entry.path}
                        role='button'
                        tabIndex={0}
                        className={classNames(
                          styles.fileRow,
                          selectedFile?.path === entry.path && styles.fileRowSelected
                        )}
                        data-testid={`arch-file-row-${entry.path}`}
                        onClick={() => setSelectedPath(entry.path)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSelectedPath(entry.path);
                          }
                        }}
                      >
                        <span className={classNames(styles.dot, dotClass)} />
                        <span className={styles.fileName} title={entry.path}>
                          {baseName}
                        </span>
                        {entry.drift ? (
                          <Tag size='small' color='arcoblue'>
                            {entry.drift}
                          </Tag>
                        ) : null}
                        <span className='text-11px text-t-tertiary shrink-0'>
                          {entry.status === 'skipped'
                            ? t('conversation.codebaseMemory.workbench.health.skippedBadge')
                            : t('conversation.codebaseMemory.workbench.health.funcCount', {
                                count: entry.functionsCount,
                              })}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>

        <div className={styles.inspectorPane}>
          {!selectedFile ? (
            <div className='flex-1 flex items-center justify-center'>
              <Empty description={t('conversation.codebaseMemory.workbench.health.selectFile')} />
            </div>
          ) : (
            <>
              <div className={styles.inspectorHead}>
                <div className='flex items-center gap-8px flex-wrap min-w-0'>
                  <span className='font-600 text-13px font-mono break-all'>{selectedFile.path}</span>
                  <Tag
                    size='small'
                    color={
                      selectedFile.status === 'ok'
                        ? 'green'
                        : selectedFile.status === 'partial'
                          ? 'orange'
                          : selectedFile.status === 'unusable'
                            ? 'red'
                            : 'gray'
                    }
                  >
                    {t(`conversation.codebaseMemory.workbench.health.status.${selectedFile.status}`)}
                  </Tag>
                  {selectedFile.expertIds.map((id) => (
                    <Tag key={id} size='small' color='arcoblue'>
                      {expertNameById.get(id) ?? id}
                    </Tag>
                  ))}
                  {selectedFile.shared ? <Tag size='small'>shared</Tag> : null}
                </div>
              </div>

              <div className={styles.inspectorBody}>
                {selectedFile.status === 'partial' && (
                  <Alert
                    type='warning'
                    content={t('conversation.codebaseMemory.workbench.health.partialAlert', {
                      ranges:
                        selectedFile.partialRanges?.map((r) => `L${r.start}-${r.end}`).join(', ') ||
                        t('conversation.codebaseMemory.workbench.health.unknownRange'),
                    })}
                  />
                )}
                {selectedFile.status === 'unusable' && (
                  <Alert type='error' content={t('conversation.codebaseMemory.workbench.health.unusableAlert')} />
                )}
                {selectedFile.status === 'skipped' && (
                  <Alert
                    type='info'
                    content={
                      skippedFolderForSelected?.manual
                        ? t('conversation.codebaseMemory.skipped.manual', {
                            line: `!/${skippedFolderForSelected.path}/`,
                          })
                        : skippedFolderForSelected?.requested
                          ? t('conversation.codebaseMemory.skipped.stillSkipped')
                          : t('conversation.codebaseMemory.workbench.health.skippedAlert')
                    }
                    action={
                      skippedFolderForSelected &&
                      !skippedFolderForSelected.manual &&
                      !skippedFolderForSelected.requested ? (
                        <Button
                          size='mini'
                          type='primary'
                          disabled={busy}
                          icon={<Plus size='12' />}
                          data-testid='arch-include-skipped'
                          onClick={() => onIncludeFolder(skippedFolderForSelected.path)}
                        >
                          {t('conversation.codebaseMemory.skipped.include')}
                        </Button>
                      ) : undefined
                    }
                  />
                )}

                {selectedFile.symbols.length > 0 && (
                  <div>
                    <div className='text-12px font-600 text-t-primary mb-6px'>
                      {t('conversation.codebaseMemory.workbench.health.extractedSymbols', {
                        count: selectedFile.symbols.length,
                      })}
                    </div>
                    <div className={styles.symList}>
                      {selectedFile.symbols.map((sym) => (
                        <div key={`${sym.name}:${sym.line}`} className={styles.symRow}>
                          <span className='font-mono text-t-primary truncate'>{sym.name}</span>
                          <div className='flex items-center gap-8px shrink-0'>
                            <span className='font-mono text-11px text-t-tertiary'>L{sym.line}</span>
                            <Button
                              size='mini'
                              type='text'
                              icon={<ArrowRight size='12' />}
                              onClick={() => onInspectSymbol(sym.name)}
                            >
                              {t('conversation.codebaseMemory.workbench.health.checkCalls')}
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {!selectedFile.path.endsWith('/') && (
                  <div>
                    <div className='text-12px font-600 text-t-primary mb-6px'>
                      {t('conversation.codebaseMemory.workbench.health.sourcePreview')}
                    </div>
                    {snippetLoading ? (
                      <div className='py-20px flex justify-center'>
                        <Spin />
                      </div>
                    ) : snippetError ? (
                      <Alert type='warning' content={snippetError} />
                    ) : snippet && snippet.lines.length > 0 ? (
                      <div className={styles.codeBox}>
                        {snippet.lines.map((line) => (
                          <div key={line.ln} className={classNames(styles.codeLine, line.hl && styles.codeLineHl)}>
                            <span className={styles.codeLn}>{line.ln}</span>
                            <span className={styles.codeTxt}>{line.text}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
