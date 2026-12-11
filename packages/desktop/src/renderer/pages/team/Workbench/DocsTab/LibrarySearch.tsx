/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Input, Message, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { DocSearchResult } from '@/common/types/todo/docLibrary';

const EXCERPT_CHARS = 280;

/** Tries a question against the library the way the documentation expert searches it. */
export default function LibrarySearch({ team_id, disabled }: { team_id: string; disabled: boolean }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<DocSearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    requestSeqRef.current += 1;
    setResult(null);
    setLoading(false);
  }, [team_id]);

  const search = async (query: string) => {
    const text = query.trim();
    const seq = ++requestSeqRef.current;
    if (!text) {
      setResult(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const next = await ipcBridge.docLibrary.search.invoke({ team_id, query: text });
      if (seq === requestSeqRef.current) setResult(next);
    } catch (error) {
      if (seq === requestSeqRef.current) {
        console.error('[DocLibrary] search failed:', error);
        Message.error(t('team.workbench.library.searchFailed'));
      }
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  };

  return (
    <div className='flex flex-col gap-8px min-w-0'>
      <Input.Search
        allowClear
        searchButton
        loading={loading}
        disabled={disabled}
        placeholder={t('team.workbench.library.searchPlaceholder')}
        data-testid='doc-library-search'
        onSearch={(value) => void search(value)}
        onClear={() => {
          requestSeqRef.current += 1;
          setLoading(false);
          setResult(null);
        }}
      />
      {result && (
        <div className='flex flex-col gap-6px' data-testid='doc-library-hits'>
          <div className='flex items-center gap-6px text-12px text-t-tertiary'>
            <Tag size='small' color={result.mode === 'hybrid' ? 'arcoblue' : 'gray'}>
              {t(`team.workbench.library.mode.${result.mode}`)}
            </Tag>
            {result.reason && <span>{t(`team.workbench.library.reason.${result.reason}`)}</span>}
          </div>
          {result.hits.length === 0 ? (
            <div className='px-8px py-6px text-12px text-t-tertiary'>{t('team.workbench.library.noHits')}</div>
          ) : (
            result.hits.map((hit, rank) => (
              <div
                key={`${hit.doc_id}-${hit.chunk}`}
                className='flex flex-col gap-2px px-10px py-8px rd-8px bg-fill-1 min-w-0'
                data-testid='doc-library-hit'
              >
                <div className='flex items-center gap-6px min-w-0 text-12px'>
                  <span className='shrink-0 text-t-tertiary'>{rank + 1}</span>
                  <span className='shrink-0 font-500 text-t-primary'>{hit.title}</span>
                  <span className='min-w-0 truncate text-t-secondary' title={hit.section.join(' > ')}>
                    {hit.section.join(' > ')}
                  </span>
                  {hit.page !== undefined && (
                    <span className='shrink-0 text-t-tertiary'>
                      {t('team.workbench.library.page', { page: hit.page })}
                    </span>
                  )}
                </div>
                <div className='text-12px leading-18px text-t-secondary whitespace-pre-wrap break-words'>
                  {hit.text.length > EXCERPT_CHARS ? `${hit.text.slice(0, EXCERPT_CHARS)}…` : hit.text}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
