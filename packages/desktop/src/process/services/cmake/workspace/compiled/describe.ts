/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What the `compile_status` tool answers an agent, as plain text. */

import path from 'node:path';
import type { CompiledCode, FileStatus, MacroStatus } from './index';
import { branchAt, type Branch } from './conditions';
import type { LinkState } from './linked';

export type CompileQuestion = { projectPath: string; file?: string; line?: number; macro?: string; build?: string };

const BRANCHES_SHOWN = 80;
const USES_SHOWN = 20;

const outside = (relative: string): boolean =>
  !relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);

/** An absolute path for a file of the project; anything outside it is refused. */
export function inFolder(folder: string, file: string): string {
  const full = path.resolve(folder, file);
  if (outside(path.relative(path.resolve(folder), full))) throw new Error('compiled.outside');
  return full;
}

const shown = (folder: string, file: string): string => {
  const relative = path.relative(path.resolve(folder), file);
  return (outside(relative) ? file : relative).replace(/\\/g, '/');
};

const span = (branch: Branch): string => `lines ${branch.start}-${branch.end}: #if ${branch.condition || '(empty)'}`;

/** Branches of one state that are not inside another of the same state. */
const outermost = (branches: Branch[], state: Branch['state']): Branch[] =>
  branches
    .filter((branch) => branch.state === state)
    .filter(
      (branch, _, all) => !all.some((other) => other !== branch && other.start < branch.start && other.end > branch.end)
    );

const listed = (branches: Branch[]): string[] => [
  ...branches.slice(0, BRANCHES_SHOWN).map((branch) => `- ${span(branch)}`),
  ...(branches.length > BRANCHES_SHOWN ? [`- … ${branches.length - BRANCHES_SHOWN} more`] : []),
];

function describeFile(folder: string, file: string, line: number | undefined, status: FileStatus): string {
  const name = shown(folder, file);
  if (status.state === 'unused')
    return `${name} is NOT part of this build: it is not compiled and no compiled file includes it.`;
  if (status.state === 'unknown')
    return `Unknown whether ${name} is compiled (${status.reason}). Do not assume either.`;
  const through = status.units.map((unit) => shown(folder, unit)).join(', ');
  if (line !== undefined) {
    const branch = branchAt(status.branches, line);
    if (!branch) return `${name}:${line} is compiled; no #if surrounds it (seen through ${through}).`;
    const verdict = { compiled: 'is compiled', skipped: 'is NOT compiled', unknown: 'cannot be told' }[branch.state];
    return `${name}:${line} ${verdict} (${span(branch)}; seen through ${through}).`;
  }
  const skipped = outermost(status.branches, 'skipped');
  const unknown = outermost(status.branches, 'unknown');
  return [
    `${name} is compiled (seen through ${through}).`,
    ...(skipped.length ? ['NOT compiled:', ...listed(skipped)] : ['No part of it is left out.']),
    ...(unknown.length ? ['Cannot be told (nothing in them leaves a trace):', ...listed(unknown)] : []),
    ...(skipped.length || unknown.length ? ['Every other line is compiled.'] : []),
  ].join('\n');
}

function describeMacro(folder: string, name: string, status: MacroStatus | null): string {
  if (!status) return `${name}: no compiled file could be read, so its value is unknown.`;
  const unit = shown(folder, status.unit);
  if (!status.definition && status.isOpen)
    return `${name}: whether it is defined, or as what, cannot be told: a header is not on this computer, or only the compiler knows. Do not assume a value.`;
  if (!status.definition && !status.complete)
    return `${name} was not found in the compiled files looked at so far; its value is unknown. Ask again, or give file_path.`;
  if (!status.definition) return `${name} is not defined in this build (last looked at ${unit}).`;
  const where = (file: string | null, line: number) =>
    file ? `${shown(folder, file)}:${line}` : 'compiler or command line';
  return [
    `${name} = ${status.definition.value || '(defined, empty)'} (${where(status.definition.file, status.definition.line)}; seen in ${unit}).`,
    ...status.uses
      .slice(0, USES_SHOWN)
      .map(
        (used) => `- ${used.name} = ${used.definition.value} (${where(used.definition.file, used.definition.line)})`
      ),
  ].join('\n');
}

const LINK_TEXT: Record<LinkState, (name: string) => string> = {
  linked: (name) => `${name} is in the program that was built.`,
  left_out: (name) =>
    `But ${name} is NOT in the program that was built: nothing that is in it uses ${name}, so the linker left it out.`,
  unknown: () => '',
};

/** Answers for a file, one of its lines, a macro, or a macro as one file sees it. */
export async function compileStatus(compiled: CompiledCode, question: CompileQuestion): Promise<{ text: string }> {
  const { projectPath, line, macro } = question;
  const file = question.file ? inFolder(projectPath, question.file) : undefined;
  if (!file && !macro) throw new Error('compiled.question');
  const parts = [`Configured build: ${compiled.label || 'default'}.`];
  if (macro) parts.push(describeMacro(projectPath, macro, await compiled.macro(macro, file)));
  else if (file) {
    const status = await compiled.file(file);
    parts.push(describeFile(projectPath, file, line, status));
    if (line !== undefined && status.state === 'compiled' && branchAt(status.branches, line)?.state !== 'skipped') {
      const { state, name = '' } = await compiled.linked(file, line);
      parts.push(...[LINK_TEXT[state](name)].filter(Boolean));
    }
  }
  return { text: parts.join('\n') };
}
