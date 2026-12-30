/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { checkUnits } from '@process/services/memory/manual/checks';
import { chatOf, pickUnit, type Picking } from '@process/services/memory/manual/checks/pick';
import type { ManualRun } from '@process/services/memory/manual/types';

type Shape = {
  /** Entries and lines of the checklist of each module. */
  modules: [entries: number, lines: number][];
  chats?: number;
  list?: string;
  rest?: string[];
  done?: string[];
};
/** A manual at the start of its check, with modules of the given size in chapters C1, C2 … */
function manual({ modules, chats = 3, list = 'list.xlsx', rest = [], done = [] }: Shape): ManualRun {
  const names = modules.map((_, index) => `M${index + 1}`);
  const items = modules.flatMap(([entries], at) =>
    Array.from({ length: entries }, (_, index) => {
      const ref = `R${at + 1}.${index + 1}`;
      return { ref, module: names[at], title: ref, requirement: 'x', notes: '', supported: true, struck: false };
    })
  );
  const guides = modules.map(([, lines], at) => [
    `C${at + 1}`,
    { questions: Array.from({ length: lines }, (_, index) => ({ id: `Q${at + 1}.${index + 1}`, text: 'x' })) },
  ]);
  return {
    plan: {
      list,
      types: [],
      modules: names.map((name, at) => ({ name, from: [name], tables: [], chapter: `C${at + 1}` })),
    },
    list: { items, tables: [] },
    results: {},
    units_done: done,
    extras: [],
    chats,
    rest,
    guides: Object.fromEntries(guides),
  } as unknown as ManualRun;
}
const sizes = (run: ManualRun) => checkUnits(run).map(({ refs, questions }) => refs.length || -questions.length);
const at = (over: Partial<Picking> = {}): Picking => ({ taken: [], unit: null, group: null, ...over });
const idOf = (picked: ReturnType<typeof pickUnit>) => (picked === 'wait' || !picked ? picked : picked.id);

describe('the pieces of a check', () => {
  it('are cut for as many chats as there are when only one chapter is written', () => {
    expect(sizes(manual({ modules: [[15, 9]] }))).toEqual([5, 5, 5, -3, -3, -3]);
    // With one chat at a time every cut only means reading the code once more.
    expect(sizes(manual({ modules: [[15, 9]], chats: 1 }))).toEqual([15, -9]);
  });

  it('are never cut into crumbs, nor larger than one chat can do', () => {
    expect(sizes(manual({ modules: [[6, 4]] }))).toEqual([5, 1, -3, -1]);
    expect(Math.max(...sizes(manual({ modules: [[90, 0]] })))).toBe(20);
  });

  it('stay whole when there are enough chapters to go round', () => {
    expect(
      sizes(
        manual({
          modules: [
            [15, 9],
            [15, 9],
            [15, 9],
          ],
        })
      )
    ).toEqual([15, -9, 15, -9, 15, -9]);
  });

  it('stay as they were for a manual from before several checked at once', () => {
    const { chats: _chats, ...before } = manual({ modules: [[15, 9]] });
    expect(sizes(before)).toEqual([15, -9]);
  });
});

describe('which piece a chat takes', () => {
  const three = (over: Partial<Shape> = {}) =>
    manual({
      modules: [
        [5, 3],
        [5, 3],
        [5, 3],
      ],
      ...over,
    });

  it('is one of a chapter nobody is at', () => {
    expect(idOf(pickUnit(three(), at()))).toBe('check-1-1');
    expect(idOf(pickUnit(three(), at({ taken: ['check-1-1'] })))).toBe('check-2-1');
    expect(idOf(pickUnit(three(), at({ taken: ['check-1-1', 'check-2-1'] })))).toBe('check-3-1');
  });

  it('is the one it has not finished, then the one that needs what it has read', () => {
    const own = { taken: ['check-2-1'], unit: 'check-1-1', group: chatOf('check-1-1') };
    expect(idOf(pickUnit(three(), at(own)))).toBe('check-1-1');
    expect(idOf(pickUnit(three({ done: ['check-1-1'] }), at(own)))).toBe('check-1-2');
  });

  it('is another part of the same chapter when there is only one', () => {
    const run = manual({ modules: [[15, 9]] });
    expect(idOf(pickUnit(run, at({ taken: ['check-1-1'] })))).toBe('check-1-3');
    expect(idOf(pickUnit(run, at({ taken: ['check-1-1', 'check-1-3'] })))).toBe('check-1-2');
  });

  it('is left to the chat that has read the code for it when there are enough chapters', () => {
    const modules: Shape['modules'] = [
      [25, 0],
      [5, 0],
      [5, 0],
    ];
    const run = manual({ modules, done: ['check-2-1', 'check-3-1'] });
    expect(checkUnits(run).map(({ id }) => id)).toContain('check-1-2');
    expect(pickUnit(run, at({ taken: ['check-1-1'], unit: 'check-3-1', group: 'check-3/1' }))).toBe('wait');
    const own = { unit: 'check-1-1', group: chatOf('check-1-1') };
    expect(idOf(pickUnit({ ...run, units_done: [...run.units_done, 'check-1-1'] }, at(own)))).toBe('check-1-2');
  });

  it('waits with the checklist until the entries it points to are known', () => {
    const run = manual({ modules: [[5, 3]] });
    expect(pickUnit(run, at({ taken: ['check-1-1'] }))).toBe('wait');
    expect(idOf(pickUnit({ ...run, units_done: ['check-1-1'] }, at()))).toBe('check-1-2');
  });

  it('asks what else there is only when all the rest is known', () => {
    const chapters = ['C1', 'C2', 'C3', 'C4', 'C5'];
    const run = manual({ modules: chapters.map(() => [0, 3]), list: '', rest: chapters });
    const all = checkUnits(run).map(({ id }) => id);
    expect(all.at(-1)).toBe('check-0-0');
    const last = { ...run, units_done: all.slice(0, -2) };
    expect(pickUnit(last, at({ taken: [all.at(-2)!] }))).toBe('wait');
    expect(idOf(pickUnit({ ...run, units_done: all.slice(0, -1) }, at()))).toBe('check-0-0');
  });

  it('is none when everything is done', () => {
    const run = manual({ modules: [[5, 0]], done: ['check-1-1'] });
    expect(pickUnit(run, at())).toBeNull();
  });
});
