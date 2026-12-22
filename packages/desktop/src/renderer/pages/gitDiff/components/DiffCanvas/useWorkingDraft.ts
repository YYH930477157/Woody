/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Message } from '@arco-design/web-react';

type Save = (text: string) => Promise<void>;
type Draft = {
  text: string;
  save: Save;
  version: number;
  pending?: Promise<boolean>;
};

/** Keep each dirty draft attached to the file and disk revision where editing started. */
export function useWorkingDraft(
  path: string,
  content: string,
  save?: Save,
  track?: (flush: () => Promise<boolean>, dirty: boolean) => void
) {
  const [draftText, setDraftText] = useState(content);
  const [editDirty, setEditDirty] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const current = useMemo<{ current: Draft | null }>(() => ({ current: null }), [path]);
  const timer = useRef<number | undefined>(undefined);

  const flush = useCallback((): Promise<boolean> => {
    window.clearTimeout(timer.current);
    const draft = current.current;
    if (!draft) return Promise.resolve(true);
    if (draft.pending) return draft.pending;
    setSavingEdit(true);
    const write = async () => {
      try {
        // Typing during a write queues the newest text behind it, using the updated file hash.
        for (;;) {
          const version = draft.version;
          // eslint-disable-next-line no-await-in-loop
          await draft.save(draft.text);
          if (draft.version === version) break;
        }
        if (current.current === draft) {
          current.current = null;
          setEditDirty(false);
        }
        track?.(flush, false);
        return true;
      } catch (error) {
        Message.error(error instanceof Error ? error.message : String(error));
        return false;
      } finally {
        draft.pending = undefined;
        if (!current.current || current.current === draft) setSavingEdit(false);
      }
    };
    draft.pending = write();
    return draft.pending;
  }, [track, current]);

  useEffect(() => {
    if (!current.current) setDraftText(content);
  }, [content, path]);

  useEffect(() => {
    setEditDirty(false);
    setSavingEdit(false);
    return () => {
      void flush();
    };
  }, [path, flush]);

  const changeDraft = (text: string) => {
    if (!save) return;
    const draft = current.current ?? { text, save, version: 0 };
    draft.text = text;
    draft.version++;
    current.current = draft;
    track?.(flush, true);
    setDraftText(text);
    setEditDirty(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void flush();
    }, 1000);
  };

  return { draftText, changeDraft, editDirty, savingEdit, flush };
}
