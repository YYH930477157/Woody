import type { CodebaseMemoryModule } from '../codebaseMemory/types';

/** One module expert of a project, saved in `<project>/.woody/experts.json`. */
export type ModuleExpert = {
  /** Lowercase ASCII words joined by `-`; also names the feature card `.woody/features/<id>.md`. */
  id: string;
  /** Name shown in the team, e.g. "Sensor 专家". */
  name: string;
  /** What the module does, so the dispatcher knows which requests belong to it. */
  summary: string;
  /** Project-relative files or folders the expert owns: `dir/` is a folder, `*` matches inside one path segment. */
  paths: string[];
};

export type ModuleExpertsFile = {
  version: 1;
  experts: ModuleExpert[];
  /** Files no expert owns, such as task tables and common headers; the dispatcher names one editor per goal. */
  shared: string[];
};

export type ModuleExpertsState = {
  /** Absolute path of the experts file. */
  file: string;
  /** The saved experts, or null when the project has none yet. */
  saved: ModuleExpertsFile | null;
  /** Feature card ids found in `.woody/features`. */
  cards: string[];
  /** Whether the business overview `.woody/business.md` exists. */
  business: boolean;
  /** Set by repair and reset: where the previous file was saved. */
  backup?: string;
  /** Set by repair: experts that could not be recovered. */
  dropped?: number;
};

export type ExpertIssue = 'id' | 'idTaken' | 'name' | 'nameTaken' | 'summary' | 'paths';

export const MODULE_EXPERTS_FILE = 'experts.json';
/** The business overview the dispatcher (the meter business lead) keeps next to the experts file. */
export const BUSINESS_OVERVIEW_FILE = 'business.md';
export const MODULE_EXPERTS_LIMIT = 12;
/** The PowerShell plain reader on encrypted machines returns at most 64 KiB. */
export const MODULE_EXPERTS_MAX_BYTES = 64 * 1024;
const EXPERT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const EXPERT_NAME_MAX = 40;
export const EXPERT_SUMMARY_MAX = 400;
const PATHS_MAX = 60;

export function isExpertId(value: string): boolean {
  return value.length <= 40 && EXPERT_ID.test(value);
}

/** Forward slashes, no leading `./`; `dir/` keeps its trailing slash because it marks a folder. */
export function normalizeExpertPath(value: string): string {
  return value
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/^(\.\/)+/, '');
}

function isProjectPath(value: string): boolean {
  if (!value || value.startsWith('/') || /^[a-zA-Z]:/.test(value)) return false;
  return !value.split('/').some((segment) => segment === '..');
}

/** Split a typed list (one path per line, or separated by commas) into normalized paths. */
export function parseExpertPaths(text: string): string[] {
  const paths = text
    .split(/[\r\n,]+/)
    .map(normalizeExpertPath)
    .filter(Boolean);
  return [...new Set(paths)];
}

/** The first problem with an expert, checked against the other experts of the same file. */
export function expertIssue(expert: ModuleExpert, others: ModuleExpert[]): ExpertIssue | null {
  if (!isExpertId(expert.id)) return 'id';
  if (others.some((other) => other.id === expert.id)) return 'idTaken';
  const name = expert.name.trim();
  if (!name || name.length > EXPERT_NAME_MAX) return 'name';
  if (others.some((other) => other.name.trim() === name)) return 'nameTaken';
  const summary = expert.summary.trim();
  if (!summary || summary.length > EXPERT_SUMMARY_MAX) return 'summary';
  if (expert.paths.length === 0 || expert.paths.length > PATHS_MAX || !expert.paths.every(isProjectPath)) {
    return 'paths';
  }
  return null;
}

function stringList(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`${field} must be a list of strings`);
  }
  return value.map(normalizeExpertPath).filter(Boolean);
}

/** Check a parsed experts file and return it normalized; throws with the first problem found. */
export function validateExpertsFile(value: unknown): ModuleExpertsFile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The file must hold a JSON object');
  const record = value as Record<string, unknown>;
  if (record.version !== 1) throw new Error('Unsupported version; expected 1');
  if (!Array.isArray(record.experts)) throw new Error('experts must be a list');
  if (record.experts.length > MODULE_EXPERTS_LIMIT) throw new Error(`At most ${MODULE_EXPERTS_LIMIT} experts`);
  const experts: ModuleExpert[] = [];
  for (const [index, item] of record.experts.entries()) {
    if (!item || typeof item !== 'object') throw new Error(`experts[${index}] must be an object`);
    const raw = item as Record<string, unknown>;
    const expert: ModuleExpert = {
      id: typeof raw.id === 'string' ? raw.id.trim() : '',
      name: typeof raw.name === 'string' ? raw.name.trim() : '',
      summary: typeof raw.summary === 'string' ? raw.summary.trim() : '',
      paths: [...new Set(stringList(raw.paths, `experts[${index}].paths`))],
    };
    const issue = expertIssue(expert, experts);
    if (issue) throw new Error(`experts[${index}] (${expert.id || 'no id'}): invalid ${issue}`);
    experts.push(expert);
  }
  const shared = [...new Set(stringList(record.shared, 'shared'))];
  if (shared.length > PATHS_MAX || !shared.every(isProjectPath)) throw new Error('shared holds an invalid path');
  return { version: 1, experts, shared };
}

