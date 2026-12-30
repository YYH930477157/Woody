/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The main process of the manual program. */

import './identity';
import '@/common/platform/register-electron';
import '@process/utils/configureConsoleLog';
import path from 'node:path';
import { app, BrowserWindow, dialog, nativeTheme, Notification, shell } from 'electron';
import { httpRequest } from '@/common/adapter/httpBridge';
import { initMainAdapterWithWindow } from '@/common/adapter/main';
import type { ManualNotice } from '@/common/types/todo/manualRun';
import { projectCalls } from '../shared/calls';
import { TITLE_BAR_HEIGHT } from '../shared/identity';
import type { AppInfo, Project } from '../shared/types';
import { startBackend, stopBackend } from './backend';
import { offerTools } from './backend/tools';
import { startTexts, translate } from './texts';
import { setUpWork } from './work';

const SIZE = { width: 1320, height: 860, minWidth: 800, minHeight: 560 };
/** The colors of the bar and its buttons, as the page has them. */
const BAR = { light: { color: '#eef2ef', symbolColor: '#17211d' }, dark: { color: '#111714', symbolColor: '#e7eeea' } };
/** Longer than this nothing keeps the program from ending. */
const QUIT_MS = 10_000;

const resources = app.isPackaged ? process.resourcesPath : path.resolve('resources');
let win: BrowserWindow | null = null;
let quitting = false;
/** The name of a project whose manual is being written. */
let writing: () => string | null = () => null;

const barNow = () => ({ ...BAR[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'], height: TITLE_BAR_HEIGHT - 1 });

function openWindow(): BrowserWindow {
  const next = new BrowserWindow({
    ...SIZE,
    title: translate('manualApp.name'),
    icon: path.join(resources, app.isPackaged ? 'manual-app.ico' : 'manual-app/app.ico'),
    backgroundColor: barNow().color,
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: barNow() }),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      // Paths and model names are no words to be marked as wrong.
      spellcheck: false,
    },
  });
  win = next;
  initMainAdapterWithWindow(next);
  next.once('ready-to-show', () => next.show());
  next.on('close', (event) => {
    const name = writing();
    if (quitting || !name) return;
    event.preventDefault();
    askToClose(next, name).catch((error: unknown) => console.warn('[ManualApp] asking before closing failed:', error));
  });
  next.on('closed', () => {
    if (win === next) win = null;
  });
  // Links belong in the browser; the window only shows the program itself.
  next.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  next.webContents.on('will-navigate', (event, url) => {
    if (url !== next.webContents.getURL()) event.preventDefault();
  });
  const page = process.env.ELECTRON_RENDERER_URL;
  const loaded =
    !app.isPackaged && page ? next.loadURL(page) : next.loadFile(path.join(__dirname, '../renderer/index.html'));
  loaded.catch((error: unknown) => console.error('[ManualApp] the page did not load:', error));
  return next;
}

/** Closing the window ends the program, and with it the work on a manual. */
async function askToClose(asked: BrowserWindow, name: string): Promise<void> {
  const text = (key: string) => translate(`manualApp.quit.${key}`, { name });
  const { response } = await dialog.showMessageBox(asked, {
    type: 'question',
    title: translate('manualApp.name'),
    message: text('title'),
    detail: text('content'),
    buttons: [text('minimize'), text('quit'), text('cancel')],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (response === 0) asked.minimize();
  if (response === 1) app.quit();
}

function showWindow(): BrowserWindow {
  const shown = win ?? openWindow();
  if (shown.isMinimized()) shown.restore();
  shown.show();
  shown.focus();
  return shown;
}

/** While the user looks at the program it says so itself. */
function tellEnded(project: Project, state: ManualNotice['state']): void {
  if (win?.isFocused()) return;
  // Windows may keep back what a program that was never installed has to say, but its button always flashes.
  win?.flashFrame(true);
  if (!Notification.isSupported()) return;
  const notice = new Notification({
    title: translate(`manualApp.notice.${state}.title`, { name: project.name }),
    body: translate(`manualApp.notice.${state}.body`),
  });
  notice.on('click', () => {
    showWindow();
    projectCalls.shown.emit({ id: project.id });
  });
  notice.show();
}

async function start(): Promise<void> {
  const backend = startBackend();
  let tools: Promise<string> | null = null;
  const work = await setUpWork({
    info: async (): Promise<AppInfo> => {
      const version = app.getVersion();
      try {
        return { version, port: await backend, failure: null };
      } catch (error) {
        return { version, port: 0, failure: error instanceof Error ? error.message : String(error) };
      }
    },
    tools: async () => {
      await backend;
      const entry = path.join(resources, 'bundled-mcp', 'todo-mcp', 'index.js');
      tools ??= offerTools(httpRequest, entry, process.execPath);
      return tools.catch((error: unknown) => {
        tools = null;
        throw error;
      });
    },
    ended: tellEnded,
  });
  writing = work.writing;
  const { language, theme } = work.settings.get();
  nativeTheme.themeSource = theme;
  await startTexts(language);
  nativeTheme.on('updated', () => {
    if (win && process.platform !== 'darwin') win.setTitleBarOverlay(barNow());
  });
  backend.catch((error: unknown) => console.error('[ManualApp] AionCore did not start:', error));
  openWindow();

  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    const stopped = work
      .dispose()
      .catch((error: unknown) => console.warn('[ManualApp] stopping the work failed:', error))
      .then(stopBackend);
    void Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, QUIT_MS))])
      .catch((error: unknown) => console.warn('[ManualApp] stopping AionCore failed:', error))
      .finally(() => app.exit(0));
  });
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => void showWindow());
  app.on('activate', () => void showWindow());
  app.on('window-all-closed', () => app.quit());
  app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      console.error('[ManualApp] starting failed:', error);
      app.exit(1);
    });
} else {
  app.quit();
}
