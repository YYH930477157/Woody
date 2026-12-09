/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import { Message } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import { ipcBridge } from '@/common';
import type { ITodoItem, ITodoSubtask, TodoSkippedEmail, TodoStatusInfo } from '@/common/types/todo/todoTypes';
import { planeErrorKey } from './plane/planeErrors';

const BACKGROUND_REFRESH_MS = 15_000;

/** Plane's own reason (offline, token rejected, ...) for a Plane todo; the generic message otherwise. */
const failureKey = (error: unknown): string => {
  const message = error instanceof Error ? error.message : '';
  return message.includes('PLANE_') ? planeErrorKey(error) : 'todo.opFailed';
};

export type TodoDraft = {
  title: string;
  notes: string;
  due_at: number | null;
  requester: string;
  project: string;
  /** Omitted when editing a finished todo, so saving does not reopen it. */
  status?: 'pending' | 'waiting';
};

/** Todo data plus optimistic actions; the email scan writes todo.json in the background, so it re-reads on focus. */
export function useTodos(enabled: boolean) {
  const { t } = useTranslation();
  const [todos, setTodos] = useState<ITodoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanInfo, setScanInfo] = useState<TodoStatusInfo | null>(null);
  const [skipped, setSkipped] = useState<TodoSkippedEmail[]>([]);
  const [scanning, setScanning] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [list, info, skippedEmails] = await Promise.all([
        ipcBridge.todo.list.invoke(),
        ipcBridge.todo.status.invoke().catch((): TodoStatusInfo | null => null),
        ipcBridge.todo.skippedEmails.invoke().catch((): TodoSkippedEmail[] => []),
      ]);
      setTodos(list || []);
      setScanInfo(info);
      setSkipped(skippedEmails || []);
    } catch (error) {
      console.error('[TodoPage] failed to load todos:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    void refresh();
    const onFocus = (): void => {
      void refresh();
    };
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, BACKGROUND_REFRESH_MS);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled, refresh]);

  /**
   * Apply the change locally first; frequent actions such as ticking should not wait for IPC. A Plane
   * todo is re-read afterwards: Plane picked the state it moved to.
   */
  const optimistic = useCallback(
    async (id: string, patch: (item: ITodoItem) => ITodoItem, request: () => Promise<unknown>) => {
      const fromPlane = todos.some((item) => item.id === id && item.plane_ref);
      setTodos((items) => items.map((item) => (item.id === id ? patch(item) : item)));
      try {
        await request();
        if (fromPlane) void refresh();
      } catch (error) {
        Message.error(t(failureKey(error)));
        void refresh();
      }
    },
    [refresh, t, todos]
  );

  const setDone = useCallback(
    (item: ITodoItem, done: boolean) =>
      optimistic(
        item.id,
        (current) => ({ ...current, status: done ? 'done' : 'pending', completed_at: done ? Date.now() : null }),
        () => ipcBridge.todo.setDone.invoke({ id: item.id, done })
      ),
    [optimistic]
  );

  const setStatus = useCallback(
    (item: ITodoItem, status: ITodoItem['status']) => {
      if (status === 'done') return setDone(item, true);
      return optimistic(
        item.id,
        (current) => ({ ...current, status, completed_at: null }),
        () => ipcBridge.todo.update.invoke({ id: item.id, status })
      );
    },
    [optimistic, setDone]
  );

  /** Waiting → active; an overdue or unscheduled deadline moves to today so it shows up in focus. */
  const unblock = useCallback(
    (item: ITodoItem) => {
      const today = dayjs().startOf('day').valueOf();
      const due_at = item.due_at && item.due_at >= today ? item.due_at : today;
      return optimistic(
        item.id,
        (current) => ({ ...current, status: 'pending', due_at, blocked_reason: undefined }),
        () => ipcBridge.todo.update.invoke({ id: item.id, status: 'pending', due_at, blocked_reason: '' })
      );
    },
    [optimistic]
  );

  /** Steps are written as a whole list. */
  const setSubtasks = useCallback(
    (item: ITodoItem, subtasks: ITodoSubtask[]) =>
      optimistic(
        item.id,
        (current) => ({ ...current, subtasks }),
        () => ipcBridge.todo.update.invoke({ id: item.id, subtasks })
      ),
    [optimistic]
  );

  const remove = useCallback(
    async (item: ITodoItem) => {
      try {
        await ipcBridge.todo.remove.invoke({ id: item.id });
        setTodos((items) => items.filter((current) => current.id !== item.id));
        return true;
      } catch {
        Message.error(t('todo.opFailed'));
        return false;
      }
    },
    [t]
  );

  /** Create or update; failures are reported here and leave the caller's form open for a retry. */
  const save = useCallback(
    async (draft: TodoDraft, existing?: ITodoItem | null): Promise<{ ok: boolean; item?: ITodoItem }> => {
      try {
        const saved = existing
          ? await ipcBridge.todo.update.invoke({ id: existing.id, ...draft })
          : await ipcBridge.todo.create.invoke(draft);
        await refresh();
        return { ok: true, ...(saved ? { item: saved } : {}) };
      } catch (error) {
        Message.error(t(failureKey(error)));
        return { ok: false };
      }
    },
    [refresh, t]
  );

  /** An email todo that is someone else's: it moves to the skipped list and later scans learn from it. */
  const dismiss = useCallback(
    async (item: ITodoItem) => {
      try {
        const done = await ipcBridge.todo.dismissEmail.invoke({ id: item.id });
        await refresh();
        if (done) Message.success(t('todo.skipped.dismissed'));
        return done;
      } catch {
        Message.error(t('todo.opFailed'));
        return false;
      }
    },
    [refresh, t]
  );

  /** Make a todo from a skipped email. */
  const restore = useCallback(
    async (email: TodoSkippedEmail, draft: TodoDraft): Promise<{ ok: boolean; item?: ITodoItem }> => {
      try {
        const item = await ipcBridge.todo.restoreEmail.invoke({ ...draft, message_id: email.message_id });
        await refresh();
        if (!item) {
          Message.error(t('todo.opFailed'));
          return { ok: false };
        }
        Message.success(t('todo.skipped.restored'));
        return { ok: true, item };
      } catch {
        Message.error(t('todo.opFailed'));
        return { ok: false };
      }
    },
    [refresh, t]
  );

  const scan = useCallback(async () => {
    setScanning(true);
    try {
      const result = await ipcBridge.todo.scanNow.invoke();
      if (result?.ok) Message.success(t('todo.scan.started', { count: result.emails_fetched ?? 0 }));
      else if (result?.message === 'no_scan_job')
        Message.warning(t('todo.scan.noJob', { count: result.emails_fetched ?? 0 }));
      else if (result?.message === 'scan_in_progress') Message.info(t('todo.scan.inProgress'));
      else Message.warning(result?.message || t('todo.scan.failed'));
    } catch {
      Message.error(t('todo.scan.failed'));
    } finally {
      setScanning(false);
      void refresh();
    }
  }, [refresh, t]);

  return {
    todos,
    skipped,
    loading,
    scanInfo,
    scanning,
    refresh,
    setDone,
    setStatus,
    unblock,
    setSubtasks,
    remove,
    save,
    dismiss,
    restore,
    scan,
  };
}
