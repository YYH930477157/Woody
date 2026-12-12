/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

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
    tasks: Array<{ id: string; name: string; tables: string[] }>;
    tables: Array<{ name: string; entries: Array<{ seq: number; fn: string; expertIds: string[] }> }>;
    graph: {
      nodes: Array<{ id: string; kind: string; filesCount: number }>;
      edges: Array<{ from: string; to: string; kind: string; count: number; samples: string[] }>;
    };
    unownedDirs: Array<{ path: string; filesCount: number }>;
  };
  matchPattern: (file: string, pattern: string) => boolean;
  sliceSourceSnippet: (
    text: string,
    ranges?: Array<{ start: number; end: number }>,
    centerLine?: number | null,
    maxLines?: number
  ) => { totalLines: number; lines: Array<{ ln: number; text: string; hl?: boolean }> };
};

describe('codebase-memory inspection builder', () => {
  it('matches exact files, folder prefixes, and single-segment wildcards', () => {
    expect(inspection.matchPattern('app/billing.c', 'app/billing.c')).toBe(true);
    expect(inspection.matchPattern('app/dlms/ic01.c', 'app/dlms/')).toBe(true);
    expect(inspection.matchPattern('app/routine/display_lcd.c', 'app/routine/display_*.c')).toBe(true);
    expect(inspection.matchPattern('app/routine/sub/display_lcd.c', 'app/routine/display_*.c')).toBe(false);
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
                  { name: 'ALARM_Second', def: { file: 'app/alarm.c', start: 45 }, orderNote: 'run first' },
                  { name: 'tProfile_capture', def: { file: 'app/billing.c', start: 64 }, condition: '#ifdef CFG_LP' },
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
          profile: { state: 'stale', digest: { writesExternal: ['alarm:g_alarmFlags'] } },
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
    expect(result.tasks[0]).toMatchObject({ name: 'vMainTask', tables: ['secondList'] });
    expect(result.tables[0].entries.map((e) => e.fn)).toEqual(['ALARM_Second', 'tProfile_capture']);
    expect(result.unownedDirs).toEqual([{ path: 'drv/', filesCount: 1, sampleFiles: ['drv/nvm.c'] }]);
    expect(result.graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: 'expert:profile', to: 'unowned:drv/', kind: 'call', count: 1 }),
        expect.objectContaining({ from: 'expert:profile', to: 'expert:alarm', kind: 'global', count: 1 }),
      ])
    );
  });

  it('centers source snippets around highlighted partial ranges', () => {
    const text = Array.from({ length: 100 }, (_, i) => `line_${i + 1}`).join('\n');
    const sliced = inspection.sliceSourceSnippet(text, [{ start: 50, end: 52 }], null, 10);
    expect(sliced.totalLines).toBe(100);
    expect(sliced.lines).toHaveLength(10);
    expect(sliced.lines.filter((l) => l.hl).map((l) => l.ln)).toEqual([50, 51, 52]);
  });
});
