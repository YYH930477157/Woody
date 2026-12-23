/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Keil (`.uvprojx`, `.uvproj`) and IAR (`.ewp`) projects: their targets, and for each target the
 * files it compiles with their defines and include folders, in the form of compile commands.
 */

import type { Dirent } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { splitCommandLine, type CompileUnit } from './preprocess';

export type EmbeddedTarget = {
  /** Shown to the user and the agent, and how a build is asked for. */
  label: string;
  kind: 'keil' | 'iar';
  file: string;
  name: string;
};
export type TargetSettings = {
  units: CompileUnit[];
  /** Where the linked program is written: a file, or a folder to look in. */
  output: string | null;
};

const PROJECT = /\.(?:uvprojx|uvproj|ewp)$/i;
const IGNORED = /^(?:\.|node_modules$|build$|out$|dist$|objects$|listings$|debug$|release$|settings$)/i;
const MAX_DEPTH = 6;
const MAX_FOLDERS = 5000;
const MAX_BYTES = 32 * 1024 * 1024;

const elements = (node: Element | null | undefined, name: string): Element[] =>
  node ? Array.from(node.childNodes).filter((child): child is Element => (child as Element).tagName === name) : [];
/** The element at the end of a chain of names, each the first of its kind. */
const at = (node: Element | null | undefined, ...names: string[]): Element | undefined =>
  names.reduce<Element | undefined>((found, name) => elements(found, name)[0], node ?? undefined);
const text = (node: Element | null | undefined, ...names: string[]): string =>
  at(node, ...names)?.textContent?.trim() ?? '';

async function readProject(file: string): Promise<Element> {
  const stat = await fs.stat(file).catch((): null => null);
  if (!stat?.isFile() || stat.size > MAX_BYTES) throw new Error('compiled.projectUnreadable');
  const source = await fs.readFile(file, 'utf8');
  const quiet = (): undefined => undefined;
  const doc = new DOMParser({ errorHandler: quiet }).parseFromString(source.replace(/^\uFEFF/, ''), 'text/xml');
  if (!doc.documentElement) throw new Error('compiled.projectUnreadable');
  return doc.documentElement as unknown as Element;
}

/** Project files write paths the Windows way. */
const nativePath = (value: string): string => value.trim().replace(/[\\/]+/g, path.sep);

