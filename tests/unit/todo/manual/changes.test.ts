/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BuildInputs } from '@process/services/cmake/workspace/compiled';
import { compactRefs, expandRefs } from '@process/services/memory/manual/list';
import type { DetailTable, RequirementItem, RequirementList } from '@process/services/memory/manual/types';
import { compareCode, takeSnapshot, type IsOff } from '@process/services/memory/manual/update/codeChanges';
import { tickColumns } from '@process/services/memory/manual/list';
import { compareLists } from '@process/services/memory/manual/update/listChanges';

describe('what changed in the code', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'code-changes-'));
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });
  const write = (files: Record<string, string>) =>
    Promise.all(Object.entries(files).map(([name, text]) => fs.writeFile(path.join(root, name), text)));
  const build = (inputs: Partial<BuildInputs> = {}) => ({
    label: 'a',
    inputs: { defines: {}, sources: [], includes: [], ...inputs },
  });
  const at = (...files: string[]) => files.map((file) => path.join(root, file));

  /** Where evidence is after a change; the text of its line is what was quoted. */
  const after = async (
    before: Record<string, string>,
    change: Record<string, string>,
    places: string[],
    { shared = false, defines = [{}, {}] as Record<string, string>[], isOff = undefined as IsOff | undefined } = {}
  ) => {
    await write(before);
    const snapshot = await takeSnapshot(root, build({ defines: defines[0] }));
    await write(change);
    const { changes } = await compareCode(root, snapshot, build({ defines: defines[1] }), isOff);
    return Promise.all(
      places.map((place) => {
        const [file, line] = place.split(':');
        const seen = before[file].split('\n')[Number(line) - 1].replace(/\s+/g, ' ').trim();
        return changes.locate({ file, line: Number(line), seen }, shared);
      })
    );
  };

  it('does not mind layout, comments elsewhere and moved functions', async () => {
    const before = { 'a.c': 'int one(void)\n{\n  return 1;\n}\nint two(void)\n{\n  return 2;\n}\n' };
    const moved = {
      'a.c': '/* two first */\nint two(void) {\n  return 2;\n}\n\nint one(void)\n{\n  return 1; // same\n}\n',
    };
    expect(await after(before, moved, ['a.c:3', 'a.c:7'])).toEqual([8, 3]);
  });

  it('follows a value through macros, constants and conditions, however far away', async () => {
    const before = {
      'base.h': '#define BASE 5\n#define FAST 1\n',
      'config.h':
        '#define LIMIT (BASE * 2)\n#if FAST\n#define RATE 10\n#else\n#define RATE 20\n#endif\n#define OTHER 7\n',
      'a.c': 'int limit(void) { return LIMIT; }\nint rate(void) { return RATE; }\nint other(void) { return OTHER; }\n',
    };
    const places = ['a.c:1', 'a.c:2', 'a.c:3'];
    expect(await after(before, { 'base.h': '#define BASE 6\n#define FAST 1\n' }, places)).toEqual([null, 2, 3]);
    expect(await after(before, { 'base.h': '#define BASE 5\n#define FAST 0\n' }, places)).toEqual([1, null, 3]);
  });

  it('hears of what the command line defines', async () => {
    const before = { 'a.c': 'int a(void) { return DEPTH; }\nint b(void) { return 1; }\n' };
    const defines = [{ DEPTH: '1' }, { DEPTH: '2' }];
    expect(await after(before, {}, ['a.c:1', 'a.c:2'], { defines })).toEqual([null, 2]);
  });

  it('counts on in an enum when an entry comes in between', async () => {
    const before = { 'a.h': 'enum { LOG_A, LOG_B, LOG_C };\n', 'a.c': 'int a = LOG_A;\nint c = LOG_C;\n' };
    const change = { 'a.h': 'enum { LOG_A, LOG_NEW, LOG_B, LOG_C };\n' };
    expect(await after(before, change, ['a.c:1', 'a.c:2'])).toEqual([1, null]);
  });

  it('looks at the callers of a changed function, but not at theirs', async () => {
    const before = {
      'a.c':
        'void store(int x) { save(x); }\n#define STORE(x) store(x)\nvoid log_it(void) { store(1); }\nvoid also(void) { STORE(2); }\nvoid far(void) { log_it(); }\n',
    };
    const change = { 'a.c': before['a.c'].replace('save(x)', 'save(x + 1)') };
    expect(await after(before, change, ['a.c:3', 'a.c:4', 'a.c:5'])).toEqual([null, null, 5]);
  });

  it('passes over a definition that this build does not see', async () => {
    const before = {
      'port_a.h': '#define YIELD() isb()\n',
      'port_b.h': '#define YIELD() trap(1)\n',
      'a.c': 'void run(void) { YIELD(); }\n',
    };
    const isOff: IsOff = async (places) => places.map(({ file }) => (file === 'port_b.h' ? 'file' : false));
    const other = { 'port_b.h': '#define YIELD() trap(2)\n' };
    expect(await after(before, other, ['a.c:1'], { isOff })).toEqual([1]);
    expect(await after(before, { 'port_a.h': '#define YIELD() dsb()\n' }, ['a.c:1'], { isOff })).toEqual([null]);
  });

  it('looks at a table entry by entry, unless the evidence stands for all of it', async () => {
    const table = (...rows: string[]) => ({ 'a.c': `const item_t items[] = {\n${rows.join('\n')}\n};\n` });
    const before = table('  { 1, A },', '  { 2, B },', '  { 3, C },');
    const added = table('  { 1, A },', '  { 9, X },', '  { 2, B },', '  { 3, C },');
    expect(await after(before, added, ['a.c:2', 'a.c:3'])).toEqual([2, 4]);
    expect(await after(before, added, ['a.c:3'], { shared: true })).toEqual([null]);
    // The order is what a display list says too.
    const turned = table('  { 2, B },', '  { 1, A },', '  { 3, C },');
    expect(await after(before, turned, ['a.c:2', 'a.c:4'])).toEqual([null, null]);
  });

  it('doubts who uses a table when an entry changed or went, not when one was added', async () => {
    const files = (...rows: string[]) => ({
      'a.c': `const item_t items[] = {\n${rows.join('\n')}\n};\n`,
      'b.c': 'void show(void) { draw(items); }\n',
    });
    const before = files('  { 1, A },', '  { 2, B },');
    expect(await after(before, files('  { 1, A },', '  { 9, X },', '  { 2, B },'), ['b.c:1'])).toEqual([1]);
    expect(await after(before, files('  { 1, A },', '  { 2, C },'), ['b.c:1'])).toEqual([null]);
    expect(await after(before, files('  { 1, A },'), ['b.c:1'])).toEqual([null]);
  });

  it('doubts who uses a struct or a list of limits when any part of it changed', async () => {
    const files = (timeout: number, limits: string) => ({
      'a.c': `const cfg_t cfg = {\n  .timeout = ${timeout},\n  .depth = 3\n};\nconst int limits[] = {\n${limits}\n};\n`,
      'b.c':
        'int wait(void) { return cfg.timeout; }\nint low(void) { return limits[1]; }\nint free(void) { return 1; }\n',
    });
    const before = files(5, '  1800,\n  2600');
    const places = ['a.c:3', 'b.c:1', 'b.c:2', 'b.c:3'];
    expect(await after(before, files(6, '  1800,\n  2600'), places)).toEqual([3, null, 2, 3]);
    expect(await after(before, files(5, '  1700,\n  1800,\n  2600'), places)).toEqual([3, 1, null, 3]);
  });

  it('doubts who uses what stood in a file that is gone', async () => {
    const before = { 'gone.h': '#define LIMIT 5\n', 'b.h': '#ifndef LIMIT\n#define LIMIT 9\n#endif\n' };
    await write({ ...before, 'a.c': 'int a(void) { return LIMIT; }\n' });
    const unknown = { label: null, inputs: null };
    const snapshot = await takeSnapshot(root, unknown);
    await fs.rm(path.join(root, 'gone.h'));
    const isOff: IsOff = async (places) => places.map(({ file }) => (file === 'gone.h' ? 'file' : false));
    const { changes } = await compareCode(root, snapshot, unknown, isOff);
    expect(await changes.locate({ file: 'a.c', line: 1, seen: 'return LIMIT;' }, false)).toBeNull();
  });

  it.each([
    ['a header that the build took in', '#include "port.h"\n', null],
    ['a header of another processor', '#include "own.h"\n', 2],
    ['a header that only a macro may have named', '#include PORT_HEADER\n', null],
  ])('and for %s', async (_, include, expected) => {
    await fs.mkdir(path.join(root, 'port'));
    await write({
      'a.c': `${include}int a(void) { return LIMIT; }\n`,
      'own.h': '#define LIMIT 9\n',
      'port/port.h': '#define LIMIT 5\n',
    });
    const inputs = { sources: at('a.c'), includes: at('port') };
    const snapshot = await takeSnapshot(root, build(inputs));
    await fs.rm(path.join(root, 'port', 'port.h'));
    const isOff: IsOff = async (places) => places.map(({ file }) => (file === 'port/port.h' ? 'file' : false));
    const { changes } = await compareCode(root, snapshot, build(inputs), isOff);
    expect(await changes.locate({ file: 'a.c', line: 2, seen: 'return LIMIT;' }, false)).toBe(expected);
  });

  it('keeps a condition that is quoted as long as it says the same', async () => {
    const before = { 'a.h': '#define ON 1\n', 'a.c': '#if ON\nint a;\n#endif\n#if OFF\nint b;\n#endif\n' };
    const change = { 'a.h': '#define ON 0\n', 'a.c': `int first;\n${before['a.c']}` };
    expect(await after(before, change, ['a.c:1', 'a.c:4'])).toEqual([null, 5]);
  });

  it('finds quotes over several lines, and none in a file that is gone', async () => {
    const before = { 'a.c': 'int a(void)\n{\n  call(1,\n       2);\n  return 0;\n}\n' };
    await write({ ...before, 'b.c': 'int b;\n' });
    const snapshot = await takeSnapshot(root, build());
    await write({ 'a.c': `\n\n${before['a.c']}` });
    await fs.rm(path.join(root, 'b.c'));
    const { changes } = await compareCode(root, snapshot, build());
    expect(await changes.locate({ file: 'a.c', line: 3, seen: 'call(1, 2);' }, false)).toBe(5);
    expect(await changes.locate({ file: 'b.c', line: 1, seen: 'int b' }, false)).toBeNull();
    expect(changes.files).toEqual(['a.c', 'b.c']);
    expect(changes.places).toEqual([]);
  });

  it('shows all of a file that the build takes in, and doubts who calls what is in it', async () => {
    const files = {
      'a.c': 'void run(void) { store(1); }\nvoid idle(void) { wait(); }\n',
      'flash.c': 'void store(int x) { flash(x); }\n',
      'eeprom.c': 'void store(int x) { eeprom(x); }\nvoid erase_all(void) { eeprom(0); }\n',
    };
    await write(files);
    const snapshot = await takeSnapshot(root, build({ sources: at('a.c', 'flash.c') }));
    const { changes } = await compareCode(root, snapshot, build({ sources: at('a.c', 'eeprom.c') }));
    expect(changes.files).toEqual(['eeprom.c', 'flash.c']);
    expect(changes.places.map(({ file, name, isNew }) => [file, name, isNew])).toEqual([
      ['eeprom.c', 'store', true],
      ['eeprom.c', 'erase_all', true],
    ]);
    expect(changes.mentions('erase')).toBe(true);
    const lines = [1, 2].map((line) =>
      changes.locate({ file: 'a.c', line, seen: files['a.c'].split('\n')[line - 1] }, false)
    );
    expect(await Promise.all(lines)).toEqual([null, 2]);
  });

  it('doubts what a header says when another folder may give another one of that name', async () => {
    await fs.mkdir(path.join(root, 'x'));
    await fs.mkdir(path.join(root, 'y'));
    const text = 'int a(void) { return LIMIT; }\nint b(void) { return OTHER; }\n';
    await write({ 'x/port.h': '#define LIMIT 1\n', 'y/port.h': '#define LIMIT 2\n' });
    await write({ 'x/only.h': '#define OTHER 1\n', 'a.c': text });
    const snapshot = await takeSnapshot(root, build({ includes: at('x', 'y') }));
    const now = async (includes: string[]) => {
      const { changes } = await compareCode(root, snapshot, build({ includes }));
      const [a, b] = text.split('\n');
      const lines = [changes.locate({ file: 'a.c', line: 1, seen: a }, false)];
      return Promise.all([...lines, changes.locate({ file: 'a.c', line: 2, seen: b }, false)]);
    };
    expect(await now(at('x', 'y'))).toEqual([1, 2]);
    expect(await now(at('y', 'x'))).toEqual([null, 2]);
    expect(await now(at('y'))).toEqual([null, 2]);
  });

  describe('when another header is in use', () => {
    const config =
      '#ifndef CONFIG_H\n#define CONFIG_H\n#define PRODUCT 1\n#if PRODUCT == 2\n#include "p2.h"\n#else\n#include "p1.h"\n#endif\n#endif\n';
    const before = {
      'config.h': config,
      'p1.h': '#include "limits.h"\n#define PHASES 1\n#define COMMON 7\n',
      'p2.h': '#define PHASES 3\n#define LIMIT 9\n#define EXTRA 1\n#define COMMON 7\n',
      'limits.h': '#define LIMIT 5\n',
      'a.c': [
        'int phases(void) { return PHASES; }',
        'int limit(void) { return LIMIT; }',
        'int common(void) { return COMMON; }',
        'void run(void) {',
        '#ifdef EXTRA',
        '  extra();',
        '#endif',
        '}',
        'int one(void) { return 1; }',
        '',
      ].join('\n'),
    };
    const places = ['a.c:1', 'a.c:2', 'a.c:3', 'a.c:6', 'a.c:9'];

    it('doubts what it defines otherwise, when a switch in the code chooses it', async () => {
      const change = { 'config.h': config.replace('PRODUCT 1', 'PRODUCT 2') };
      expect(await after(before, change, places)).toEqual([null, null, 3, null, 9]);
    });

    it('also when the command line chooses it', async () => {
      const files = { ...before, 'config.h': config.replace('#define PRODUCT 1\n', '') };
      const defines = [{ PRODUCT: '1' }, { PRODUCT: '2' }];
      expect(await after(files, {}, places, { defines })).toEqual([null, null, 3, null, 9]);
    });

    it('and when the line itself was changed', async () => {
      const files = { ...before, 'config.h': '#include "p1.h"\n' };
      expect(await after(files, { 'config.h': '#include "p2.h"\n' }, places)).toEqual([null, null, 3, null, 9]);
      expect(await after(files, { 'config.h': '/* same */\n#include "p1.h"\n' }, places)).toEqual([1, 2, 3, 6, 9]);
    });

    it('or a macro names the file', async () => {
      const files = { ...before, 'config.h': '#include CONFIG_FILE\n' };
      const defines = [{ CONFIG_FILE: '"p1.h"' }, { CONFIG_FILE: '"p2.h"' }];
      expect(await after(files, {}, ['a.c:1', 'a.c:9'], { defines })).toEqual([null, 9]);
    });
  });

  it('looks into a file whose text is part of a table', async () => {
    const before = {
      'a.c': 'const item_t items[] = {\n#include "items.def"\n};\nint count(void) { return SIZE(items); }\nint b;\n',
      'items.def': '{ 1, A },\n{ 2, B },\n',
    };
    const change = { 'items.def': '{ 1, A },\n{ 3, B },\n' };
    expect(await after(before, change, ['a.c:1', 'a.c:4', 'a.c:5'])).toEqual([null, null, 5]);
  });

  it('does not take code that is not compiled for the one that was removed', async () => {
    const before = { 'a.h': '#define LIMIT 5\n', 'b.h': '#ifndef LIMIT\n#define LIMIT 9\n#endif\n' };
    const files = { ...before, 'a.c': 'int a(void) { return LIMIT; }\n' };
    const isOff: IsOff = async (places) =>
      places.map(({ file, line }) => (file === 'a.h' && line === 2 ? 'line' : false));
    expect(await after(files, { 'a.h': '#if OLD\n#define LIMIT 6\n#endif\n' }, ['a.c:1'], { isOff })).toEqual([null]);
  });

  it('shows the code that a macro of the command line switches', async () => {
    await write({ 'a.c': '#if IR_PORT\nvoid ir_open(void) { on(); }\n#endif\nvoid other(void) { on(); }\n' });
    const snapshot = await takeSnapshot(root, build({ defines: { IR_PORT: '0' } }));
    const { changes } = await compareCode(root, snapshot, build({ defines: { IR_PORT: '1' } }));
    expect(changes.files).toEqual([]);
    expect(changes.isDifferent).toBe(true);
    expect(changes.places.map(({ name }) => name)).toEqual(['ir_open']);
    expect(changes.mentions('ir_open')).toBe(true);
  });

  it('tells which new code has a word', async () => {
    await write({ 'a.c': 'int a;\n' });
    const snapshot = await takeSnapshot(root, build());
    await write({ 'a.c': 'int a;\nvoid infrared_open(void) { show("Port open"); }\n' });
    const { changes } = await compareCode(root, snapshot, build());
    expect(['Infrared', 'port OPEN', 'optical', 'a'].map(changes.mentions)).toEqual([true, true, false, false]);
    expect(changes.places).toMatchObject([{ name: 'infrared_open', start: 2, isNew: true }]);
  });
});

