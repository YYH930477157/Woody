/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { ipcBridge } from '@/common';
import type { DocStandards } from '@/common/types/todo/docStandards';

export const DOC_STANDARDS_KEY = 'doc-standards';

/** The document standards as the main process keeps them. */
export function useStandards() {
  const { data, error, mutate } = useSWR(DOC_STANDARDS_KEY, () => ipcBridge.docStandards.get.invoke());
  const { mutate: refresh } = useSWRConfig();
  const [taken, setTaken] = useState(0);
  const update = (next: DocStandards): void => {
    void mutate(next, { revalidate: false });
  };
  return {
    standards: data,
    error: error as unknown,
    update,
    /** Another one when all of them were replaced: what a panel keeps as a draft is out of date then. */
    taken,
    takeOver: (next: DocStandards): void => {
      update(next);
      setTaken((count) => count + 1);
      void refresh((key) => typeof key === 'string' && key.startsWith(`${DOC_STANDARDS_KEY}/`));
    },
  };
}
