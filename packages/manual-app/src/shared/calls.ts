/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The calls only the manual program has. For the manual itself and the document standards it answers
 * the same ones as Woody (`ipcBridge.manualRun`, `ipcBridge.docStandards`), with the id of a project
 * as `team_id`. Failures reject with an Error whose message is a key of `manualApp.errors`.
 */

import { bridge } from '@/common/platform/bridge';
import { replyProvider } from '@/common/platform/replyProvider';
import type {
  AppInfo,
  AppSettings,
  CodeView,
  FolderLook,
  ModelInput,
  ModelKind,
  ModelSettings,
  Progress,
  Project,
  ProjectCard,
  ProjectInput,
} from './types';

export const appCalls = {
  info: replyProvider<AppInfo, void>('manual-app.info'),
  settings: replyProvider<AppSettings, void>('manual-app.settings'),
  saveSettings: replyProvider<AppSettings, Partial<AppSettings>>('manual-app.save-settings'),
};

export const projectCalls = {
  list: replyProvider<ProjectCard[], void>('manual-app.projects'),
  /** Adds a project, or changes the one with its id. */
  save: replyProvider<Project, ProjectInput>('manual-app.save-project'),
  /** Takes it off the list; its folders and files stay as they are. */
  remove: replyProvider<void, { id: string }>('manual-app.remove-project'),
  look: replyProvider<FolderLook, { folder: string; kind: 'code' | 'requirements' }>('manual-app.look'),
  /** Where the manuals of a project go unless the user says otherwise. */
  proposedOutput: replyProvider<string, { name: string }>('manual-app.proposed-output'),
  progress: replyProvider<Progress, { id: string; known?: string }>('manual-app.progress'),
  /** The lines around a place in the code of a project; null when they cannot be read. */
  code: replyProvider<CodeView | null, { id: string; file: string; line: number }>('manual-app.code'),
  /** A manual is done or cannot go on, and the user asked to see it. */
  shown: bridge.buildEmitter<{ id: string }>('manual-app.show-project'),
};

export const modelCalls = {
  get: replyProvider<ModelSettings | null, void>('manual-app.model'),
  /** The models a service offers. */
  offered: replyProvider<string[], { kind: ModelKind; address: string; key?: string }>('manual-app.models'),
  save: replyProvider<ModelSettings, ModelInput>('manual-app.save-model'),
  /** Asks the saved model something; empty when it answers, otherwise what the service says. */
  test: replyProvider<string, void>('manual-app.test-model'),
};
