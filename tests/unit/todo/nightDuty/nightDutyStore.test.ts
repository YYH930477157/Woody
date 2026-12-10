/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NightDutyRecord } from '@/common/types/todo/nightDuty';
import { createNightDutyStore } from '@process/services/todo/nightDuty/nightDutyStore';

let dir: string;
let file: string;

const record = (id: string, patch: Partial<NightDutyRecord> = {}): NightDutyRecord => ({
  id,
  team_id: 't1',
  team_name: 'T',
  started_at: 1,
  until: 2,
  until_label: '07:30',
  status: 'ended',
  ended_at: 2,
  workspace: '/w',
  worktree: '/w',
  branch: 'team/t',
  base: 'main',
  keys: [],
  requirements: [],
  blockers: [],
  uncommitted: [],
  problems: [],
  ...patch,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'woody-night-store-'));
  file = path.join(dir, 'todo', 'night-duty.json');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('night duty store', () => {
  it('keeps the five newest finished nights of a team and its running night', () => {
    const store = createNightDutyStore(file);
    store.save(record('running', { status: 'running', ended_at: undefined }));
    for (let n = 1; n <= 7; n++) store.save(record(`n${n}`, { ended_at: n * 10 }));
    const kept = JSON.parse(fs.readFileSync(file, 'utf8')).records.map((r: NightDutyRecord) => r.id);
    expect(kept.toSorted()).toEqual(['n3', 'n4', 'n5', 'n6', 'n7', 'running']);
    expect(store.last('t1')?.id).toBe('n7');
    expect(store.running('t1')?.id).toBe('running');
  });

  it('does not let one team crowd out another', () => {
    const store = createNightDutyStore(file);
    store.save(record('other', { team_id: 't2' }));
    for (let n = 1; n <= 6; n++) store.save(record(`n${n}`, { ended_at: n * 10 }));
    expect(store.last('t2')?.id).toBe('other');
  });

  it('replaces a record saved again under its id', () => {
    const store = createNightDutyStore(file);
    store.save(record('a', { status: 'running' }));
    store.save(record('a', { status: 'ended', ended_by: 'user' }));
    expect(store.allRunning()).toEqual([]);
    expect(store.get('a')?.ended_by).toBe('user');
  });

  it('reads a damaged or missing file as empty', () => {
    const store = createNightDutyStore(file);
    expect(store.allRunning()).toEqual([]);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{not json');
    expect(store.last('t1')).toBeNull();
    fs.writeFileSync(file, JSON.stringify({ records: [{ id: 1 }, null, record('ok')] }));
    expect(store.last('t1')?.id).toBe('ok');
  });
});