describe('what changed in the list', () => {
  const item = (n: number, over: Partial<RequirementItem> = {}): RequirementItem => ({
    ref: `R${n}`,
    id: '',
    title: '',
    module: 'M',
    supported: true,
    requirement: '',
    notes: '',
    struck: false,
    ...over,
  });
  const table = (id: string, rows: string[][], over: Partial<DetailTable> = {}): DetailTable => ({
    id,
    sheet: 'List',
    title: 'List',
    columns: ['Code', 'Name', '1P', 'Owner'],
    marks: ['1P'],
    rows: rows.map((cells, index) => ({ ref: `${id}:${index + 2}`, cells, struck: false })),
    ...over,
  });
  const list = (items: RequirementItem[], tables: DetailTable[] = []): RequirementList => ({
    sheet: 'S',
    items,
    tables,
  });
  const shown = ({ refs, changed, added, removed }: ReturnType<typeof compareLists>) => ({
    refs: Object.fromEntries(refs),
    changed: [...changed],
    added,
    removed,
  });

  it('pairs entries by what they say, also when number and title are the same for several', () => {
    const [a, b, c] = ['Shows the date for 5 seconds', 'Turns the light on for 10 seconds', 'Keeps 100 events'];
    const same = { id: 'D-1', title: 'Display' };
    const before = list([
      item(2, { ...same, requirement: a }),
      item(3, { ...same, requirement: b }),
      item(4, { requirement: c }),
    ]);
    const now = list([
      item(2, { ...same, requirement: b.replace('10', '15') }),
      item(3, { requirement: 'Something else entirely' }),
      item(4, { ...same, requirement: a }),
    ]);
    expect(shown(compareLists(before, now, []))).toEqual({
      refs: { R2: 'R4', R3: 'R2' },
      changed: ['R2'],
      added: ['R3'],
      removed: ['R4'],
    });
  });

  it('sees ticks change, but not that of a type the manual is not for', () => {
    const over = { columns: ['Code', '1P', '3P', '默认使能'], marks: ['1P', '3P', '默认使能'] };
    const compare = (cells: string[], types: string[]) =>
      shown(
        compareLists(
          list([], [table('T1', [['1', '√', '√', '√']], over)]),
          list([], [table('T1', [cells], over)]),
          types
        )
      ).changed;
    expect(compare(['1', '√', '√', ''], ['1P'])).toEqual(['T1:2']);
    expect(compare(['1', '√', '', '√'], ['1P'])).toEqual([]);
    expect(compare(['1', '√', '', '√'], ['1P', '3P'])).toEqual(['T1:2']);
  });

  it.each([
    ['types', ['单相', '三相', '三相四线', '1P2W', '3P4W', 'Single phase', '直通式', '互感式', '费控型', 'Model B']],
    [
      'facts',
      ['是否记录', '默认使能', '单相默认使能', '推送', '自动轮显', 'Enabled', 'Default', 'Push', 'LP1', 'Logged'],
    ],
  ] as const)('takes ticked columns with such titles for %s', (kind, marks) => {
    const found = tickColumns([table('T1', [], { columns: [...marks], marks: [...marks] })]);
    expect(found[kind]).toEqual(marks);
  });

  it('tells rows apart by the column that names them, and passes over internal columns', () => {
    const before = list(
      [],
      [
        table('T1', [
          ['1', 'Date', '√', 'Li'],
          ['2', 'Time', '√', 'Li'],
          ['3', 'Sum', '', ''],
        ]),
      ]
    );
    const now = list(
      [],
      [
        table('T1', [
          ['3', 'Sum', '√', ''],
          ['1', 'Date', '√', 'Wu'],
          ['2', 'Local time', '√', 'Li'],
          ['4', 'New', '√', ''],
        ]),
      ]
    );
    expect(shown(compareLists(before, now, ['1P']))).toEqual({
      refs: { 'T1:2': 'T1:3', 'T1:3': 'T1:4', 'T1:4': 'T1:2' },
      changed: ['T1:4', 'T1:2'],
      added: ['T1:5'],
      removed: [],
    });
  });

  it('finds a table that was moved or renamed, and counts a new column only where it says something', () => {
    const rows = [
      ['1', 'Date', '√', ''],
      ['2', 'Time', '√', ''],
    ];
    const before = list(
      [],
      [
        table('T1', rows),
        table('T2', [['x', 'y', '', '']], { sheet: 'Old', title: 'Old', columns: ['P', 'Q', 'R', 'S'] }),
      ]
    );
    const wider = rows.map((cells, index) => [...cells, index ? 'kWh' : '']);
    const now = list(
      [],
      [
        table('T1', [['q']], { sheet: 'First', title: 'First', columns: ['Other'], marks: [] }),
        table('T2', wider, { title: 'Display list', columns: ['Code', 'Name', '1P', 'Owner', 'Unit'] }),
      ]
    );
    const changes = compareLists(before, now, ['1P']);
    expect([...changes.tables]).toEqual([['T1', 'T2']]);
    expect(shown(changes)).toEqual({
      refs: { 'T1:2': 'T2:2', 'T1:3': 'T2:3' },
      changed: ['T2:3'],
      added: ['T1:2'],
      removed: ['T2:2'],
    });
  });

  it('writes refs as ranges that mean the same', () => {
    const known = ['R2', 'R3', 'R5', 'T1:2', 'T1:3', 'T2:2', 'E1', 'E2'];
    const refs = ['R3', 'R2', 'T1:2', 'T1:3', 'T2:2', 'E1', 'E2'];
    const short = compactRefs(refs, known);
    expect(short).toEqual(['R2-R3', 'T1:2-3', 'T2:2', 'E1', 'E2']);
    expect(expandRefs(short, known).refs.toSorted()).toEqual(refs.toSorted());
    expect(compactRefs(['R2', 'R5', 'R9'], known)).toEqual(['R2', 'R5']);
  });
});
