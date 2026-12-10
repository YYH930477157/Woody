/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Workbench settings (project aliases, bound Plane projects, requirement folder) in workbench.json beside todo.json, and
 * the document listing of a workbench folder. Only the main process writes the file.
 */

import fs from 'fs';
import path from 'path';
import {
  cleanAliases,
  cleanPlaneProjects,
  samePlaneProject,
  type WorkbenchDocument,
  type WorkbenchDocumentList,
  type WorkbenchPlaneProject,
  type WorkbenchSaveParams,
  type WorkbenchSettings,
} from '@/common/types/todo/workbench';
import type { PlaneProjectSummary } from '@/common/types/todo/planeTypes';

type WorkbenchFile = { version: 1; workbenches: WorkbenchSettings[] };

const sameNames = (a: WorkbenchPlaneProject | undefined, b: WorkbenchPlaneProject | undefined): boolean =>
  a?.name === b?.name && a?.identifier === b?.identifier;

/** Documents a workbench shows: office files, PDFs and text. */
export const DOCUMENT_EXTENSIONS = new Set([
  'docx',
  'doc',
  'xlsx',
  'xls',
  'xlsm',
  'csv',
  'pptx',
  'ppt',
  'pdf',
  'md',
  'txt',
]);
export const DOCUMENTS_LIMIT = 300;
/** Folder levels below the chosen folder that are searched. */
const DOCUMENT_DEPTH = 3;
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', '.svn', '.woody']);

const isAbsolute = (dir: string): boolean => path.isAbsolute(dir) || path.win32.isAbsolute(dir);

function readFile(file: string): WorkbenchFile {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<WorkbenchFile>;
    if (!Array.isArray(parsed.workbenches)) return { version: 1, workbenches: [] };
    return {
      version: 1,
      workbenches: parsed.workbenches
        .filter((entry): entry is WorkbenchSettings => typeof entry?.team_id === 'string' && entry.team_id !== '')
        // Files written before Plane projects could be bound have none.
        .map((entry) => Object.assign(entry, { plane_projects: cleanPlaneProjects(entry.plane_projects) })),
    };
  } catch {
    return { version: 1, workbenches: [] };
  }
}

function writeFile(file: string, data: WorkbenchFile): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

const defaults = (team_id: string): WorkbenchSettings => ({
  team_id,
  aliases: [],
  plane_projects: [],
  requirements_dir: null,
  updated_at: 0,
});

/** Settings for every workbench; a team without saved settings gets the defaults. */
export function createWorkbenchStore(file: string) {
  return {
    list(): WorkbenchSettings[] {
      return readFile(file).workbenches;
    },

    get(team_id: string): WorkbenchSettings {
      return readFile(file).workbenches.find((entry) => entry.team_id === team_id) ?? defaults(team_id);
    },

    /**
     * `name` keeps the workbench's own name out of its aliases. `liveTeams`, when known, are the
     * teams that still exist: a deleted team's settings do not hold on to its Plane projects.
     */
    save(input: WorkbenchSaveParams, name = '', liveTeams?: ReadonlySet<string>): WorkbenchSettings {
      if (!input.team_id) throw new Error('workbench.teamRequired');
      const data = readFile(file);
      const current = data.workbenches.find((entry) => entry.team_id === input.team_id) ?? defaults(input.team_id);
      let requirements = current.requirements_dir;
      if (input.requirements_dir !== undefined) {
        const dir = input.requirements_dir?.trim() || null;
        if (dir && !isAbsolute(dir)) throw new Error('workbench.folderNotAbsolute');
        requirements = dir;
      }
      const planeProjects =
        input.plane_projects !== undefined ? cleanPlaneProjects(input.plane_projects) : current.plane_projects;
      // One Plane project belongs to one workbench, or its todos would show on two.
      const others = data.workbenches.filter(
        (entry) => entry.team_id !== input.team_id && (!liveTeams || liveTeams.has(entry.team_id))
      );
      const taken = others.flatMap((entry) => entry.plane_projects);
      if (planeProjects.some((project) => taken.some((bound) => samePlaneProject(bound, project)))) {
        throw new Error('workbench.planeProjectTaken');
      }
      const next: WorkbenchSettings = {
        team_id: input.team_id,
        aliases: input.aliases !== undefined ? cleanAliases(input.aliases, name) : current.aliases,
        plane_projects: planeProjects,
        requirements_dir: requirements,
        updated_at: Date.now(),
      };
      data.workbenches = [...data.workbenches.filter((entry) => entry.team_id !== input.team_id), next];
      writeFile(file, data);
      return next;
    },

    /**
     * Bound projects of one Plane connection take the name and identifier its last sync listed, so a
     * project renamed in Plane shows its new name. Projects the list lacks keep theirs. Returns
     * whether anything changed; the file is only written then.
     */
    renamePlaneProjects(connection_id: string, projects: readonly PlaneProjectSummary[]): boolean {
      const listed = new Map(projects.map((project) => [project.id, project]));
      const data = readFile(file);
      let changed = false;
      for (const entry of data.workbenches) {
        const renamed = cleanPlaneProjects(
          entry.plane_projects.map((bound) => {
            const current = bound.connection_id === connection_id ? listed.get(bound.project_id) : undefined;
            return current
              ? { connection_id, project_id: bound.project_id, name: current.name, identifier: current.identifier }
              : bound;
          })
        );
        if (renamed.some((project, index) => !sameNames(project, entry.plane_projects[index]))) {
          entry.plane_projects = renamed;
          changed = true;
        }
      }
      if (changed) writeFile(file, data);
      return changed;
    },

    remove(team_id: string): boolean {
      const data = readFile(file);
      const kept = data.workbenches.filter((entry) => entry.team_id !== team_id);
      if (kept.length === data.workbenches.length) return false;
      writeFile(file, { version: 1, workbenches: kept });
      return true;
    },
  };
}

export type WorkbenchStore = ReturnType<typeof createWorkbenchStore>;

const extensionOf = (name: string): string => path.extname(name).slice(1).toLowerCase();

/**
 * The documents in a folder and its subfolders (three levels), newest first. Office lock files
 * (`~$…`), hidden entries and tool folders are left out.
 */
export async function listDocuments(dir: string | null, limit = DOCUMENTS_LIMIT): Promise<WorkbenchDocumentList> {
  if (!dir) return { dir: null, files: [], truncated: false, problem: 'unset' };
  try {
    if (!(await fs.promises.stat(dir)).isDirectory()) return { dir, files: [], truncated: false, problem: 'missing' };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { dir, files: [], truncated: false, problem: code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
  const files: WorkbenchDocument[] = [];
  let truncated = false;
  const walk = async (folder: string, depth: number): Promise<void> => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name.startsWith('~$')) continue;
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (depth < DOCUMENT_DEPTH && !SKIPPED_FOLDERS.has(entry.name.toLowerCase())) await walk(full, depth + 1);
        continue;
      }
      const ext = extensionOf(entry.name);
      if (!entry.isFile() || !DOCUMENT_EXTENSIONS.has(ext)) continue;
      if (files.length >= limit) {
        truncated = true;
        return;
      }
      try {
        const stat = await fs.promises.stat(full);
        files.push({
          name: entry.name,
          path: full,
          relative: path.relative(dir, full).split(path.sep).join('/'),
          ext,
          size: stat.size,
          modified_at: stat.mtimeMs,
        });
      } catch {
        /* removed while listing */
      }
    }
  };
  await walk(dir, 0);
  files.sort((a, b) => b.modified_at - a.modified_at);
  return { dir, files, truncated };
}
