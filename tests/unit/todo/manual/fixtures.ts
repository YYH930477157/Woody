/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** A made-up product for the manual tests: company template, requirement list, code and build. */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  Document,
  Footer,
  Header,
  HeadingLevel,
  ImageRun,
  Packer,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  SimpleField,
  Table,
  TableCell,
  TableOfContents,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { ChapterLabel } from '@/common/types/todo/docStandards';
import type { LineStatus } from '@process/services/cmake/workspace/compiled';
import { readSheets } from '@process/services/memory/docLibrary/excel';
import { createManualService } from '@process/services/memory/manual';
import { createCodeOverview } from '@process/services/memory/manual/checks/overview';
import { writeConfirmation } from '@process/services/memory/manual/confirmation';
import { openWord } from '@process/services/memory/manual/office/template';
import type { ManualRun } from '@process/services/memory/manual/types';
import { workbookEntries } from '@process/services/memory/manual/office/workbook';
import { writeZip } from '@process/services/memory/manual/office/zip';
import zhTeam from '@renderer/services/i18n/locales/zh-CN/team.json';
import { makeXlsx } from '../docLibrary/fixtures';

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

const text = (value: string) => new Paragraph({ children: [new TextRun({ text: value, font: 'Arial', size: 21 })] });
const cell = (value: string, header: boolean) =>
  new TableCell({
    width: { size: 3000, type: WidthType.DXA },
    ...(header ? { shading: { type: ShadingType.CLEAR, fill: 'D9D9D9' } } : {}),
    children: [new Paragraph({ children: [new TextRun({ text: value, bold: header, font: 'Arial', size: 18 })] })],
  });
const table = (rows: string[][]) =>
  new Table({
    columnWidths: rows[0].map(() => 3000),
    rows: rows.map(
      (row, index) =>
        new TableRow({
          ...(index === 0 ? { tableHeader: true } : {}),
          children: row.map((value) => cell(value, index === 0)),
        })
    ),
  });
const caption = (kind: string, value: string) =>
  new Paragraph({
    alignment: 'center',
    children: [new TextRun(`${kind} `), new SimpleField(`SEQ ${kind}`, '1'), new TextRun(` - ${value}`)],
  });
const picture = () =>
  new Paragraph({
    children: [new ImageRun({ type: 'png', data: PIXEL, transformation: { width: 120, height: 60 } })],
  });
const heading = (value: string, level: 1 | 2) =>
  new Paragraph({ text: value, heading: level === 1 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2 });

const LONG = 'The old product shows its values one after another on the display, as described here.';

/** Cover, contents, five chapters; the events chapter has a landscape page for its wide table. */
export async function writeTemplate(file: string): Promise<void> {
  const edge = {
    headers: { default: new Header({ children: [new Paragraph('Old Product User Manual')] }) },
    footers: {
      default: new Footer({
        children: [new Paragraph({ children: [new TextRun({ children: [PageNumber.CURRENT] })] })],
      }),
    },
  };
  const landscape = { page: { size: { orientation: PageOrientation.LANDSCAPE } } };
  const doc = new Document({
    features: { updateFields: false },
    sections: [
      {
        ...edge,
        children: [
          new Paragraph({ children: [new TextRun('Old '), new TextRun({ text: 'Product', bold: true })] }),
          new Paragraph('Version 0.9'),
          new TableOfContents('Contents', { headingStyleRange: '1-3' }),
          heading('Safety', 1),
          text('Only trained staff may open the housing of this device at any time.'),
          table([
            ['Sign', 'Meaning'],
            ['!', 'Danger'],
          ]),
          heading('Display', 1),
          text(LONG),
          picture(),
          caption('Figure', 'Old layout'),
          heading('Old mode', 2),
          text(LONG),
          caption('Table', 'Old display list'),
          table([
            ['Code', 'Format', 'Description'],
            ['01', 'YY-MM-DD', 'Old date'],
            ['02', 'HH:MM', 'Old time'],
          ]),
          caption('Table', 'Icons'),
          new Table({
            columnWidths: [3000, 3000],
            rows: [
              new TableRow({ children: [cell('Icon', true), cell('Meaning', true)] }),
              new TableRow({ children: [new TableCell({ children: [picture()] }), cell('Battery low', false)] }),
            ],
          }),
          heading('Relay', 1),
          text('The old product switches the load with a relay, described in this chapter.'),
          heading('Events', 1),
          text(LONG),
        ],
      },
      {
        ...edge,
        properties: landscape,
        children: [
          table([
            ['Log', 'Code', 'Name'],
            ['Standard', '1', 'Old event'],
          ]),
        ],
      },
      {
        ...edge,
        children: [
          heading('Service', 1),
          text('Send the XM-1 back to the maker when the XM-1 is broken.'),
          text('Spare parts are listed in Table 3, the icons in Table 2.'),
          new Paragraph({ children: [new TextRun({ text: 'Editors: check the parts.', highlight: 'yellow' })] }),
          caption('Table', 'Spare parts'),
          table([
            ['Part', 'Number'],
            ['Cover', '7'],
          ]),
        ],
      },
    ],
  });
  await fs.writeFile(file, await Packer.toBuffer(doc));
}