/** Separated by commas or blanks; a quoted value stays whole. */
const definesIn = (value: string): string[] =>
  (value.match(/(?:[^\s,"]|"(?:[^"\\]|\\.)*")+/g) ?? []).map((entry) => entry.replace(/\\"/g, '"')).filter(Boolean);

/** `macros`: `-D` and `-U` in their order, as a later one wins; `-?NAME` may be defined or not. */
type Options = { macros: string[]; includes: string[]; first: string[]; flags: string[] };
const none: Options = { macros: [], includes: [], first: [], flags: [] };
const joined = (parts: Options[]): Options => ({
  macros: parts.flatMap((part) => part.macros),
  includes: parts.flatMap((part) => part.includes),
  first: parts.flatMap((part) => part.first),
  flags: [...new Set(parts.flatMap((part) => part.flags))],
});
const argumentsOf = ({ macros, includes, first, flags }: Options): string[] => [
  ...macros,
  ...includes.map((entry) => `-I${entry}`),
  ...first.flatMap((entry) => ['-include', entry]),
  ...flags,
];
const macroIn = (argument: string): string => /^-[DU?](\w+)/.exec(argument)?.[1] ?? '';

/** What matters to the preprocessor in options written as on a command line. */
function optionsIn(command: string): Options {
  const found: Options = { macros: [], includes: [], first: [], flags: [] };
  const args = splitCommandLine(command);
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--gnu') found.flags.push('--gnu');
    const [, option, value] = /^(-[DUI]|--preinclude=?|-include)(.*)$/.exec(args[index]) ?? [];
    if (!option) continue;
    const given = value || (args[++index] ?? '');
    if (option === '-D' || option === '-U') found.macros.push(`${option}${given}`);
    else if (option === '-I') found.includes.push(nativePath(given));
    else found.first.push(nativePath(given));
  }
  return found;
}

// --- Keil -----------------------------------------------------------------------------------------

/** The C settings of a target, group or file; C51 and C251 projects name them after the tool. */
function keilOptions(owner: Element | undefined): Options {
  const controls =
    at(owner, 'TargetArmAds', 'Cads', 'VariousControls') ??
    at(owner, 'GroupArmAds', 'Cads', 'VariousControls') ??
    at(owner, 'FileArmAds', 'Cads', 'VariousControls') ??
    ['51', '251']
      .flatMap((tool) => ['Target', 'Group', 'File'].map((level) => [`${level}${tool}`, `C${tool}`]))
      .map((names) => at(owner, ...names, 'VariousControls'))
      .find(Boolean);
  if (!controls) return none;
  return joined([
    {
      macros: [
        ...definesIn(text(controls, 'Define')).map((entry) => `-D${entry}`),
        ...definesIn(text(controls, 'Undefine')).map((entry) => `-U${entry}`),
      ],
      includes: text(controls, 'IncludePath').split(';').map(nativePath).filter(Boolean),
      first: [],
      flags: text(controls.parentNode as Element | null, 'uGnu') === '1' ? ['--gnu'] : [],
    },
    optionsIn(text(controls, 'MiscControls')),
  ]);
}

/**
 * What uVision passed at the last build, which holds what its device packs add: per source file, the
 * defines and folders in the `.dep` file beside the objects.
 */
async function lastBuild(
  folder: string,
  target: string,
  from: string
): Promise<{ time: number; options: Map<string, Options> }> {
  const found = new Map<string, Options>();
  let time = 0;
  const names = await fs.readdir(folder).catch((): string[] => []);
  for (const name of names.filter((entry) => /\.dep$/i.test(entry))) {
    // oxlint-disable-next-line no-await-in-loop -- one or two files
    const source = await fs.readFile(path.join(folder, name), 'latin1').catch((): string => '');
    if (!source.slice(0, 1000).includes(`Target '${target}'`)) continue;
    // oxlint-disable-next-line no-await-in-loop -- as above
    time = Math.max(time, (await fs.stat(path.join(folder, name))).mtimeMs);
    for (const [, file, options] of source.matchAll(/^F \((.+?)\)\(0x[\da-f]+\)\(([\s\S]*?)\)\r?$/gim)) {
      found.set(path.resolve(from, nativePath(file)).toLowerCase(), optionsIn(options.replace(/\s+/g, ' ')));
    }
  }
  return { time, options: found };
}

async function keilTarget(file: string, root: Element, name: string): Promise<TargetSettings> {
  const from = path.dirname(file);
  const target = elements(at(root, 'Targets'), 'Target').find((entry) => text(entry, 'TargetName') === name);
  if (!target) throw new Error('compiled.targetMissing');
  const option = at(target, 'TargetOption');
  const common = at(option, 'TargetCommonOption');
  const tool = text(target, 'ToolsetName');
  const compiler = /251/.test(tool)
    ? 'keil-c251'
    : /51/.test(tool)
      ? 'keil-c51'
      : text(target, 'uAC6') === '1'
        ? 'keil-armclang'
        : 'keil-armcc';
  const objects = path.resolve(from, nativePath(text(common, 'OutputDirectory') || '.'));
  const [before, { mtimeMs: saved }] = await Promise.all([lastBuild(objects, name, from), fs.stat(file)]);
  const device = text(common, 'Device').toLowerCase();
  /** The last build names what the device pack adds, but also what was taken out of the project since. */
  const addedBefore = (source: string, current: Options): Options => {
    const { macros, includes, first, flags } = before.options.get(source.toLowerCase()) ?? none;
    const known = new Set(current.macros.map(macroIn));
    const isFromPack = (macro: string) =>
      macro.startsWith('_') || (macro.length >= 6 && device.startsWith(macro.slice(0, 6).toLowerCase()));
    return {
      macros: macros
        .filter((entry) => !known.has(macroIn(entry)))
        .map((entry) => (before.time < saved && !isFromPack(macroIn(entry)) ? `-?${macroIn(entry)}` : entry)),
      includes: includes.filter((entry) => !current.includes.includes(entry)),
      first: first.filter((entry) => !current.first.includes(entry)),
      flags,
    };
  };
  // Such as `5060750::V5.06 update 6 (build 750)::ARMCC`: which compiler the project was made with.
  const version = compiler.startsWith('keil-arm') ? /^(\d{7})::/.exec(text(target, 'pCCUsed'))?.[1] : undefined;
  // Projects made with device packs keep the chosen parts and their settings here.
  const parts = path.join(from, 'RTE', `_${name.replace(/\W/g, '_')}`);
  const hasParts = await fs.access(path.join(parts, 'RTE_Components.h')).then(
    () => true,
    () => false
  );
  const general = joined([
    keilOptions(option),
    hasParts ? { ...none, macros: ['-D_RTE_'], includes: [parts] } : none,
    { ...none, macros: ['-D__UVISION_VERSION=538', ...(version ? [`-D__ARMCC_VERSION=${version}`] : [])] },
  ]);
  const excluded = (owner: Element | undefined): boolean => text(owner, 'CommonProperty', 'IncludeInBuild') === '0';
  const units = elements(at(target, 'Groups'), 'Group').flatMap((group) => {
    const groupOption = at(group, 'GroupOption');
    if (excluded(groupOption)) return [];
    return elements(at(group, 'Files'), 'File').flatMap((entry): CompileUnit[] => {
      const own = at(entry, 'FileOption');
      // 1 is C, 8 is C++; the rest is assembler, libraries and texts.
      if (!['1', '8'].includes(text(entry, 'FileType')) || excluded(own)) return [];
      const source = path.resolve(from, nativePath(text(entry, 'FilePath')));
      const current = joined([general, keilOptions(groupOption), keilOptions(own)]);
      const options = joined([current, addedBefore(source, current)]);
      return [{ file: source, directory: from, compiler, args: argumentsOf(options) }];
    });
  });
  const output = text(common, 'OutputName');
  return { units, output: output ? path.join(objects, `${output}.axf`) : null };
}

// --- IAR ------------------------------------------------------------------------------------------

/** Values of an option in a block of settings, by the option's name. */
const statesOf = (settings: Element | undefined, ...names: string[]): string[] =>
  elements(at(settings, 'data'), 'option')
    .filter((option) => names.includes(text(option, 'name')))
    .flatMap((option) => elements(option, 'state').map((state) => state.textContent?.trim() ?? ''))
    .filter(Boolean);

function iarTarget(file: string, root: Element, name: string): TargetSettings {
  const from = path.dirname(file);
  const native = (value: string): string =>
    path.resolve(from, nativePath(value.replace(/\$(?:PROJ|CUR)_DIR\$/g, () => from)));
  const settingsOf = (owner: Element | undefined): Element | undefined =>
    elements(owner, 'settings').find((entry) => text(entry, 'name').startsWith('ICC'));
  const configurationOf = (owner: Element): Element | undefined =>
    elements(owner, 'configuration').find((entry) => text(entry, 'name') === name);
  const configuration = configurationOf(root);
  if (!configuration) throw new Error('compiled.targetMissing');
  const excluded = (owner: Element): boolean =>
    elements(at(owner, 'excluded'), 'configuration').some((entry) => entry.textContent?.trim() === name);
  const unitsIn = (owner: Element, above: Element | undefined): CompileUnit[] => {
    if (excluded(owner)) return [];
    // A group or file that has settings of its own holds all of them, not only what differs.
    const settings = (owner === root ? undefined : settingsOf(configurationOf(owner))) ?? above;
    return [
      ...elements(owner, 'file').flatMap((entry): CompileUnit[] => {
        const source = native(text(entry, 'name'));
        if (excluded(entry) || !/\.(?:c|cc|cpp|cxx)$/i.test(source)) return [];
        const own = settingsOf(configurationOf(entry)) ?? settings;
        const options: Options = {
          macros: statesOf(own, 'CCDefines').map((value) => `-D${value.replace(/\\"/g, '"')}`),
          includes: statesOf(own, 'CCIncludePath2', 'newCCIncludePaths').map(native),
          first: statesOf(own, 'PreInclude', 'CCPreInclude').map(native),
          flags: [],
        };
        return [{ file: source, directory: from, compiler: text(own, 'name'), args: argumentsOf(options) }];
      }),
      ...elements(owner, 'group').flatMap((group) => unitsIn(group, settings)),
    ];
  };
  const general = elements(configuration, 'settings').find((entry) => text(entry, 'name') === 'General');
  const [folder] = statesOf(general, 'ExePath');
  return {
    units: unitsIn(root, settingsOf(configuration)),
    output: folder ? native(folder) : path.join(from, name, 'Exe'),
  };
}

// --------------------------------------------------------------------------------------------------

/** The targets of the Keil and IAR projects in a folder. */
export async function embeddedTargets(folder: string): Promise<EmbeddedTarget[]> {
  const files: string[] = [];
  let level = [folder];
  let seen = 0;
  for (let depth = 0; depth <= MAX_DEPTH && level.length > 0 && seen < MAX_FOLDERS; depth++) {
    seen += level.length;
    // oxlint-disable-next-line no-await-in-loop -- one level of folders after another
    const listings = await Promise.all(
      level.map((entry) => fs.readdir(entry, { withFileTypes: true }).catch((): Dirent[] => []))
    );
    const next: string[] = [];
    listings.forEach((entries, index) => {
      for (const entry of entries) {
        if (entry.isFile() && PROJECT.test(entry.name)) files.push(path.join(level[index], entry.name));
        else if (entry.isDirectory() && !IGNORED.test(entry.name)) next.push(path.join(level[index], entry.name));
      }
    });
    level = next;
  }
  const targets = await Promise.all(
    files.toSorted().map(async (file): Promise<EmbeddedTarget[]> => {
      const root = await readProject(file).catch((): null => null);
      if (!root) return [];
      const kind = /\.ewp$/i.test(file) ? 'iar' : 'keil';
      const names =
        kind === 'iar'
          ? elements(root, 'configuration').map((entry) => text(entry, 'name'))
          : elements(at(root, 'Targets'), 'Target').map((entry) => text(entry, 'TargetName'));
      const shown = path.relative(folder, file).replace(/\\/g, '/');
      return names.filter(Boolean).map((name) => ({
        label: `${kind === 'iar' ? 'IAR' : 'Keil'} ${shown}: ${name}`,
        kind,
        file,
        name,
      }));
    })
  );
  return targets.flat();
}

export async function readTarget({ file, kind, name }: EmbeddedTarget): Promise<TargetSettings> {
  const root = await readProject(file);
  return kind === 'iar' ? iarTarget(file, root, name) : keilTarget(file, root, name);
}
