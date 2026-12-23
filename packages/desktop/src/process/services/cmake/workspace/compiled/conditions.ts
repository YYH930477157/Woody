/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The `#if` branches of a C source file, and which of them a compilation kept. Nothing is
 * evaluated here: a branch is compiled when the preprocessor's output holds text from its lines.
 */

export type BranchState = 'compiled' | 'skipped' | 'unknown';

export type Branch = {
  /** Lines of the directives that open and close the branch. */
  start: number;
  end: number;
  /** The condition as written; `!(…)` for an `#else`. */
  condition: string;
  state: BranchState;
};

type Node = {
  start: number;
  end: number;
  condition: string;
  /** Lines in the branch that hold a statement or a directive, outside nested branches. */
  code: number[];
  children: Node[][];
};

export const DIRECTIVE = /^\s*#\s*([a-z_]+)\b(.*)$/;

const COMMENT_OR_STRING =
  /\/\*[\s\S]*?(?:\*\/|$)|\/\/(?:[^\\\n]|\\[\s\S])*|"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'/g;
/** Whether the line before `offset` is a directive, continued lines included. */
function inDirective(source: string, offset: number): boolean {
  let start = source.lastIndexOf('\n', offset - 1) + 1;
  while (start > 0) {
    const before = source.lastIndexOf('\n', start - 2) + 1;
    if (!/\\\s*$/.test(source.slice(before, start - 1))) break;
    start = before;
  }
  return /^\s*#/.test(source.slice(start, offset));
}

/** Spaces for a comment. One over several lines does not end a directive: what follows it still belongs there. */
function blank(comment: string, source: string, offset: number): string {
  const spaces = comment.replace(/[^\n]/g, ' ');
  return spaces.includes('\n') && inDirective(source, offset) ? spaces.replace(/\n/g, '\\\n') : spaces;
}

/** The source with comments blanked; every other character stays in its place. */
export const stripComments = (source: string): string =>
  source.replace(COMMENT_OR_STRING, (found, offset: number) =>
    found.startsWith('/') ? blank(found, source, offset) : found
  );

/** The source with comments and string contents blanked, line breaks kept. */
export const blankComments = (source: string): string =>
  source.replace(COMMENT_OR_STRING, (found, offset: number) =>
    found.startsWith('/') ? blank(found, source, offset) : `"${found.slice(1, -1).replace(/[^\n]/g, '_')}"`
  );

/** Each logical line (continuations joined) with the numbers of its first and last lines. */
export function logicalLines(text: string): { n: number; last: number; text: string }[] {
  const lines = text.split(/\r?\n/);
  const out: { n: number; last: number; text: string }[] = [];
  for (let index = 0; index < lines.length; index++) {
    const n = index + 1;
    let joined = lines[index];
    while (/\\\s*$/.test(joined) && index + 1 < lines.length)
      joined = `${joined.replace(/\\\s*$/, ' ')}${lines[++index]}`;
    out.push({ n, last: index + 1, text: joined });
  }
  return out;
}

function parse(source: string): { groups: Node[][]; lines: number } {
  const root: Node = { start: 0, end: 0, condition: '', code: [], children: [] };
  const open: { group: Node[]; branch: Node; first: string }[] = [];
  const logical = logicalLines(blankComments(source));
  const current = () => open.at(-1)?.branch ?? root;
  const branch = (start: number, condition: string): Node => ({ start, end: start, condition, code: [], children: [] });
  for (const { n, text } of logical) {
    const [, word, rest = ''] = DIRECTIVE.exec(text) ?? [];
    const condition = rest.replace(/\s+/g, ' ').trim();
    if (word === 'if' || word === 'ifdef' || word === 'ifndef') {
      const shown = word === 'if' ? condition : word === 'ifdef' ? `defined(${condition})` : `!defined(${condition})`;
      const opened = branch(n, shown);
      const group = [opened];
      current().children.push(group);
      open.push({ group, branch: opened, first: shown });
    } else if ((word === 'elif' || word === 'else') && open.length) {
      const top = open.at(-1)!;
      top.branch.end = n;
      top.branch = branch(
        n,
        word === 'elif' ? condition : `!(${top.group.map((entry) => entry.condition).join(' || ')})`
      );
      top.group.push(top.branch);
    } else if (word === 'endif' && open.length) {
      open.pop()!.branch.end = n;
    } else if (text.trim()) {
      current().code.push(n);
    }
  }
  const total = logical.at(-1)?.last ?? 0;
  for (const { branch: unclosed } of open) unclosed.end = total;
  return { groups: root.children, lines: total };
}

/** Whether a line must leave something in the output: a call of a macro that expands to nothing may not. */
const leavesOutput = (line: string): boolean => /[;{}=]|,\s*$|^\s*#\s*(?:define|undef|include)\b/.test(line);

/**
 * The branches of `source` in line order, with their state: `kept` holds the line numbers that
 * left something in the preprocessor's output, over every compilation looked at, or the line that
 * begins a branch known to be compiled.
 */
export function branchStates(source: string, kept: ReadonlySet<number>): Branch[] {
  const lines = blankComments(source).split(/\r?\n/);
  const out: Branch[] = [];
  const isKept = (node: Node): boolean =>
    kept.has(node.start) || node.code.some((n) => kept.has(n)) || node.children.some((group) => group.some(isKept));
  const holdsCode = (node: Node): boolean =>
    node.code.some((n) => leavesOutput(lines[n - 1] ?? '')) || node.children.some((group) => group.some(holdsCode));
  const visit = (groups: Node[][], parent: BranchState) => {
    for (const group of groups) {
      const chosen = group.find(isKept);
      for (const node of group) {
        const state: BranchState =
          parent === 'skipped'
            ? 'skipped'
            : node === chosen || isKept(node)
              ? 'compiled'
              : chosen || (holdsCode(node) && parent === 'compiled')
                ? 'skipped'
                : 'unknown';
        out.push({ start: node.start, end: node.end, condition: node.condition, state });
        visit(node.children, state);
      }
    }
  };
  visit(parse(source).groups, 'compiled');
  return out.toSorted((a, b) => a.start - b.start || b.end - a.end);
}

/** The innermost branch around a line; the directives themselves belong to what is outside. */
export const branchAt = (branches: readonly Branch[], line: number): Branch | undefined =>
  branches.findLast((branch) => line > branch.start && line < branch.end);