/** Main sheet with merged modules and a struck row, a display list per type, and an event list. */
type Cells = (string | number | null | { text: string; style: 'struck' })[];
export const listFile = (
  main: Cells[],
  display: Cells[],
  events: Cells[],
  more: { name: string; rows: Cells[] }[] = []
) =>
  makeXlsx([
    {
      name: '需求',
      rows: [['标题', '需求编号', '是否支持', '需求功能模块', '描述', '需求模版', '需求', '说明'], ...main],
    },
    { name: '显示列表', rows: [['代码', '格式', 'Description', '单相', '三相'], ...display] },
    { name: '事件列表', rows: [['日志', '事件代码', 'Name'], ...events] },
    ...more,
  ]);
export const LIST_ROWS: Parameters<typeof makeXlsx>[0] = [
  {
    name: '需求',
    rows: [
      ['标题', '需求编号', '是否支持', '需求功能模块', '描述', '需求模版', '需求', '说明'],
      ['轮显', 'D-1', '是', '显示', '自动轮流显示', '旧文字', '自动轮显，每屏 5 秒', ''],
      [null, 'D-1', '是', '显示', '', '旧文字', '按键后背光点亮 10 秒', ''],
      ['背光颜色', 'D-2', '否', '显示', '', '', '背光可以改颜色', ''],
      ['低电压', 'E-1', '是', '事件', '', '', '电压低于 180 V 时记录事件', ''],
      ['磁场', 'E-2', '是', '事件', '', '', '检测到磁场时记录事件', ''],
      [{ text: '旧事件', style: 'struck' }, 'E-3', '是', '事件', '', '', { text: '记录旧事件', style: 'struck' }, ''],
    ],
    merges: ['A2:A3'],
  },
  {
    name: '显示列表',
    rows: [
      ['代码', '格式', 'Description', '单相', '三相'],
      ['01', 'YY-MM-DD', 'Date', '√', '√'],
      ['02', 'XXXXXX.XX', 'Total energy', '√', '√'],
      ['31', 'XXX.X', 'Voltage L2', '×', '√'],
    ],
  },
  {
    name: '事件列表',
    rows: [
      ['日志', '事件代码', 'Name'],
      ['Standard', 1, 'Power down'],
      ['Standard', 2, 'Power up'],
      ['Fraud', 40, 'Cover opened'],
    ],
  },
];
export const LIST = makeXlsx(LIST_ROWS);

export const SOURCES: Record<string, string> = {
  'src/display.c': [
    '#define SCROLL_SECONDS 8',
    '#define BACKLIGHT_SECONDS 10',
    'const item_t lcd_items[] = {',
    '  { 0x01, FMT_DATE },',
    '  { 0x02, FMT_ENERGY },',
    '  { 0x31, FMT_VOLTAGE },',
    '};',
  ].join('\n'),
  'src/events.c': [
    'const event_t event_list[] = {',
    '  { LOG_STANDARD, 1 }, { LOG_STANDARD, 2 },',
    '  { LOG_FRAUD, 41 },',
    '};',
    '#ifdef MAGNET_SENSOR',
    'void magnet_event(void) { record_event(50); }',
    '#endif',
    'if (voltage_now < 1800) { record_event(60); }',
  ].join('\n'),
};
/** The build leaves the magnet sensor out. */
const status = ({ file, line }: { file: string; line: number }): LineStatus =>
  file === 'src/events.c' && line === 6
    ? { state: 'skipped', condition: 'defined(MAGNET_SENSOR)' }
    : { state: 'compiled' };

