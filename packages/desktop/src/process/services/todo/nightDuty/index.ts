/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Night duty wired to AionCore, Woody's Git runtime and Electron's power saving. */

import fs from 'fs';
import path from 'path';
import { powerSaveBlocker } from 'electron';
import { BackendHttpError, httpRequest } from '@/common/adapter/httpBridge';
import { fromBackendTeam } from '@/common/adapter/teamMapper';
import type { ITeamBatchState } from '@/common/types/team/orchestration';
import type { GitExecutor } from '@process/services/sourceControl/workbench/executor';
import { createTeamWorktreeService } from '@process/services/sourceControl/workbench/operations/teamWorktree';
import { getTodoDir, newTodoId } from '@process/services/todo/todoStore';
import { createNightDutyGit, linkFolder, unlinkFolder } from './nightDutyGit';
import {
  createNightDutyService,
  type BackendNightDuty,
  type NightDutyBackend,
  type NightDutyGit,
} from './nightDutyService';
import { createNightDutyStore } from './nightDutyStore';

const team = (id: string) => `/api/teams/${encodeURIComponent(id)}`;

/** An AionCore call whose failure carries the backend's own message, which the user sees. */
async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  try {
    return await httpRequest<T>(method, url, body);
  } catch (error) {
    if (error instanceof BackendHttpError && error.backendMessage)
      throw new Error(error.backendMessage, { cause: error });
    throw error;
  }
}

export const backendNightDutyApi: NightDutyBackend = {
  team: async (id) => {
    const raw = await call<unknown>('GET', team(id)).catch((): null => null);
    return raw ? fromBackendTeam(raw) : null;
  },
  start: (id, body) => call<BackendNightDuty>('PUT', `${team(id)}/night-duty`, body),
  end: (id) => call<BackendNightDuty | null>('DELETE', `${team(id)}/night-duty`),
  get: (id) => call<BackendNightDuty | null>('GET', `${team(id)}/night-duty`),
  batches: (id) => call<ITeamBatchState[]>('GET', `${team(id)}/batches`),
  stopSession: async (id) => {
    await call<unknown>('DELETE', `${team(id)}/session`);
  },
  sendToMember: async (id, slot_id, content) => {
    await call<unknown>('POST', `${team(id)}/agents/${encodeURIComponent(slot_id)}/messages`, { content });
  },
  moveWorkspace: async (id, workspace, workspace_mode) => {
    await call<unknown>('PATCH', `${team(id)}/workspace`, { workspace, workspace_mode });
  },
};

/** The parts of Woody's Git runtime night duty uses. */
export type NightGitRuntime = {
  git: GitExecutor;
  operationsGit: GitExecutor;
  coordinator: { run: <T>(root: string, operation: () => Promise<T>) => Promise<T> };
  runtime: { capabilities: Parameters<typeof createTeamWorktreeService>[0]['capabilities'] };
};

/** Git calls go through Woody's Git runtime, which is ready a moment after startup. */
function lazyGit(gitRuntime: () => Promise<NightGitRuntime>): NightDutyGit {
  let pending: Promise<NightDutyGit> | undefined;
  const get = () => {
    pending ??= gitRuntime().then((runtime) =>
      createNightDutyGit({
        git: runtime.git,
        run: runtime.coordinator.run,
        teamWorktree: createTeamWorktreeService({
          git: runtime.operationsGit,
          run: runtime.coordinator.run,
          capabilities: runtime.runtime.capabilities,
        }),
      })
    );
    return pending;
  };
  return {
    topLevel: async (folder) => (await get()).topLevel(folder),
    mainRoot: async (root) => (await get()).mainRoot(root),
    describe: async (root) => (await get()).describe(root),
    update: async (root, abort) => (await get()).update(root, abort),
    create: async (folder, name) => (await get()).create(folder, name),
    discard: async (worktree) => (await get()).discard(worktree),
    changed: async (root, files) => (await get()).changed(root, files),
    commit: async (root, files, message) => (await get()).commit(root, files, message),
    ignore: async (root, name) => (await get()).ignore(root, name),
  };
}

export function createAppNightDutyService(gitRuntime: () => Promise<NightGitRuntime>) {
  return createNightDutyService({
    store: createNightDutyStore(path.join(getTodoDir(), 'night-duty.json')),
    backend: backendNightDutyApi,
    git: lazyGit(gitRuntime),
    keepAwake: {
      hold: () => powerSaveBlocker.start('prevent-app-suspension'),
      release: (handle) => {
        if (powerSaveBlocker.isStarted(handle)) powerSaveBlocker.stop(handle);
      },
    },
    linkFolder,
    unlinkFolder,
    exists: async (target) => {
      try {
        await fs.promises.access(target);
        return true;
      } catch {
        return false;
      }
    },
    newId: () => `night_${newTodoId()}`,
  });
}

export type { NightDutyService } from './nightDutyService';
