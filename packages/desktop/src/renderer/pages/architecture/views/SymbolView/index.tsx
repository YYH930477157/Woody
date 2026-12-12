/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Empty, Input, Spin, Tag } from '@arco-design/web-react';
import { Search } from '@renderer/components/icons';
import classNames from 'classnames';
import { useTranslation } from 'react-i18next';
import type { CodebaseMemoryInspection, CodebaseMemorySymbolInspection } from '@/common/types/codebaseMemory/types';
import styles from './SymbolView.module.css';

type SymbolViewProps = {
  inspection: CodebaseMemoryInspection;
  initialQuery?: string;
  onInspectSymbol: (query: string) => Promise<CodebaseMemorySymbolInspection>;
};

export const SymbolView: React.FC<SymbolViewProps> = ({ inspection, initialQuery, onInspectSymbol }) => {
  const { t } = useTranslation();

  const quickSymbols = useMemo(() => {
    const names: string[] = [];
    for (const tb of inspection.tables) {
      for (const entry of tb.entries) {
        if (entry.fn && !names.includes(entry.fn)) names.push(entry.fn);
        if (names.length >= 6) break;
      }
      if (names.length >= 6) break;
    }
    if (names.length < 6) {
      for (const file of inspection.files) {
        for (const sym of file.symbols) {
          if (sym.name && !names.includes(sym.name)) names.push(sym.name);
          if (names.length >= 6) break;
        }
        if (names.length >= 6) break;
      }
    }
    return names;
  }, [inspection.files, inspection.tables]);

  const [query, setQuery] = useState<string>(() => initialQuery || quickSymbols[0] || '');
  const [result, setResult] = useState<CodebaseMemorySymbolInspection | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const expertNameById = useMemo(
    () => new Map(inspection.experts.map((expert) => [expert.id, expert.name] as const)),
    [inspection.experts]
  );

  const runLookup = useCallback(
    async (target: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await onInspectSymbol(target);
        setResult(res);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setLoading(false);
      }
    },
    [onInspectSymbol]
  );

  useEffect(() => {
    if (initialQuery) {
      setQuery(initialQuery);
      void runLookup(initialQuery);
    } else if (quickSymbols[0] && !result) {
      setQuery(quickSymbols[0]);
      void runLookup(quickSymbols[0]);
    }
  }, [initialQuery, quickSymbols, result, runLookup]);

  const active = result?.active;

  return (
    <div className={styles.root} data-testid='arch-symbol-view'>
      <div className={styles.searchBar}>
        <div className='flex items-center gap-8px'>
          <Input
            size='small'
            allowClear
            prefix={<Search size='13' />}
            value={query}
            placeholder={t('conversation.codebaseMemory.workbench.symbols.searchPlaceholder')}
            onChange={setQuery}
            onPressEnter={() => void runLookup(query)}
            data-testid='arch-symbol-input'
          />
          <Button size='small' type='primary' loading={loading} onClick={() => void runLookup(query)}>
            {t('conversation.codebaseMemory.workbench.symbols.searchBtn')}
          </Button>
        </div>

        {quickSymbols.length > 0 && (
          <div className='flex items-center gap-6px flex-wrap'>
            <span className='text-11.5px text-t-tertiary'>
              {t('conversation.codebaseMemory.workbench.symbols.quickPick')}
            </span>
            {quickSymbols.map((sym) => (
              <Button
                key={sym}
                size='mini'
                type={active?.name === sym ? 'primary' : 'secondary'}
                onClick={() => {
                  setQuery(sym);
                  void runLookup(sym);
                }}
              >
                <span className='font-mono'>{sym}</span>
              </Button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className='p-12px'>
          <Alert type='error' content={error} />
        </div>
      )}

      {loading && !active ? (
        <div className='flex-1 flex items-center justify-center'>
          <Spin />
        </div>
      ) : !active ? (
        <div className='flex-1 flex items-center justify-center p-24px'>
          <Empty description={t('conversation.codebaseMemory.workbench.symbols.noMatch')} />
        </div>
      ) : (
        <div className={styles.grid}>
          <div className={styles.col}>
            <div className={styles.colHead}>
              <span>{t('conversation.codebaseMemory.workbench.symbols.callersCol')}</span>
              <span className='font-mono'>{active.callers.length}</span>
            </div>
            <div className={styles.colScroll}>
              {active.callers.length === 0 ? (
                <div className='text-12px text-t-tertiary p-8px'>
                  {t('conversation.codebaseMemory.workbench.symbols.noCallers')}
                </div>
              ) : (
                active.callers.map((caller) => (
                  <div
                    key={`${caller.file}:${caller.line}:${caller.name}`}
                    role='button'
                    tabIndex={0}
                    className={styles.callItem}
                    onClick={() => {
                      setQuery(caller.name);
                      void runLookup(caller.name);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setQuery(caller.name);
                        void runLookup(caller.name);
                      }
                    }}
                  >
                    <div className='flex items-center justify-between gap-6px'>
                      <span className='font-mono font-600 text-12px text-t-primary truncate'>{caller.name}</span>
                      <Tag size='small'>{caller.kind}</Tag>
                    </div>
                    <div className='flex items-center justify-between gap-6px mt-4px'>
                      <span className='font-mono text-11px text-t-tertiary truncate'>
                        {caller.file}:{caller.line}
                      </span>
                      {caller.expertIds[0] && (
                        <Tag size='small' color='arcoblue'>
                          {expertNameById.get(caller.expertIds[0]) ?? caller.expertIds[0]}
                        </Tag>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className={styles.col}>
            <div className={styles.colHead}>
              <span>{t('conversation.codebaseMemory.workbench.symbols.centerCol')}</span>
              <Tag
                size='small'
                color={active.status === 'ok' ? 'green' : active.status === 'partial' ? 'orange' : 'red'}
              >
                {t(`conversation.codebaseMemory.workbench.health.status.${active.status}`)}
              </Tag>
            </div>
            <div className={styles.colScroll}>
              <div className='rounded-8px border border-solid border-[var(--border-base)] bg-1 p-10px'>
                <div className='flex items-center justify-between gap-8px flex-wrap'>
                  <span className='font-mono font-700 text-14px text-t-primary'>{active.name}</span>
                  <div className='flex items-center gap-4px'>
                    {active.expertIds.map((id) => (
                      <Tag key={id} size='small' color='green'>
                        {expertNameById.get(id) ?? id}
                      </Tag>
                    ))}
                  </div>
                </div>
                <div className='font-mono text-11.5px text-t-tertiary mt-4px'>
                  {active.kind} · {active.file}:{active.line}-{active.endLine}
                </div>
              </div>

              {active.snippet.length > 0 && (
                <div className={styles.codeBox}>
                  {active.snippet.map((line) => (
                    <div key={line.ln} className={classNames(styles.codeLine, line.hl && styles.codeLineHl)}>
                      <span className={styles.codeLn}>{line.ln}</span>
                      <span className={styles.codeTxt}>{line.text}</span>
                    </div>
                  ))}
                </div>
              )}

              {result && result.matches.length > 1 && (
                <div>
                  <div className='text-11.5px text-t-tertiary mb-4px'>
                    {t('conversation.codebaseMemory.workbench.symbols.otherMatches', {
                      count: result.matches.length - 1,
                    })}
                  </div>
                  <div className='flex flex-wrap gap-4px'>
                    {result.matches.slice(1, 10).map((match) => (
                      <Button
                        key={`${match.file}:${match.line}:${match.name}`}
                        size='mini'
                        onClick={() => {
                          setQuery(match.name);
                          void runLookup(match.name);
                        }}
                      >
                        <span className='font-mono'>{match.name}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className={styles.col}>
            <div className={styles.colHead}>
              <span>{t('conversation.codebaseMemory.workbench.symbols.calleesCol')}</span>
              <span className='font-mono'>{active.callees.length}</span>
            </div>
            <div className={styles.colScroll}>
              {active.callees.length === 0 ? (
                <div className='text-12px text-t-tertiary p-8px'>
                  {t('conversation.codebaseMemory.workbench.symbols.noCallees')}
                </div>
              ) : (
                active.callees.map((callee) => (
                  <div
                    key={`${callee.file}:${callee.line}:${callee.name}`}
                    role='button'
                    tabIndex={0}
                    className={styles.callItem}
                    onClick={() => {
                      setQuery(callee.name);
                      void runLookup(callee.name);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setQuery(callee.name);
                        void runLookup(callee.name);
                      }
                    }}
                  >
                    <div className='flex items-center justify-between gap-6px'>
                      <span className='font-mono font-600 text-12px text-t-primary truncate'>{callee.name}</span>
                      <Tag size='small' color='arcoblue'>
                        {callee.kind}
                      </Tag>
                    </div>
                    <div className='flex items-center justify-between gap-6px mt-4px'>
                      <span className='font-mono text-11px text-t-tertiary truncate'>
                        {callee.file}:{callee.line}
                      </span>
                      {callee.expertIds[0] && (
                        <Tag size='small' color='green'>
                          {expertNameById.get(callee.expertIds[0]) ?? callee.expertIds[0]}
                        </Tag>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
