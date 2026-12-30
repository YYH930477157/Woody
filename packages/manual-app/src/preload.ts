/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The only way from the window to the main process: messages of the bridge, nothing else. */

import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { ADAPTER_BRIDGE_EVENT_KEY } from '@/common/adapter/constant';

contextBridge.exposeInMainWorld('electronAPI', {
  emit: (name: string, data: unknown) => ipcRenderer.invoke(ADAPTER_BRIDGE_EVENT_KEY, JSON.stringify({ name, data })),
  on: (callback: (event: { event: unknown; value: string }) => void) => {
    const handler = (event: unknown, value: string) => callback({ event, value });
    ipcRenderer.on(ADAPTER_BRIDGE_EVENT_KEY, handler);
    return () => {
      ipcRenderer.off(ADAPTER_BRIDGE_EVENT_KEY, handler);
    };
  },
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
});