/** Collect every string leaf from a flat list or a nested object of lists (e.g. grouped shared headers). */
function collectStringLeaves(value: unknown, out: string[], depth = 0): void {
  if (depth > 4 || value === null || value === undefined) return;
  if (typeof value === 'string') {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStringLeaves(item, out, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    for (const entry of Object.values(value as Record<string, unknown>)) {
      collectStringLeaves(entry, out, depth + 1);
    }
  }
}

/** Normalize an expert id candidate into lowercase hyphenated ASCII, or empty string if unusable. */
function sanitizeExpertId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().toLowerCase();
  if (isExpertId(trimmed)) return trimmed;
  return trimmed
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

/**
 * Best-effort repair of a parsed `.woody/experts.json` back into a valid v1 schema.
 * Recovers common manual/agent mistakes (bumped or string `version`, grouped `shared`
 * objects, overlong summaries, duplicate or unsafe paths) while refusing unrecoverable data.
 */
export function repairExpertsFile(value: unknown): ModuleExpertsFile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('The file must hold a JSON object');
  }
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.experts)) {
    throw new Error('experts must be a list');
  }

  const experts: ModuleExpert[] = [];
  const usedIds = new Set<string>();
  const usedNames = new Set<string>();

  for (const item of record.experts) {
    if (experts.length >= MODULE_EXPERTS_LIMIT) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const id = sanitizeExpertId(raw.id);
    if (!id || !isExpertId(id) || usedIds.has(id)) continue;

    const rawPaths: string[] = [];
    collectStringLeaves(raw.paths, rawPaths);
    const paths = [...new Set(rawPaths.map(normalizeExpertPath).filter(isProjectPath))].slice(0, PATHS_MAX);
    if (paths.length === 0) continue;

    const baseName = (typeof raw.name === 'string' ? raw.name.trim() : '') || id;
    let name = baseName.slice(0, EXPERT_NAME_MAX).trim() || id;
    if (usedNames.has(name)) {
      const suffix = ` (${id})`;
      name = `${name.slice(0, Math.max(1, EXPERT_NAME_MAX - suffix.length))}${suffix}`;
    }
    if (usedNames.has(name)) continue;

    const rawSummary = typeof raw.summary === 'string' ? raw.summary.trim() : '';
    const summary = (rawSummary || name).slice(0, EXPERT_SUMMARY_MAX).trim() || name;

    usedIds.add(id);
    usedNames.add(name);
    experts.push({ id, name, summary, paths });
  }

  if (record.experts.length > 0 && experts.length === 0) {
    throw new Error('No valid experts could be recovered from .woody/experts.json');
  }

  const rawShared: string[] = [];
  collectStringLeaves(record.shared, rawShared);
  const shared = [...new Set(rawShared.map(normalizeExpertPath).filter(isProjectPath))].slice(0, PATHS_MAX);

  return validateExpertsFile({ version: 1, experts, shared });
}

/**
 * Values for the draft name and summary of an expert made from detected modules: the id, and
 * the modules, tables and entry functions as text for the `modules.nameDraft` and
 * `modules.summaryDraft` translations. Lists are short so the summary stays within its limit.
 */
export function moduleDraftValues(picked: CodebaseMemoryModule[]): {
  id: string;
  modules: string;
  tables: string;
  functions: string;
} {
  const id = picked
    .map((item) => item.id)
    .join('-')
    .slice(0, 40)
    .replace(/-+$/, '');
  return {
    id,
    modules: picked.map((item) => item.id).join(', '),
    tables: [...new Set(picked.flatMap((item) => item.tables))].slice(0, 6).join(', ') || '—',
    functions:
      picked
        .flatMap((item) => item.functions)
        .slice(0, 6)
        .join(', ') || '—',
  };
}

/** `dir/base_rest.ext` split into its parts, or undefined for a file in another folder or without `base_`. */
function splitParts(file: string, dir: string, base: string): { prefix: string; ext: string } | undefined {
  const folder = dir ? `${dir}/` : '';
  if (!file.startsWith(folder)) return undefined;
  const name = file.slice(folder.length);
  const match = /^([^/_]+)_[^/]*\.([^./]+)$/.exec(name);
  if (!match || match[1].toLowerCase() !== base) return undefined;
  return { prefix: match[1], ext: match[2] };
}

/**
 * Files of the chosen modules, in module order, each once. A module the classifier found to
 * be a split-file family (`split`), such as `display_*.c` after `display.c` was split, is owned
 * as `<dir>/<base>_*.c` (and `.h`), so new split files stay with its expert. The pattern is
 * used only when no other module has a file it would match; otherwise the files are listed.
 */
export function modulePaths(modules: CodebaseMemoryModule[], ids: string[]): string[] {
  const chosenSet = new Set(ids);
  const otherFiles = modules.filter((item) => !chosenSet.has(item.id)).flatMap((item) => item.files);
  const out: string[] = [];
  const add = (entry: string) => {
    if (!out.includes(entry)) out.push(entry);
  };
  for (const item of modules) {
    if (!chosenSet.has(item.id)) continue;
    const split = item.split;
    for (const file of item.files) {
      const parts = split && splitParts(file, split.dir, split.base);
      if (!split || !parts) {
        add(file);
        continue;
      }
      const pattern = `${split.dir ? `${split.dir}/` : ''}${parts.prefix}_*.${parts.ext}`;
      const taken = otherFiles.some((other) => {
        const otherParts = splitParts(other, split.dir, split.base);
        return otherParts?.prefix === parts.prefix && otherParts.ext === parts.ext;
      });
      add(taken ? file : pattern);
    }
  }
  return out;
}
