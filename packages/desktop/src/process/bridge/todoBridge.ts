/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Todo IPC bridge — renderer-facing handlers backed by the file store.
 *
 * scanNow runs the two-phase pipeline: (1) refresh the email snapshot via the
 * source adapter (Outlook v1), (2) trigger the email-scan cron job so an
 * agent turn does the LLM extraction. The cron job itself is created in
 * runBackendMigrations (see TODO_SCAN_JOB_NAME there). Scheduled runs skip
 * phase (1) here; the todo MCP refreshes a stale snapshot on first read.
 *
 * Todos synced from Plane are changed in Plane first: ticking and edits go
 * through the Plane service, which updates todo.json once Plane accepted.
 *
 * Workbenches (one per team) keep their project aliases and requirement folder
 * in workbench.json; their team's output folder comes from the backend.
 *
 * Document standards (rules, templates, the code guide) live in doc-standards/
 * for the documentation expert, which reads them through the todo MCP.
 *
 * The document library of a team's project lives in its workspace's .woody/doc-library/; the
 * embedding model chosen for it is kept in doc-library.json, its key stays in this process.
 */

import { ipcBridge } from '@/common';
import { httpRequest } from '@/common/adapter/httpBridge';
import { fetchEmailSnapshot, resolveEmailScriptPath } from '@process/services/todo/emailSource';
import { mapTodoScanSession, type CronConversationApi } from '@process/services/todo/emailScanSessions';
import { setTodoAgentHandlers } from '@process/services/todo/agentRpc';
import { describeDocSample } from '@process/services/todo/docSample';
import { createDocStandardsStore, describeDocStandard } from '@process/services/todo/docStandards';
import { answerDocLibraryTool, getDocLibrary, testEmbeddingModel } from '@process/services/memory/docLibrary';
import { createManualService } from '@process/services/memory/manual';
import {
  areaNames,
  beyondGuides,
  guidesFor,
  guidesText,
  matchGuides,
} from '@process/services/memory/manual/checks/guides';
import { builtinTemplateFile, chaptersOfBuiltin } from '@process/services/memory/manual/office/builtin';
import { chapterSources, LABEL_LEVELS } from '@process/services/memory/manual/office/sources';
import { openWord } from '@process/services/memory/manual/office/template';
import { createManualConversations } from '@process/services/memory/manual/workbench/conversations';
import { createManualDrive } from '@process/services/memory/manual/workbench/drive';
import { createHandOver } from '@process/services/memory/manual/workbench/handOver';
import { getCmakeRuntime } from '@process/services/cmake/runtime';
import i18n from '@process/services/i18n';
import { createPlaneService, PlaneApiError } from '@process/services/todo/plane';
import { describePlaneItem, planeErrorText } from '@process/services/todo/plane/details';
import { surveyFileName } from '@process/services/todo/plane/survey';
import { createTodoStoreService, getTodoDir, getTodoSnapshotPath, newTodoId } from '@process/services/todo/todoStore';
import {
  backendWorkbenchApi,
  describeWorkbenchDirectory,
  teamOutputDir,
  workbenchInfo,
} from '@process/services/todo/workbenchInfo';
import { createWorkbenchStore, listDocuments } from '@process/services/todo/workbenchStore';
import { createAppNightDutyService } from '@process/services/todo/nightDuty';
import { showNotification } from '@process/bridge/notificationBridge';
import { getGitBridgeRuntime } from '@process/bridge/sourceControlBridge/runtime';
import { onConfirmedQuit } from '@process/startup/quitCleanup';
import { app, BrowserWindow, dialog, net, powerSaveBlocker, safeStorage, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import type { ICronJob } from '@/common/adapter/ipcBridge';
import { BUILTIN_LANGUAGES, builtinLanguageOf, type BuiltinLanguage } from '@/common/types/todo/docStandards';
import { manualFileName, type ManualArea, type ManualNotice } from '@/common/types/todo/manualRun';
import type { TodoScanSession } from '@/common/types/todo/todoTypes';

export const TODO_SCAN_JOB_NAME = 'Todo email scan';
/** Evidence for a manual waits this long for the compile status of its lines. */
const COMPILED_LINES_MS = 20_000;

/** Nights that were running when Woody stopped resume (or end) once the backend answers. */
function resumeNightDutyWhenBackendIsUp(resume: () => Promise<void>, attempt = 0): void {
  const port = (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort;
  if (!port) {
    if (attempt < 120) setTimeout(() => resumeNightDutyWhenBackendIsUp(resume, attempt + 1), 5000);
    return;
  }
  // The backend restores its teams a moment after it answers.
  setTimeout(() => void resume().catch((error) => console.warn('[NightDuty] resume failed:', error)), 5000);
}

let scanInFlight = false;

/** Asks the user where to save a file, starting in Downloads; null when they cancel. */
async function askSavePath(name: string, filter: Electron.FileFilter): Promise<string | null> {
  const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const options: Electron.SaveDialogOptions = {
    defaultPath: path.join(app.getPath('downloads'), name),
    filters: [filter],
  };
  const result = parent ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
  return result.canceled || !result.filePath ? null : result.filePath;
}

export function initTodoBridge(): void {
  const store = createTodoStoreService();
  const workbenches = createWorkbenchStore(path.join(getTodoDir(), 'workbench.json'));
  let prunePlaneImages = (): void => {};
  const plane = createPlaneService({
    configFile: path.join(getTodoDir(), 'plane.json'),
    cipher: {
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (plaintext) => safeStorage.encryptString(plaintext),
      decrypt: (encrypted) => safeStorage.decryptString(encrypted),
    },
    store,
    // Chromium's network stack: the system's certificates and proxy rules, which an intranet Plane needs.
    fetch: (url, init) => net.fetch(url, init),
    newId: newTodoId,
    appVersion: app.getVersion(),
    imagesDir: path.join(getTodoDir(), 'plane-images'),
    // A project renamed in Plane shows its new name on the workbenches bound to it.
    onProjects: (connection_id, projects) => void workbenches.renamePlaneProjects(connection_id, projects),
    onSynced: () => prunePlaneImages(),
  });
  prunePlaneImages = () => {
    void plane.pruneImages();
  };
  const planeItem = (id: string) => store.list().find((todo) => todo.id === id && todo.plane_ref);
  const docStandards = createDocStandardsStore(path.join(getTodoDir(), 'doc-standards'));
  // Chromium's network stack: system certificates and proxy rules, which intranet embedding services need.
  const embeddingFetch = (url: string, init: RequestInit) => net.fetch(url, init);
  const library = getDocLibrary(path.join(getTodoDir(), 'doc-library.json'), embeddingFetch);
  const teamOf = async (team_id: string) => (await backendWorkbenchApi.teams()).find((entry) => entry.id === team_id);
  /** The team's project folder, which holds its document library; null when it has none. */
  const teamWorkspace = async (team_id: string): Promise<string | null> => {
    const team = await teamOf(team_id);
    return team?.workspace?.trim() ? team.workspace : null;
  };
  const libraryWorkspace = async (team_id: string): Promise<string> => {
    const workspace = await teamWorkspace(team_id);
    if (!workspace) throw new Error('docLibrary.workspace');
    return workspace;
  };

  const compiledCode = async (workspace: string, chosen?: string) =>
    (await getCmakeRuntime()).service.compiledCode(workspace, chosen);
  // Without a configured build the manual can still be written; its compile status is unknown then.
  const buildLabel = (workspace: string, chosen?: string): Promise<string | null> =>
    compiledCode(workspace, chosen).then(
      ({ label }) => label || 'default',
      (): null => null
    );
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const manualStandard = () => docStandards.get().standards.manual;
  /** The built-in template serves until the user chooses one of their own. */
  const builtinLanguage = (): BuiltinLanguage => builtinLanguageOf(manualStandard().builtin, i18n.language);
  const builtinFile = (language = builtinLanguage()) =>
    builtinTemplateFile(path.join(getTodoDir(), 'doc-standards', 'builtin'), language);
  const manualTemplate = async (language?: BuiltinLanguage): Promise<string> =>
    manualStandard().template?.path ?? builtinFile(language);
  const manualChapters = (language = builtinLanguage()) => {
    const { template, chapters = [] } = manualStandard();
    return template ? chapters : chaptersOfBuiltin(language, chapters);
  };
  const moduleGuides = () => guidesFor(builtinLanguageOf(undefined, i18n.language), manualStandard().guides);
  /** What a manual can be asked for without a requirement list: the checklists, as either language calls them. */
  const manualAreas = (): ManualArea[] => {
    const [zh, en] = BUILTIN_LANGUAGES.map((language) => guidesFor(language));
    return moduleGuides()
      .filter(({ text }) => text.trim())
      .map(({ id, name, origin }) => {
        const [inChinese, inEnglish] = [zh, en].map((guides) => guides.find((guide) => guide.id === id)?.name ?? name);
        return { name, called: origin === 'builtin' ? { zh: inChinese, en: inEnglish } : { zh: name, en: name } };
      });
  };
  /** The checklists for an expert that writes without the program. */
  const guidesFile = async (): Promise<string> => {
    const file = path.join(getTodoDir(), 'doc-standards', 'checklists.md');
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(file, guidesText(moduleGuides()), 'utf8');
    return file;
  };
  const manual = createManualService({
    template: (language) => {
      const { template, builtin } = manualStandard();
      // A manual from before they kept their language stays with its template when that of the app changes.
      if (!template && !builtin) docStandards.setBuiltin(builtinLanguage());
      return manualTemplate(language);
    },
    language: () => (manualStandard().template ? undefined : builtinLanguage()),
    chapters: manualChapters,
    rules: () => manualStandard().rules,
    guides: moduleGuides,
    beyond: () => beyondGuides(builtinLanguageOf(undefined, i18n.language)),
    spoken: () => builtinLanguageOf(undefined, i18n.language),
    format: () => manualStandard().format,
    build: buildLabel,
    builds: async (workspace) => (await getCmakeRuntime()).service.compiledBuilds(workspace).catch((): string[] => []),
    inputs: (workspace, chosen) =>
      compiledCode(workspace, chosen)
        .then((code) => code.inputs())
        .catch((): null => null),
    compiled: (workspace, chosen) => async (places) => {
      const code = await compiledCode(workspace, chosen).catch((): null => null);
      if (!code) return null;
      const absolute = places.map(({ file, line }) => ({ file: path.resolve(workspace, file), line }));
      return code.lines(absolute, COMPILED_LINES_MS);
    },
    t: (key, values) => i18n.t(key, values ?? {}),
  });
  /** A manual takes long: the user is told where they are now, in the app or outside of it. */
  const tellManualEnded = async (team_id: string, state: ManualNotice['state']): Promise<void> => {
    try {
      const workspace = state === 'done' ? await teamWorkspace(team_id) : null;
      if (workspace) {
        await handOver.ended(team_id, workspace, state).catch((error: unknown) => {
          console.warn('[TodoBridge] the expert could not be told that the manual is finished:', error);
        });
      }
      const run = workspace ? await manual.view(workspace) : null;
      const differences = run?.fresh ?? 0;
      const name = (await teamOf(team_id))?.name ?? '';
      ipcBridge.manualRun.ended.emit({ team_id, name, state, differences });
      const key = 'team.workbench.docs.manualDrive.notice';
      await showNotification({
        title: i18n.t(`${key}.title`, { name }),
        body: i18n.t(`${key}.${differences > 0 ? 'doneLook' : state}`, { count: differences }),
      });
    } catch (error) {
      console.warn('[TodoBridge] could not tell that the manual ended:', error);
    }
  };
  const manualDrive = createManualDrive({
    manual,
    conversations: createManualConversations((method, url, body) => httpRequest(method, url, body), {
      wait,
      now: Date.now,
    }),
    t: (key, values) => i18n.t(key, values ?? {}),
    wait,
    ended: (team_id, state) => void tellManualEnded(team_id, state),
    hold: () => {
      const handle = powerSaveBlocker.start('prevent-app-suspension');
      return () => powerSaveBlocker.stop(handle);
    },
  });
  onConfirmedQuit(() => manualDrive.dispose());
  const handOver = createHandOver({
    manual,
    drive: manualDrive,
    teams: () => backendWorkbenchApi.teams(),
    isBusy: async (conversation_id) => {
      const path = `/api/conversations/${encodeURIComponent(conversation_id)}`;
      return Boolean(
        (await httpRequest<{ runtime?: { is_processing?: boolean } }>('GET', path)).runtime?.is_processing
      );
    },
    lists: async (team_id) =>
      (await listDocuments(workbenches.get(team_id).requirements_dir)).files
        .filter(({ ext }) => ['xlsx', 'xlsm'].includes(ext))
        .map((file) => file.path),
    areas: manualAreas,
    meant: (names) => areaNames(moduleGuides(), names),
    language: () => (manualStandard().template ? undefined : builtinLanguage()),
    output: async (team, language) =>
      path.join(
        (await teamOutputDir(backendWorkbenchApi, team)) ?? path.join(team.workspace, '.woody', 'manual'),
        manualFileName((key, values) => i18n.t(key, values ?? {}), team.name, language)
      ),
    tell: (team_id, slot_id, content) =>
      httpRequest('POST', `/api/teams/${encodeURIComponent(team_id)}/agents/${encodeURIComponent(slot_id)}/messages`, {
        content,
      }),
    t: (key, values) => i18n.t(key, values ?? {}),
  });
  const manualWorkspace = async (team_id: string): Promise<string> =>
    (await teamWorkspace(team_id)) ??
    (() => {
      throw new Error('manualRun.noProject');
    })();

  // Agents read a work item through the todo MCP; the token stays here.
  setTodoAgentHandlers({
    planeItem: async (query) => {
      try {
        return { text: describePlaneItem(await plane.itemDetails(query)) };
      } catch (error) {
        return { text: planeErrorText(error instanceof PlaneApiError ? error.code : 'HTTP'), error: true };
      }
    },
    workbench: async (query) => {
      try {
        return await workbenchInfo(backendWorkbenchApi, (id) => workbenches.get(id), store.list(), query);
      } catch (error) {
        console.warn('[TodoBridge] workbench_info failed:', error);
        return { text: 'The workbench list could not be read right now; try again in a moment.', error: true };
      }
    },
    workbenchDirectory: async () => {
      try {
        return {
          text: describeWorkbenchDirectory(await backendWorkbenchApi.teams(), (id) => workbenches.get(id)),
        };
      } catch (error) {
        console.warn('[TodoBridge] the workbench directory failed:', error);
        return { text: 'The workbench list could not be read right now.', error: true };
      }
    },
    docStandard: async () => ({
      text: describeDocStandard(docStandards.get(), {
        builtin: await builtinFile(),
        language: builtinLanguage(),
        guides: await guidesFile(),
      }),
    }),
    docLibrary: (request) => answerDocLibraryTool(library.service, request),
    manualRun: (workspace, request) => handOver.answer(workspace, request),
  });

  ipcBridge.docStandards.get.provider(() => docStandards.get());
  ipcBridge.docStandards.save.provider((input) => docStandards.save(input));
  ipcBridge.docStandards.setTemplate.provider(({ kind, path: source }) => docStandards.setTemplate(kind, source));
  ipcBridge.docStandards.describeSample.provider(async (sample) =>
    describeDocSample('path' in sample ? sample.path : await builtinFile(sample.builtin))
  );
  ipcBridge.docStandards.chapters.provider(async () => {
    const word = await openWord(await manualTemplate());
    const guides = moduleGuides();
    return chapterSources(word.chapters, manualChapters())
      .filter((chapter) => chapter.level <= LABEL_LEVELS)
      .map((chapter) =>
        chapter.source === 'generated' && !chapter.inherited
          ? { ...chapter, guides: matchGuides(guides, chapter.title, []).map(({ name }) => name) }
          : chapter
      );
  });
  ipcBridge.docStandards.guides.provider(async () => moduleGuides());
  ipcBridge.docStandards.saveGuide.provider(async (guide) => {
    docStandards.saveGuide(guide);
    return moduleGuides();
  });
  ipcBridge.docStandards.removeGuide.provider(async ({ id }) => {
    docStandards.removeGuide(id);
    return moduleGuides();
  });
  ipcBridge.docStandards.saveChapters.provider(({ labels }) => docStandards.saveChapters(labels));
  ipcBridge.docStandards.setBuiltin.provider(({ language }) => docStandards.setBuiltin(language));
  ipcBridge.docStandards.exportBuiltin.provider(async ({ language }) => {
    const file = await builtinFile(language);
    const target = await askSavePath(i18n.t('settings.docStandards.builtin.fileName'), {
      name: i18n.t('settings.docStandards.fileTypes.docx'),
      extensions: ['docx'],
    });
    if (target) await fs.promises.copyFile(file, target);
    return target;
  });

  ipcBridge.manualRun.state.provider(async ({ team_id }) => {
    const workspace = await teamWorkspace(team_id);
    if (!workspace) return null;
    const { template } = manualStandard();
    const run = await manual.view(workspace);
    return {
      template: template ? { name: template.name } : { builtin: run?.language ?? builtinLanguage() },
      run,
      drive: manualDrive.state(workspace),
    };
  });
  ipcBridge.manualRun.builds.provider(async ({ team_id }) => manual.builds(await manualWorkspace(team_id)));
  ipcBridge.manualRun.listInfo.provider(({ list, sheet }) => manual.listInfo(list, sheet));
  ipcBridge.manualRun.areas.provider(async () => manualAreas());
  ipcBridge.manualRun.start.provider(async ({ team_id, ...order }) =>
    manualDrive.start(team_id, await manualWorkspace(team_id), order)
  );
  ipcBridge.manualRun.changes.provider(async ({ team_id, ...input }) =>
    manual.changes(await manualWorkspace(team_id), { ...input, output: '', cover: [] })
  );
  ipcBridge.manualRun.update.provider(async ({ team_id, ...input }) => {
    const workspace = await manualWorkspace(team_id);
    await manualDrive.decide(team_id, workspace, () => manual.update(workspace, input));
  });
  ipcBridge.manualRun.resume.provider(async ({ team_id }) =>
    manualDrive.start(team_id, await manualWorkspace(team_id))
  );
  ipcBridge.manualRun.stop.provider(async ({ team_id }) => manualDrive.stop(await manualWorkspace(team_id)));
  ipcBridge.manualRun.questions.provider(async ({ team_id }) => manual.questions(await manualWorkspace(team_id)));
  ipcBridge.manualRun.decide.provider(async ({ team_id, ...given }) => {
    const workspace = await manualWorkspace(team_id);
    await manualDrive.decide(team_id, workspace, () => manual.decided(workspace, given));
  });
  ipcBridge.manualRun.looked.provider(async ({ team_id }) => manual.looked(await manualWorkspace(team_id)));
  ipcBridge.manualRun.revise.provider(async ({ team_id, wishes }) => {
    const workspace = await manualWorkspace(team_id);
    await manualDrive.decide(team_id, workspace, () => manual.revise(workspace, wishes));
  });
  ipcBridge.manualRun.importDecisions.provider(async ({ team_id, file }) => {
    const workspace = await manualWorkspace(team_id);
    await manualDrive.decide(team_id, workspace, async () => {
      const { error, text } = await manual.answer(workspace, { op: 'decide', file });
      if (error) throw new Error(`manualRun.workbook\n${text}`);
    });
  });

  ipcBridge.docLibrary.state.provider(async ({ team_id }) => {
    const workspace = await teamWorkspace(team_id);
    return workspace ? library.service.state(workspace) : null;
  });
  ipcBridge.docLibrary.add.provider(async ({ team_id, paths }) =>
    library.service.add(await libraryWorkspace(team_id), paths, 'user')
  );
  ipcBridge.docLibrary.remove.provider(async ({ team_id, id }) =>
    library.service.remove(await libraryWorkspace(team_id), id)
  );
  ipcBridge.docLibrary.reindex.provider(async ({ team_id, id }) =>
    library.service.reindex(await libraryWorkspace(team_id), id)
  );
  ipcBridge.docLibrary.retry.provider(async ({ team_id }) => library.service.refresh(await libraryWorkspace(team_id)));
  ipcBridge.docLibrary.search.provider(async ({ team_id, query, k }) =>
    library.service.search(await libraryWorkspace(team_id), query, k)
  );
  ipcBridge.docLibrary.openText.provider(async ({ team_id, id }) => {
    const file = await library.service.textFilePath(await libraryWorkspace(team_id), id);
    const failure = await shell.openPath(file);
    if (failure) throw new Error(failure);
  });
  ipcBridge.docLibrary.model.get.provider(async () => library.config.get());
  ipcBridge.docLibrary.model.save.provider(async (choice) => {
    const saved = await library.config.save(choice);
    library.service.modelChanged();
    return saved;
  });
  ipcBridge.docLibrary.model.test.provider((choice) =>
    testEmbeddingModel(choice, undefined, undefined, embeddingFetch)
  );
  app.once('will-quit', () => library.service.dispose());

  ipcBridge.workbench.list.provider(async () => workbenches.list());
  ipcBridge.workbench.get.provider(async ({ team_id }) => workbenches.get(team_id));
  ipcBridge.workbench.save.provider(async ({ name, ...input }) => {
    // A deleted team's settings stay in the file; only live teams keep their Plane projects.
    const live = input.plane_projects?.length
      ? await backendWorkbenchApi.teams().then(
          (teams) => new Set(teams.map((team) => team.id)),
          (): undefined => undefined
        )
      : undefined;
    return workbenches.save(input, name, live);
  });
  // Night duty: AionCore keeps the night; Woody keeps the worktree, the commits and the report.
  const nightDuty = createAppNightDutyService(getGitBridgeRuntime);
  ipcBridge.workbench.night.status.provider(async ({ team_id }) => nightDuty.status(team_id));
  ipcBridge.workbench.night.start.provider(async (params) => nightDuty.start(params));
  ipcBridge.workbench.night.end.provider(async ({ team_id }) => nightDuty.end(team_id, 'user'));
  ipcBridge.workbench.night.answer.provider(async ({ team_id, record_id, blocker_id, answer }) =>
    nightDuty.answer(team_id, record_id, blocker_id, answer)
  );
  ipcBridge.workbench.night.moveToWorktree.provider(async ({ team_id }) => nightDuty.moveToWorktree(team_id));
  resumeNightDutyWhenBackendIsUp(() => nightDuty.resume());
  app.once('will-quit', () => nightDuty.dispose());

  ipcBridge.workbench.documents.provider(async ({ team_id, folder }) => {
    if (folder === 'requirements') return listDocuments(workbenches.get(team_id).requirements_dir);
    const team = (await backendWorkbenchApi.teams()).find((entry) => entry.id === team_id);
    const outputs = await listDocuments(team ? await teamOutputDir(backendWorkbenchApi, team) : null);
    // The team's output folder appears with the first file a member writes: until then it is empty.
    if (outputs.problem !== 'missing') return outputs;
    const { problem: _missing, ...empty } = outputs;
    return empty;
  });

  ipcBridge.todo.handOff.provider(({ id, team_id, team_name }) => store.handOff({ id, team_id, team_name }));

  ipcBridge.todo.list.provider(() => store.list());

  ipcBridge.todo.create.provider(({ title, notes, due_at, requester, project, status, blocked_reason, subtasks }) =>
    store.create({ title, notes, due_at, requester, project, status, blocked_reason, subtasks, source: 'manual' })
  );

  ipcBridge.todo.update.provider(({ id, title, notes, due_at, requester, project, status, blocked_reason, subtasks }) =>
    planeItem(id)
      ? plane.update(id, { title, due_at, subtasks })
      : store.update({ id, title, notes, due_at, requester, project, status, blocked_reason, subtasks })
  );

  ipcBridge.todo.setDone.provider(async ({ id, done }) => {
    if (!planeItem(id)) return store.setDone({ id, done });
    const updated = await plane.setDone(id, done);
    if (done) void plane.pruneImages();
    return updated;
  });

  ipcBridge.todo.skippedEmails.provider(async () => store.skippedEmails());

  ipcBridge.todo.dismissEmail.provider(({ id }) => store.dismissEmailTodo({ id }));

  ipcBridge.todo.restoreEmail.provider(
    ({ message_id, title, notes, due_at, requester, project, status, blocked_reason, subtasks }) =>
      store.restoreSkippedEmail({
        message_id,
        title,
        notes,
        due_at,
        requester,
        project,
        status,
        blocked_reason,
        subtasks,
      })
  );

  // A Plane work item leaves the list when it is closed or reassigned in Plane, not by deleting it here.
  ipcBridge.todo.remove.provider(async ({ id }) => (planeItem(id) ? false : store.remove({ id })));

  ipcBridge.plane.config.provider(() => plane.view());
  ipcBridge.plane.save.provider((input) => plane.save(input));
  ipcBridge.plane.test.provider((input) => plane.test(input));
  ipcBridge.plane.remove.provider(({ id }) => plane.remove(id));
  ipcBridge.plane.sync.provider((input) => plane.sync(input?.id));
  ipcBridge.plane.states.provider(({ id }) => plane.states(id));
  ipcBridge.plane.setState.provider(async ({ id, state_id }) => {
    const updated = await plane.setState(id, state_id);
    if (updated?.status === 'done') void plane.pruneImages();
    return updated;
  });
  ipcBridge.plane.comment.provider(({ id, text }) => plane.comment(id, text));
  ipcBridge.plane.survey.provider(({ id, samples }) => plane.survey(id, samples));
  ipcBridge.plane.saveSurvey.provider(async ({ text, name }) => {
    const target = await askSavePath(surveyFileName(name), { name: 'Markdown', extensions: ['md'] });
    if (target) await fs.promises.writeFile(target, text, 'utf8');
    return target;
  });
  plane.start();
  void plane.pruneImages();

  ipcBridge.todo.scanNow.provider(async () => {
    if (scanInFlight) {
      return { ok: false, message: 'scan_in_progress', emails_fetched: 0 };
    }
    scanInFlight = true;

    try {
      // 快照先行:即使 agent 执行失败,邮件也已在快照里,下次扫描仍能消化。
      // Snapshot first: even if the agent turn fails, the emails are captured
      // and the next scan still processes them.
      const fetch = await fetchEmailSnapshot();
      await store.withLock((data) => {
        data.last_scan_at = Date.now();
        data.last_scan_status = fetch.ok ? 'snapshot-ok' : `snapshot-failed: ${fetch.message}`;
      });

      if (!fetch.ok) {
        return { ok: false, message: fetch.message, emails_fetched: 0 };
      }

      try {
        const jobs = (await httpRequest<ICronJob[]>('GET', '/api/cron/jobs')) || [];
        const scanJob = jobs.find((job) => job.name === TODO_SCAN_JOB_NAME);
        if (!scanJob) {
          // 结构化代码而非拼接文案:渲染层按 i18n 本地化展示。
          // A structured code, not prose: the renderer localizes it via i18n.
          return { ok: false, message: 'no_scan_job', emails_fetched: fetch.emails };
        }
        const runResult = await httpRequest<{ conversation_id?: string }>('POST', `/api/cron/jobs/${scanJob.id}/run`);
        return {
          ok: true,
          message: 'scan started',
          emails_fetched: fetch.emails,
          conversation_id: runResult?.conversation_id,
          job_id: scanJob.id,
        };
      } catch (error) {
        return {
          ok: false,
          message: `agent scan failed to start: ${error instanceof Error ? error.message : String(error)}`,
          emails_fetched: fetch.emails,
        };
      }
    } finally {
      scanInFlight = false;
    }
  });

  ipcBridge.todo.scanSessions.provider(async () => {
    try {
      const jobs = (await httpRequest<ICronJob[]>('GET', '/api/cron/jobs')) || [];
      const scanJob = jobs.find((job) => job.name === TODO_SCAN_JOB_NAME);
      if (!scanJob) return [];
      const conversations =
        (await httpRequest<CronConversationApi[]>(
          'GET',
          `/api/cron/jobs/${encodeURIComponent(scanJob.id)}/conversations`
        )) || [];
      return conversations
        .map((conversation) => mapTodoScanSession(conversation, TODO_SCAN_JOB_NAME))
        .filter((session): session is TodoScanSession => session !== null);
    } catch (error) {
      console.warn('[TodoBridge] failed to load scan sessions:', error);
      return [];
    }
  });

  ipcBridge.todo.status.provider(async () => {
    const data = store.readStore();
    const scriptReady = fs.existsSync(resolveEmailScriptPath());
    let snapshotFresh = false;
    try {
      const raw = JSON.parse(fs.readFileSync(getTodoSnapshotPath(), 'utf8')) as { fetched_at?: number };
      snapshotFresh = Date.now() - (raw.fetched_at || 0) < 7 * 24 * 60 * 60 * 1000;
    } catch {
      /* no snapshot yet */
    }
    return {
      last_scan_at: data.last_scan_at ?? null,
      last_scan_status: data.last_scan_status ?? null,
      source_ready: scriptReady && snapshotFresh,
      source_message: scriptReady
        ? snapshotFresh
          ? 'outlook'
          : 'outlook (no snapshot yet)'
        : 'email source script missing',
    };
  });
}