export const translate = (key: string, values: Record<string, string | number> = {}): string => {
  const found = key
    .split('.')
    .slice(1)
    .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], zhTeam);
  if (typeof found !== 'string') throw new Error(`no text for ${key}`);
  return found.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]));
};

export async function makeProject(
  root: string,
  chapters: ChapterLabel[] = [],
  deps: Partial<Parameters<typeof createManualService>[0]> = {}
) {
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  const template = path.join(root, 'template.docx');
  await Promise.all([
    writeTemplate(template),
    fs.writeFile(path.join(root, 'list.xlsx'), LIST),
    ...Object.entries(SOURCES).map(([name, source]) => fs.writeFile(path.join(root, name), source)),
  ]);
  const service = createManualService({
    template: () => template,
    chapters: () => chapters,
    build: async () => 'product=a1',
    compiled: () => async (places) => places.map(status),
    t: translate,
    ...deps,
  });
  return {
    template,
    service,
    call: (request: Parameters<typeof service.answer>[1]) => service.answer(root, request),
  };
}

const OVERVIEW_WORDS = { title: '软件架构', origin: '自动写的', folder: (n: number) => `（${n}）`, separator: '、' };
/** Leaves the code read through, as an earlier manual would; what a manual does first is then its plan. */
export async function describeCode(root: string): Promise<void> {
  const overview = createCodeOverview({ language: () => 'zh', words: () => OVERVIEW_WORDS, chats: () => 1 });
  await overview.begin(root, { label: null, inputs: null });
  for (;;) {
    const step = overview.step(root, { taken: [], unit: null, group: null });
    if (!step || step === 'wait') return;
    const files = step.points.map((file) => ({ path: file, text: `负责 ${file} 的事` }));
    // oxlint-disable-next-line no-await-in-loop -- one piece after another
    const problems = await overview.submit(root, step.unit, { files, about: '电能表的软件', folders: [] });
    if (problems.length > 0) throw new Error(problems.join('\n'));
  }
}

export const planFor = (root: string) => ({
  output: path.join(root, 'out', 'Demo.docx'),
  modules: [
    { name: 'Display', from: ['显示'], tables: ['T1'], chapter: 'C2' },
    { name: 'Events', from: ['事件'], tables: ['T2'], chapter: 'C5' },
  ],
  cover: [
    { from: 'Old Product', to: 'New Product' },
    { from: 'Version 0.9', to: 'Version 1.0' },
  ],
});

/** Answers for each check unit of {@link planFor}. */
export const ANSWERS: Record<string, unknown> = {
  'check-1-1': {
    results: [
      {
        refs: ['R2'],
        verdict: 'differs',
        value: 'Each screen shows for 8 seconds',
        details: { purpose: 'Shows the values without a key press' },
        evidence: [{ file: 'src/display.c', line: 1, seen: 'SCROLL_SECONDS 8' }],
      },
      {
        refs: ['R3'],
        verdict: 'match',
        details: { default: '10 s', operation: 'Press any key', guess: 'unknown names are dropped' },
        evidence: [{ file: 'src/display.c', line: 2, seen: 'BACKLIGHT_SECONDS 10' }],
      },
    ],
    extra: [
      {
        title: 'Voltage of L2',
        text: 'Shows the voltage of phase 2',
        evidence: [{ file: 'src/display.c', line: 6, seen: '0x31' }],
      },
    ],
  },
  'check-1-2': {
    results: [{ refs: 'T1:2-4', verdict: 'match', evidence: [{ file: 'src/display.c', line: 3, seen: 'lcd_items' }] }],
  },
  'check-1-3': { extra: [] },
  'check-2-1': {
    results: [
      {
        refs: ['R5'],
        verdict: 'match',
        details: {},
        evidence: [{ file: 'src/events.c', line: 8, seen: 'voltage_now < 1800' }],
      },
      { refs: ['R6'], verdict: 'not_built', evidence: [{ file: 'src/events.c', line: 6, seen: 'magnet_event' }] },
    ],
  },
  'check-2-2': {
    results: [
      { refs: ['T2:2-3'], verdict: 'match', evidence: [{ file: 'src/events.c', line: 2, seen: 'LOG_STANDARD, 1' }] },
      {
        refs: ['T2:4'],
        verdict: 'differs',
        cells: { 事件代码: '41' },
        evidence: [{ file: 'src/events.c', line: 3, seen: 'LOG_FRAUD, 41' }],
      },
    ],
  },
};

