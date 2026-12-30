/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ManualDetail, ManualDrive, ManualPart, ManualPoint } from '@/common/types/todo/manualRun';

export const point = (id: string, state: ManualPoint['state'] = 'open', line = 7): ManualPoint => ({
  id,
  text: `${id} 问题（表格）\n细节`,
  state,
  answers:
    state === 'open' || state === 'none'
      ? []
      : [{ of: '', text: `${id} 的答案`, places: [{ file: 'src/a.c', line, seen: 'x' }] }],
});

export const part = (id: string, over: Partial<ManualPart> = {}): ManualPart => ({
  id,
  title: `${id.slice(1)} 第${id}章`,
  module: id,
  needs: 'check',
  points: [point('Q1'), point('Q2')],
  blocks: [],
  remarks: [],
  ...over,
});

export const detail = (stamp: string, ...parts: ManualPart[]): ManualDetail => ({
  stamp,
  parts,
  now: parts[0] ? { part: parts[0].id, points: [] } : null,
});

export const drive = (over: Partial<ManualDrive> = {}): ManualDrive => ({
  state: 'running',
  id: 1,
  step: { kind: 'check', title: '7 计量功能', position: 1, total: 2, part: 'C7', points: ['Q1'] },
  conversation_id: 'chat',
  approval: false,
  message: '',
  others: [],
  ...over,
});

export const paragraph = (text: string) => ({ kind: 'para' as const, runs: [{ text }] });
