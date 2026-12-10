/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Night duty records in night-duty.json beside todo.json: the running night of each team and the
 * finished ones, newest first, for the morning report. Only the main process writes the file.
 */

import fs from 'fs';
import path from 'path';
import type { NightDutyRecord } from '@/common/types/todo/nightDuty';

type NightDutyFile = { version: 1; records: NightDutyRecord[] };

/** Finished nights kept per team. */
const KEPT_PER_TEAM = 5;

function readFile(file: string): NightDutyFile {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<NightDutyFile>;
    const records = Array.isArray(parsed.records)
      ? parsed.records.filter(
          (record): record is NightDutyRecord =>
            Boolean(record) && typeof record.id === 'string' && typeof record.team_id === 'string'
        )
      : [];
    return { version: 1, records };
  } catch {
    return { version: 1, records: [] };
  }
}

function writeFile(file: string, data: NightDutyFile): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(temp, file);
}

export function createNightDutyStore(file: string) {
  return {
    /** The team's running night, if any. */
    running(team_id: string): NightDutyRecord | null {
      return readFile(file).records.find((r) => r.team_id === team_id && r.status === 'running') ?? null;
    },

    /** Every running night, of all teams. */
    allRunning(): NightDutyRecord[] {
      return readFile(file).records.filter((r) => r.status === 'running');
    },

    /** The team's last finished night. */
    last(team_id: string): NightDutyRecord | null {
      return (
        readFile(file)
          .records.filter((r) => r.team_id === team_id && r.status === 'ended')
          .toSorted((a, b) => (b.ended_at ?? b.started_at) - (a.ended_at ?? a.started_at))[0] ?? null
      );
    },

    /** Saves a record, replacing the one with its id; keeps the newest finished nights per team. */
    save(record: NightDutyRecord): NightDutyRecord {
      const data = readFile(file);
      const others = data.records.filter((r) => r.id !== record.id);
      const ended = others
        .filter((r) => r.team_id === record.team_id && r.status === 'ended')
        .toSorted((a, b) => (b.ended_at ?? b.started_at) - (a.ended_at ?? a.started_at));
      const dropped = new Set(
        ended.slice(record.status === 'ended' ? KEPT_PER_TEAM - 1 : KEPT_PER_TEAM).map((r) => r.id)
      );
      writeFile(file, { version: 1, records: [record, ...others.filter((r) => !dropped.has(r.id))] });
      return record;
    },

    get(id: string): NightDutyRecord | null {
      return readFile(file).records.find((r) => r.id === id) ?? null;
    },
  };
}

export type NightDutyStore = ReturnType<typeof createNightDutyStore>;