export const DISPLAY_CHAPTER = {
  markdown: [
    'The display shows one value after another, **8 seconds** each. After a key press the light stays on for 10 seconds.',
    '',
    '{{figure:1}}',
    'Figure: Display layout',
    '',
    '## Display list',
    '- Values appear in this order.',
    '',
    'Table: Display list',
    '{{table:list}}',
  ].join('\n'),
  tables: {
    list: {
      from: 'T1',
      columns: [
        { title: 'Code', from: '代码' },
        { title: 'Format', from: '格式' },
        { title: 'Description', from: 'Description' },
        { title: 'Model', types: true },
      ],
      like: 1,
    },
  },
  covers: ['R2', 'R3'],
  type_names: { 三相: 'Three-phase' },
};

/** The same with what the code has beyond the list, as it is written when the user wants nothing otherwise. */
export const FULL_DISPLAY_CHAPTER = {
  ...DISPLAY_CHAPTER,
  markdown: `${DISPLAY_CHAPTER.markdown}\n\nThe meter also shows the voltage of phase 2.`,
  covers: [...DISPLAY_CHAPTER.covers, 'E1'],
};

export const EVENTS_CHAPTER = {
  markdown: 'The device records an event when the voltage is below 180 V.\n\n{{table:events}}',
  tables: {
    events: {
      from: 'T2',
      columns: [
        { title: 'Log', from: '日志' },
        { title: 'Code', from: '事件代码' },
        { title: 'Name', from: 'Name' },
      ],
    },
  },
  covers: ['R5'],
};

/** Hands in all answers, or those given instead. */
export async function submitAll(project: Awaited<ReturnType<typeof makeProject>>, answers = ANSWERS): Promise<void> {
  for (const [unit, data] of Object.entries(answers)) {
    // oxlint-disable-next-line no-await-in-loop -- in the order an agent works
    const { text } = await project.call({ op: 'submit', unit, data });
    if (!text.includes('is done')) throw new Error(text);
  }
}

/** The workbook of the differences as it is written beside a finished manual. */
export async function makeWorkbook(root: string): Promise<string> {
  const run = JSON.parse(await fs.readFile(path.join(root, '.woody', 'manual', 'run.json'), 'utf8')) as ManualRun;
  const file = path.join(root, 'out', 'differences.xlsx');
  await fs.mkdir(path.dirname(file), { recursive: true });
  const { chapters } = await openWord(path.join(root, 'template.docx'));
  const rows = chapters.map(({ id, title }) => ({ id, label: title, module: null, byHand: false }));
  await writeConfirmation(run, file, rows, translate);
  return file;
}

/** Fills the decision column the way a person does in Excel. */
export async function decideInWorkbook(
  file: string,
  choices: Record<string, [string, string?]>,
  chapters: Record<string, string> = {}
) {
  const sheets = await readSheets(file);
  const filled = path.join(path.dirname(file), 'filled.xlsx');
  await writeZip(
    filled,
    workbookEntries(
      sheets.map(({ name, rows }) => ({
        name,
        columns: rows[0].cells.map((title) => ({ title, width: 10 })),
        rows: rows.slice(1).map(({ cells }) => {
          const next = [...cells, ...Array<string>(9).fill('')].slice(0, rows[0].cells.length);
          if (choices[cells[0]]) [next[7], next[8] = ''] = choices[cells[0]];
          if (chapters[cells[0]]) next[3] = chapters[cells[0]];
          return next;
        }),
      }))
    )
  );
  return filled;
}
