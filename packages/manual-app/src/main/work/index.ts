/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Puts the manual service, the chats that write and the window's calls together. */

import path from 'node:path';
import { app, BrowserWindow, dialog, nativeTheme, powerSaveBlocker } from 'electron';
import { ipcBridge } from '@/common';
import { httpRequest } from '@/common/adapter/httpBridge';
import { withoutReserved, type ManualNotice } from '@/common/types/todo/manualRun';
import { provideDocStandards, provideManualRun } from '@process/bridge/todoBridge/manualProviders';
import { CmakeService } from '@process/services/cmake';
import { createManualConversations } from '@process/services/memory/manual/workbench/conversations';
import { createManualDrive } from '@process/services/memory/manual/workbench/drive';
import { createManualSetup } from '@process/services/memory/manual/workbench/setup';
import { setTodoAgentHandlers } from '@process/services/todo/agentRpc';
import { describeDocStandard } from '@process/services/todo/docStandards';
import { listDocuments } from '@process/services/todo/workbenchStore';
import { appCalls, modelCalls, projectCalls } from '../../shared/calls';
import { percentOf } from '../../shared/percent';
import type { AppInfo, Project, ProjectCard } from '../../shared/types';
import { createModel } from '../backend/model';
import { lookInto, readAround } from '../projects/scan';
import { createProjectStore, createSettingsStore, hideFromGit } from '../projects/store';
import { speak, translate } from '../texts';
import { guardedConversations } from './gatekeeper';
import { createWatcher } from './watcher';

export type WorkOptions = {
  info: () => Promise<AppInfo>;
  /** The id of the tool server the chats use. */
  tools: () => Promise<string>;
  /** Tells the user about a manual that is done or cannot go on. */
  ended: (project: Project, state: ManualNotice['state']) => void;
};

const NOT_HERE = { text: 'This tool is not available here.', error: true };
const PIECES_ONLY = {
  text: 'The manual is being written piece by piece already. Do only the piece you were given: call manual_run with op: next.',
  error: true,
};
/** Nothing but the expert's own skill: the others are for tools the chats do not have. */
const SKILLS = ['woody-doc-specialist'];

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const windowNow = (): BrowserWindow | undefined => BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];

