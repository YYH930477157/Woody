/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What a chat is doing at the moment, told from its last messages. */

import type { ManualLane } from '@/common/types/todo/manualRun';
import type { CodeView, Doing } from '../../shared/types';
import { chapterName } from '../../shared/words';
import { nameInside, readLines } from '../projects/scan';

export type ChatMessage = { id: string; type: string; position?: string; content: unknown };
type ToolCall = {
  name: string;
  args: Record<string, unknown>;
  status?: 'running' | 'completed' | 'error';
  output?: string;
};

/** Lines of code or of search results that fit on the screen. */
const VIEW_LINES = 40;
const TEXT_MAX = 80;

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const parsed = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'string') return record(value);
  try {
    return record(JSON.parse(value));
  } catch {
    return {};
  }
};
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const short = (value: string): string => (value.length > TEXT_MAX ? `${value.slice(0, TEXT_MAX)}…` : value);

/** The tool call of a message; null for anything else. */
export function toolCallOf({ type, content }: ChatMessage): ToolCall | null {
  if (type !== 'tool_call') return null;
  const { name, args, input, status, output } = parsed(content);
  const given = parsed(args);
  return {
    name: text(name),
    args: Object.keys(given).length > 0 ? given : parsed(input),
    status: status as ToolCall['status'],
    output: text(output),
  };
}

const MATCH_LINE = /^(.+?):(\d+)[:-]/;
/** What a search found, with the names of the files as the project has them. */
function foundView(code: string, title: string, output: string): CodeView | null {
  const lines = output
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .slice(0, VIEW_LINES)
    .map((line) => {
      const file = MATCH_LINE.exec(line)?.[1] ?? line.trim();
      return /^[a-z]:[\\/]|^\//i.test(file) ? line.replace(file, nameInside(code, file)) : line;
    })
    .map((line) => line.slice(0, 240));
  return lines.length > 0 ? { title, first: null, lines, hit: null } : null;
}

const IDLE: Partial<Record<NonNullable<ManualLane['step']>['kind'], Doing['kind']>> = {
  plan: 'plan',
  place: 'plan',
  write: 'write',
  review: 'review',
  build: 'build',
};

/** Tells what goes on from the piece in work and the newest messages of its chat, oldest first. */
export async function doingOf(
  code: string,
  { step, message }: Pick<ManualLane, 'step' | 'message'>,
  messages: readonly ChatMessage[]
): Promise<Doing> {
  const values = { title: chapterName(step?.title ?? '') };
  if (message) return { kind: 'retry', values: { ...values, message: short(message) }, code: null };
  const kind =
    step?.kind === 'read'
      ? step.points.length > 0
        ? 'purpose'
        : 'sum'
      : ((step ? IDLE[step.kind] : undefined) ?? 'think');
  const calls = messages.map(toolCallOf);
  const at = calls.findLastIndex(Boolean);
  const call = calls[at];
  // Words after the last call: it thinks, or writes what it is about to hand in.
  if (!call) return { kind, values, code: null };
  const { name, args, output = '' } = call;
  const tool = name.toLowerCase();
  if (tool.includes('manual_run')) {
    const op = text(args.op);
    // Only a chapter has questions and answers; the plan has neither.
    if (call.status !== 'running' || step?.kind !== 'check') return { kind, values, code: null };
    return { kind: op === 'submit' ? 'hand' : 'take', values, code: null };
  }
  if (tool.includes('doc_standard')) return { kind: 'standard', values, code: null };
  if (tool === 'read') {
    const path = text(args.file_path) || text(args.path);
    const from = Math.max(1, Number(args.offset) || 1);
    const view = await readLines(code, path, from, Math.min(VIEW_LINES, Number(args.limit) || VIEW_LINES));
    const last = Number(args.limit) > 0 ? from + Number(args.limit) - 1 : 0;
    return { kind: 'read', values: { ...values, file: nameInside(code, path), from, to: last }, code: view };
  }
  if (tool === 'grep') {
    const pattern = short(text(args.pattern));
    return { kind: 'search', values: { ...values, text: pattern }, code: foundView(code, pattern, output) };
  }
  if (tool === 'glob') {
    const pattern = short(text(args.pattern));
    return { kind: 'files', values: { ...values, text: pattern }, code: foundView(code, pattern, output) };
  }
  return { kind, values, code: null };
}
