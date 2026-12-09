/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Message } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import type { PlaneConfigView, PlaneConnectionView, PlaneStateOption } from '@/common/types/todo/planeTypes';
import type { ITodoItem } from '@/common/types/todo/todoTypes';
import { planeErrorKey } from './planeErrors';

/** Plane connections for the todo page, plus the calls that change a work item in Plane. */
export function usePlane(enabled: boolean, onChanged: () => Promise<void> | void) {
  const { t } = useTranslation();
  const [config, setConfig] = useState<PlaneConfigView | null>(null);
  const [syncing, setSyncing] = useState(false);
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const reload = useCallback(async () => {
    try {
      setConfig(await ipcBridge.plane.config.invoke());
    } catch {
      setConfig(null);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void reload();
    const onFocus = (): void => void reload();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [enabled, reload]);

  const connections = config?.connections ?? [];
  const active = connections.filter((connection) => connection.active && connection.has_token);

  const connectionOf = useCallback(
    (item: ITodoItem): PlaneConnectionView | undefined =>
      connections.find((connection) => connection.id === item.plane_ref?.connection_id),
    [connections]
  );

  /** Sync every active connection now. */
  const sync = useCallback(async () => {
    setSyncing(true);
    try {
      const { results } = await ipcBridge.plane.sync.invoke({});
      const failed = results.filter((result) => !result.ok);
      if (results.length === 0) Message.info(t('todo.plane.noActive'));
      else if (failed.length === 0) {
        Message.success(t('todo.plane.synced', { count: results.reduce((sum, result) => sum + result.count, 0) }));
      } else {
        Message.warning(
          failed
            .map((result) =>
              t('todo.plane.syncFailed', {
                name: result.name,
                reason: t(`todo.plane.errors.${result.error ?? 'HTTP'}`),
              })
            )
            .join('\n')
        );
      }
    } catch (error) {
      Message.error(t(planeErrorKey(error)));
    } finally {
      setSyncing(false);
      await reload();
      await changed.current();
    }
  }, [reload, t]);

  const states = useCallback(
    async (item: ITodoItem): Promise<PlaneStateOption[]> => {
      try {
        return await ipcBridge.plane.states.invoke({ id: item.id });
      } catch (error) {
        Message.error(t(planeErrorKey(error)));
        return [];
      }
    },
    [t]
  );

  const setState = useCallback(
    async (item: ITodoItem, stateId: string): Promise<boolean> => {
      try {
        await ipcBridge.plane.setState.invoke({ id: item.id, state_id: stateId });
        await changed.current();
        return true;
      } catch (error) {
        Message.error(t(planeErrorKey(error)));
        return false;
      }
    },
    [t]
  );

  const comment = useCallback(
    async (item: ITodoItem, text: string): Promise<boolean> => {
      try {
        const sent = await ipcBridge.plane.comment.invoke({ id: item.id, text });
        if (sent) Message.success(t('todo.plane.commentSent'));
        return sent;
      } catch (error) {
        Message.error(t(planeErrorKey(error)));
        return false;
      }
    },
    [t]
  );

  return { config, connections, active, syncing, sync, states, setState, comment, connectionOf, reload };
}

export type PlaneControls = ReturnType<typeof usePlane>;
