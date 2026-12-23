/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

type Expert = { id: string; paths: string[] };

const req = createRequire(import.meta.url);
const inspection = req(path.resolve('resources/bundled-mcp/codebase-memory/lib/inspection.cjs')) as {
  buildInspection: (input: Record<string, unknown>) => {
    summary: Record<string, number>;
    files: Array<{
      path: string;
      status: string;
      drift?: string;
      expertIds: string[];
      shared: boolean;
      partialRanges?: Array<{ start: number; end: number }>;
    }>;
    tasks: Array<{ id: string; name: string; boot?: boolean; condition?: string; waits: string[]; tables: string[] }>;
    tables: Array<{
      name: string;
      entries: Array<{ seq: number; fn: string; expertIds: string[]; cond?: string; note?: string }>;
    }>;
    graph: {
      callsError?: string;
      nodes: Array<{ id: string; kind: string; filesCount: number }>;
      edges: Array<{ from: string; to: string; kind: string; count: number; samples: string[] }>;
    };
    unownedDirs: Array<{ path: string; filesCount: number }>;
  };
  ownerIdsForFile: (file: string, experts: Expert[], shared?: string[]) => string[];
  isSharedFile: (file: string, experts: Expert[], shared?: string[]) => boolean;
  sliceSourceSnippet: (
    text: string,
    ranges?: Array<{ start: number; end: number }>,
    centerLine?: number | null,
    maxLines?: number
  ) => { totalLines: number; lines: Array<{ ln: number; text: string; hl?: boolean }> };
};

