/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The projects and settings of the manual program, in JSON files of its data folder. */

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  APP_LANGUAGES,
  APP_THEMES,
  type AppLanguage,
  type AppSettings,
  type Project,
  type ProjectInput,
} from '../../shared/types';

const PROJECTS_FILE = 'projects.json';
const SETTINGS_FILE = 'settings.json';
/** What Woody and this program keep in a project belongs in no version control. */
const GITIGNORE = '# The user manual in work is kept here. It does not belong in Git.\n*\n';

type StoredSettings = AppSettings & { model?: string };

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};
const writeJson = (file: string, value: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(`${file}.tmp`, file);
};

const isProject = (value: unknown): value is Project => {
  const project = value as Partial<Project> | null;
  return typeof project?.id === 'string' && typeof project.name === 'string' && typeof project.code === 'string';
};
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
const numberOf = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
/** Folders are the same whatever their letters and separators; Windows does not tell them apart. */
const folderKey = (folder: string): string => path.resolve(folder).toLowerCase();
const isFolder = (folder: string): boolean => {
  try {
    return path.isAbsolute(folder) && fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
};

export function createProjectStore(dir: string, now: () => number = Date.now) {
  const file = path.join(dir, PROJECTS_FILE);
  const read = (): Project[] => {
    const stored = readJson(file) as { projects?: unknown } | null;
    return (Array.isArray(stored?.projects) ? stored.projects : []).filter(isProject).map((project) => ({
      ...project,
      requirements: textOf(project.requirements),
      output: textOf(project.output),
      created_at: numberOf(project.created_at),
      opened_at: numberOf(project.opened_at),
      spent_ms: numberOf(project.spent_ms),
    }));
  };
  const write = (projects: Project[]): void => writeJson(file, { version: 1, projects });
  const change = (id: string, next: (project: Project) => Project): void =>
    write(read().map((project) => (project.id === id ? next(project) : project)));

  return {
    /** The one used last comes first. */
    list: (): Project[] => read().toSorted((a, b) => b.opened_at - a.opened_at),
    get: (id: string): Project | null => read().find((project) => project.id === id) ?? null,

    save({ id, name, code, requirements, output }: ProjectInput): Project {
      const projects = read();
      const before = id ? projects.find((project) => project.id === id) : undefined;
      if (id && !before) throw new Error('noProject');
      const title = name.trim();
      if (!title) throw new Error('noName');
      if (!isFolder(code)) throw new Error('noCode');
      if (requirements && !isFolder(requirements)) throw new Error('noRequirements');
      if (!path.isAbsolute(output)) throw new Error('noOutput');
      // The manual in work is kept in the code folder: two projects would write over each other.
      if (projects.some((project) => project.id !== id && folderKey(project.code) === folderKey(code)))
        throw new Error('sameCode');
      const project: Project = {
        id: before?.id ?? randomUUID(),
        name: title,
        code: path.resolve(code),
        requirements: requirements ? path.resolve(requirements) : '',
        output: path.resolve(output),
        created_at: before?.created_at ?? now(),
        opened_at: now(),
        // Another code folder has a manual of its own.
        spent_ms: before && folderKey(before.code) === folderKey(code) ? before.spent_ms : 0,
      };
      write(before ? projects.map((entry) => (entry.id === project.id ? project : entry)) : [...projects, project]);
      return project;
    },
    remove: (id: string): void => write(read().filter((project) => project.id !== id)),
    touch: (id: string): void => change(id, (project) => ({ ...project, opened_at: now() })),
    spent: (id: string, spent_ms: number): void => change(id, (project) => ({ ...project, spent_ms })),
  };
}
export type ProjectStore = ReturnType<typeof createProjectStore>;

/** `spoken`: the language of the computer, until the user chooses one. */
export function createSettingsStore(dir: string, spoken: string) {
  const file = path.join(dir, SETTINGS_FILE);
  const first: AppLanguage = spoken.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
  const read = (): StoredSettings => {
    const stored = (readJson(file) ?? {}) as Partial<StoredSettings>;
    return {
      language: APP_LANGUAGES.find((language) => language === stored.language) ?? first,
      theme: APP_THEMES.find((theme) => theme === stored.theme) ?? 'system',
      ...(typeof stored.model === 'string' ? { model: stored.model } : {}),
    };
  };
  return {
    get(): AppSettings {
      const { language, theme } = read();
      return { language, theme };
    },
    save(input: Partial<AppSettings>): AppSettings {
      writeJson(file, { ...read(), ...input });
      return this.get();
    },
    /** The model chosen; its address and key are with the service that calls it. */
    model: (): string => read().model ?? '',
    setModel: (model: string): void => writeJson(file, { ...read(), model }),
  };
}
export type SettingsStore = ReturnType<typeof createSettingsStore>;

/** Keeps what a manual leaves in the code folder out of Git; a file already there stays. */
export async function hideFromGit(code: string): Promise<void> {
  const folder = path.join(code, '.woody', 'manual');
  await fs.promises.mkdir(folder, { recursive: true });
  await fs.promises.writeFile(path.join(folder, '.gitignore'), GITIGNORE, { flag: 'wx' }).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  });
}
