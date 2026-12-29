/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect } from 'react';
import { Button, Notification } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSWRConfig } from 'swr';
import { ipcBridge } from '@/common';
import type { ManualNotice } from '@/common/types/todo/manualRun';
import { emitter } from '@/renderer/utils/emitter';

const NOTICE_K = 'team.workbench.docs.manualDrive.notice';
/** On the page of the workbench a glance is enough. */
const SHORT_MS = 6_000;
/** Workbenches whose manual is on the screen: the card says it all, and a notice would only lie over it. */
const onScreen = new Map<string, number>();
const KIND: Record<ManualNotice['state'], 'success' | 'warning'> = {
  done: 'success',
  stuck: 'warning',
  failed: 'warning',
};

/** For as long as a component shows the manual of a workbench, no notice about it comes up. */
export const useManualOnScreen = (team_id: string): void => {
  useEffect(() => {
    onScreen.set(team_id, (onScreen.get(team_id) ?? 0) + 1);
    Notification.remove(`manual-run-${team_id}`);
    return () => {
      const left = (onScreen.get(team_id) ?? 1) - 1;
      if (left > 0) onScreen.set(team_id, left);
      else onScreen.delete(team_id);
    };
  }, [team_id]);
};

/** Tells the user wherever they are in the app that a manual is done or cannot go on. */
export const useManualNotice = (): void => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { mutate } = useSWRConfig();
  const { pathname } = useLocation();

  useEffect(
    () =>
      ipcBridge.manualRun.ended.on(({ team_id, name, state, differences }) => {
        void mutate(`manual-run/${team_id}`);
        // Its last chat was put away, which the sidebar does not hear of by itself.
        emitter.emit('chat.history.refresh');
        if (onScreen.has(team_id)) return;
        const id = `manual-run-${team_id}`;
        const page = `/team/${team_id}`;
        Notification[KIND[state]]({
          id,
          title: t(`${NOTICE_K}.title`, { name }),
          content: t(`${NOTICE_K}.${differences > 0 ? 'doneLook' : state}`, { count: differences }),
          duration: pathname === page ? SHORT_MS : 0,
          btn: (
            <Button
              size='mini'
              type='primary'
              data-testid='manual-notice-open'
              onClick={() => {
                Notification.remove(id);
                void navigate(`${page}?tab=docs`);
              }}
            >
              {t(`${NOTICE_K}.open`)}
            </Button>
          ),
        });
      }),
    [mutate, navigate, pathname, t]
  );
};
