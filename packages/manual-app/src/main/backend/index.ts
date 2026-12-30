/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Starts AionCore, the part that runs the model, with a data folder of its own beside Woody's. */

import path from 'node:path';
import { app } from 'electron';
import { BackendLifecycleManager } from '@aionui/web-host';
import { resolveBinaryPath } from '@process/backend';
import { ensureTodoAgentRpc } from '@process/services/todo/agentRpc';

const manager = new BackendLifecycleManager(
  {
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    userDataPath: app.getPath('userData'),
  },
  () => resolveBinaryPath({ includeDevelopmentResources: !app.isPackaged })
);

/** Answers its port once it can be called. */
export async function startBackend(): Promise<number> {
  // The chats' tools find their way back here through what the backend inherits.
  await ensureTodoAgentRpc();
  const data = path.join(app.getPath('userData'), 'core');
  const logDir = app.getPath('logs');
  const port = await manager.start(data, logDir, { cacheDir: path.join(data, 'cache'), workDir: data, logDir });
  (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort = port;
  return port;
}
export const stopBackend = (): Promise<void> => manager.stop();