describe('codebase-memory inspection builder', () => {
  it('gives a file to the expert with the longest entry, as the briefs do', () => {
    const experts = [
      { id: 'platform', paths: ['app/'] },
      { id: 'meter', paths: ['app/meter/', 'app/routine/display_*.c'] },
    ];
    expect(inspection.ownerIdsForFile('app/meter/energy.c', experts)).toEqual(['meter']);
    expect(inspection.ownerIdsForFile('app/routine/display_lcd.c', experts)).toEqual(['meter']);
    expect(inspection.ownerIdsForFile('app/routine/sub/display_lcd.c', experts)).toEqual(['platform']);
    expect(inspection.ownerIdsForFile('drv/nvm.c', experts)).toEqual([]);
  });

  it('counts a file as shared only when the shared entry is the longest', () => {
    const experts = [
      { id: 'platform', paths: ['app/'] },
      { id: 'meter', paths: ['app/common/meter_types.h'] },
    ];
    const shared = ['app/common/'];
    expect(inspection.isSharedFile('app/common/types.h', experts, shared)).toBe(true);
    expect(inspection.ownerIdsForFile('app/common/types.h', experts, shared)).toEqual([]);
    expect(inspection.isSharedFile('app/common/meter_types.h', experts, shared)).toBe(false);
    expect(inspection.ownerIdsForFile('app/common/meter_types.h', experts, shared)).toEqual(['meter']);
  });

  it('builds unified health, task flow, module graph, and unowned dirs from index data', () => {
    const result = inspection.buildInspection({
      repoPath: 'D:/meter',
      indexedAt: 1000,
      functions: [
        ['tProfile_capture', 'app/billing.c', 64, 80],
        ['ALARM_Second', 'app/alarm.c', 45, 60],
        ['NVM_Write', 'drv/nvm.c', 12, 30],
      ],
      sourceFiles: ['app/billing.c', 'app/alarm.c', 'app/obis_table.c', 'drv/nvm.c'],
      coverage: new Map([
        ['app/billing.c', { status: 'partial', freshness: 'metadata_match', ranges: [{ start: 70, end: 74 }] }],
        ['app/alarm.c', { status: 'ok', freshness: 'metadata_changed', ranges: [] }],
        ['app/obis_table.c', { status: 'ok', freshness: 'metadata_match', ranges: [] }],
        ['drv/nvm.c', { status: 'ok', freshness: 'metadata_match', ranges: [] }],
      ]),
      driftMap: new Map([['app/alarm.c', 'M']]),
      skippedFolders: [{ path: 'drv/proto_obj', files: 3 }],
      model: {
        tasks: [
          {
            entry: { key: 'app/mtask.c:10', name: 'vMainTask', file: 'app/mtask.c', start: 10 },
            site: 'app/mtask.c:10',
            condition: ['CFG_RTOS'],
            waits: ['vTaskDelay'],
          },
        ],
        tables: [
          {
            name: 'secondList',
            variants: [
              {
                file: 'app/mtask.c',
                line: 20,
                entries: [
                  {
                    names: ['ALARM_Second'],
                    def: { name: 'ALARM_Second', file: 'app/alarm.c', start: 45 },
                    conditions: [],
                    comment: 'must run  first',
                  },
                  {
                    names: ['tProfile_capture'],
                    def: { name: 'tProfile_capture', file: 'app/billing.c', start: 64 },
                    conditions: ['CFG_LP', '!(CFG_TEST)'],
                    comment: 'load profile',
                  },
                  { names: ['NOT_Indexed'], conditions: [], comment: '' },
                ],
              },
            ],
            dispatchers: [
              {
                def: { key: 'app/mtask.c:10', name: 'vMainTask', file: 'app/mtask.c', start: 10 },
                line: 25,
                paths: [[{ key: 'app/mtask.c:10', name: 'vMainTask', file: 'app/mtask.c', start: 10 }]],
              },
            ],
          },
        ],
        otherTables: [],
      },
      callEdges: [
        ['tProfile_capture', 'app/billing.c', 70, 'NVM_Write', 'drv/nvm.c', 12],
        ['ALARM_Second', 'app/alarm.c', 48, 'NVM_Write', 'drv/nvm.c', 12],
      ],
      experts: [
        { id: 'profile', name: '曲线专家', summary: 'Billing', paths: ['app/billing.c'] },
        { id: 'alarm', name: '告警专家', summary: 'Alarm', paths: ['app/alarm.c'] },
      ],
      shared: ['app/obis_table.c'],
      moduleCardsStatus: {
        experts: {
          profile: {
            state: 'stale',
            digest: { writesExternal: ['g_alarmFlags'] },
            globalWrites: [
              { name: 'g_alarmFlags', file: 'app/alarm.c', by: 'tProfile_capture', site: 'app/billing.c:72' },
            ],
          },
          alarm: { state: 'ready' },
        },
      },
    });

    expect(result.summary).toMatchObject({
      indexedFiles: 4,
      okFiles: 3,
      partialFiles: 1,
      skippedFiles: 3,
      driftCount: 1,
      tasksCount: 1,
      tablesCount: 1,
    });
    expect(result.files.find((f) => f.path === 'app/billing.c')).toMatchObject({
      status: 'partial',
      expertIds: ['profile'],
      partialRanges: [{ start: 70, end: 74 }],
    });
    expect(result.files.find((f) => f.path === 'app/obis_table.c')).toMatchObject({
      shared: true,
      expertIds: [],
    });
    expect(result.tasks[0]).toMatchObject({ name: 'vMainTask', condition: 'CFG_RTOS', tables: ['secondList'] });
    expect(result.tables[0].entries.map(({ fn, cond, note }) => ({ fn, cond, note }))).toEqual([
      { fn: 'ALARM_Second', cond: undefined, note: 'must run first' },
      { fn: 'tProfile_capture', cond: 'CFG_LP && !(CFG_TEST)', note: undefined },
      { fn: 'NOT_Indexed', cond: undefined, note: undefined },
    ]);
    expect(result.unownedDirs).toEqual([{ path: 'drv/', filesCount: 1, sampleFiles: ['drv/nvm.c'] }]);
    expect(result.graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: 'expert:profile', to: 'unowned:drv/', kind: 'call', count: 1 }),
        // The writing function leads the sample: the workbench opens it from there.
        expect.objectContaining({
          from: 'expert:profile',
          to: 'expert:alarm',
          kind: 'global',
          count: 1,
          samples: ['tProfile_capture (app/billing.c:72) → g_alarmFlags (app/alarm.c)'],
        }),
      ])
    );
    expect(result.graph.callsError).toBeUndefined();
  });

  it('marks the start-up path instead of naming it in one language', () => {
    const main = { key: 'app/main.c:5', name: 'main', file: 'app/main.c', start: 5 };
    const result = inspection.buildInspection({
      repoPath: 'D:/meter',
      functions: [['main', 'app/main.c', 5, 9]],
      sourceFiles: ['app/main.c'],
      model: {
        tasks: [],
        tables: [
          {
            name: 'initList',
            variants: [
              { file: 'app/main.c', line: 1, entries: [{ names: ['BSP_Init'], conditions: [], comment: '' }] },
            ],
            dispatchers: [{ def: main, line: 7, paths: [[main]] }],
          },
        ],
        otherTables: [],
      },
    });
    expect(result.tasks).toEqual([expect.objectContaining({ name: 'main', boot: true, waits: [] })]);
  });

  it('says why the call edges are missing', () => {
    const result = inspection.buildInspection({ repoPath: 'D:/meter', callsError: 'query timed out' });
    expect(result.graph).toMatchObject({ edges: [], callsError: 'query timed out' });
  });

  it('centers source snippets around highlighted partial ranges', () => {
    const text = Array.from({ length: 100 }, (_, i) => `line_${i + 1}`).join('\n');
    const sliced = inspection.sliceSourceSnippet(text, [{ start: 50, end: 52 }], null, 10);
    expect(sliced.totalLines).toBe(100);
    expect(sliced.lines).toHaveLength(10);
    expect(sliced.lines.filter((l) => l.hl).map((l) => l.ln)).toEqual([50, 51, 52]);
  });
});
