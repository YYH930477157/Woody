/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { IAppRestartResult } from '@/common/adapter/ipcBridge';
import type { App } from 'electron';
import { quitAndRelaunch } from '@process/startup/quitCleanup';

type RestartableApp = Pick<App, 'isPackaged' | 'quit'>;

export function restartApplication(app: RestartableApp): IAppRestartResult {
  if (!app.isPackaged) {
    console.info('[AionUi] Restart skipped in development mode; manual restart required');
    return {
      restarted: false,
      manualRestartRequired: true,
      reason: 'dev-mode',
    };
  }

  console.info('[AionUi] Relaunching application to apply changes');
  // Normal quit runs the persistence drain and backend shutdown handlers; the relaunch
  // is armed only once the quit is confirmed (the user may cancel at the save prompt).
  quitAndRelaunch(app);
  return {
    restarted: true,
    manualRestartRequired: false,
  };
}