export async function setUpWork({ info, tools, ended }: WorkOptions) {
  const data = path.join(app.getPath('userData'), 'data');
  const projects = createProjectStore(data);
  const settings = createSettingsStore(data, app.getLocale());
  const model = createModel(httpRequest, settings);
  const cmake = new CmakeService(path.join(data, 'cmake'));
  const setup = createManualSetup({
    dir: path.join(data, 'doc-standards'),
    cmake: async () => cmake,
    appLanguage: () => settings.get().language,
    t: translate,
  });
  const { manual, standards } = setup;

  const projectOf = (id: string): Project => {
    const project = projects.get(id);
    if (!project) throw new Error('manualRun.noProject');
    return project;
  };
  const conversations = createManualConversations(httpRequest, { wait, now: Date.now }, async (id) => ({
    workspace: projectOf(id).code,
    model: await model.forChats(),
    // Every tool asks, and the gatekeeper answers.
    permission: 'default',
    mcp_ids: [await tools()],
    skill_ids: SKILLS,
  }));
  const drive = createManualDrive({
    manual,
    conversations: guardedConversations(httpRequest, conversations),
    t: translate,
    wait,
    chats: () => standards.get().check_chats,
    hold: () => {
      const handle = powerSaveBlocker.start('prevent-app-suspension');
      return () => powerSaveBlocker.stop(handle);
    },
    ended: (id, state) => {
      const project = projects.get(id);
      if (project) ended(project, state);
    },
  });

  const stateOf = async ({ code }: Project) => {
    const { template } = standards.get().standards.manual;
    const [run, overview] = await Promise.all([manual.view(code), manual.overview(code)]);
    const named = template ? { name: template.name } : { builtin: run?.language ?? setup.builtinLanguage() };
    return { template: named, overview, run, drive: drive.state(code) };
  };
  const watcher = createWatcher({ request: httpRequest, manual, drive, stateOf, saveSpent: projects.spent });

  setTodoAgentHandlers({
    planeItem: async () => NOT_HERE,
    workbench: async () => NOT_HERE,
    workbenchDirectory: async () => NOT_HERE,
    docLibrary: async () => NOT_HERE,
    docStandard: async () => ({
      text: describeDocStandard(standards.get(), {
        builtin: await setup.builtinFile(),
        language: setup.builtinLanguage(),
        guides: await setup.guidesFile(),
      }),
    }),
    manualRun: async (workspace, request) =>
      request.op === 'write' || !workspace ? PIECES_ONLY : manual.answer(workspace, request),
  });

  const askSavePath = async (name: string, filter: { name: string; extensions: string[] }): Promise<string | null> => {
    const options = { defaultPath: path.join(app.getPath('documents'), name), filters: [filter] };
    const parent = windowNow();
    const { canceled, filePath } = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options);
    return canceled || !filePath ? null : filePath;
  };
  provideDocStandards(setup, askSavePath, translate);
  provideManualRun(
    setup,
    {
      ...drive,
      start: (id, workspace, order) => {
        drive.start(id, workspace, order);
        watcher.follow(projectOf(id), Boolean(order));
        hideFromGit(workspace).catch((error: unknown) => console.warn('[ManualApp] .gitignore failed:', error));
      },
      decide: async (id, workspace, save) => {
        await drive.decide(id, workspace, save);
        watcher.follow(projectOf(id));
      },
    },
    async (id) => projects.get(id)?.code ?? null
  );
  ipcBridge.workbench.documents.provider(async ({ team_id }) => listDocuments(projectOf(team_id).requirements || null));
  ipcBridge.dialog.showOpen.provider(async (options = {}) => {
    const parent = windowNow();
    const { canceled, filePaths } = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options);
    return canceled ? [] : filePaths;
  });

  appCalls.info.provider(info);
  appCalls.settings.provider(() => settings.get());
  appCalls.saveSettings.provider(async (input) => {
    const saved = settings.save(input);
    nativeTheme.themeSource = saved.theme;
    await speak(saved.language);
    return saved;
  });

  projectCalls.list.provider(() =>
    Promise.all(
      projects.list().map(async (project): Promise<ProjectCard> => {
        const { exists } = await lookInto(project.code, 'requirements').catch(() => ({ exists: false }));
        if (!exists) return { ...project, missing: true, state: null, percent: 0 };
        const state = await stateOf(project).catch((error: unknown): null => {
          console.warn('[ManualApp] a manual could not be read:', error);
          return null;
        });
        const detail = state?.run && !state.run.built ? await manual.detail(project.code) : null;
        return { ...project, missing: false, state, percent: percentOf(state, detail) };
      })
    )
  );
  projectCalls.save.provider(async (input) => {
    const before = input.id ? projects.get(input.id) : null;
    // The chats of a manual in work keep to the folder they were opened in.
    if (before && before.code !== path.resolve(input.code) && drive.state(before.code)?.state === 'running')
      throw new Error('running');
    const project = projects.save(input);
    if (before && before.code !== project.code) watcher.forget(project.id);
    return project;
  });
  projectCalls.remove.provider(async ({ id }) => {
    const project = projects.get(id);
    if (project) await drive.stop(project.code);
    watcher.forget(id);
    projects.remove(id);
  });
  projectCalls.look.provider(({ folder, kind }) => lookInto(folder, kind));
  projectCalls.proposedOutput.provider(({ name }) =>
    path.join(app.getPath('documents'), translate('manualApp.name'), withoutReserved(name).trim() || 'manual')
  );
  projectCalls.progress.provider(({ id, known }) => watcher.progress(projectOf(id), known));
  projectCalls.code.provider(({ id, file, line }) => readAround(projectOf(id).code, file, line));

  modelCalls.get.provider(() => model.get());
  modelCalls.offered.provider((input) => model.offered(input));
  modelCalls.save.provider((input) => model.save(input));
  modelCalls.test.provider(() => model.test());

  return {
    settings,
    /** The name of a project whose manual is being written; null when none is. */
    writing: (): string | null =>
      projects.list().find(({ code }) => drive.state(code)?.state === 'running')?.name ?? null,
    /** Stops the work, which can be taken up again later. */
    async dispose(): Promise<void> {
      await drive.dispose();
      watcher.dispose();
      await cmake.dispose();
    },
  };
}
