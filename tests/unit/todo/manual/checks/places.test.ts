/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { builtinGuides, guidesFor } from '@process/services/memory/manual/checks/guides';
import { CODE_WORDS, SIDE_WORDS } from '@process/services/memory/manual/checks/guides/codeWords';
import { createPlaceFinder, isForeign, topicsOf, type Topic } from '@process/services/memory/manual/checks/places';
import { definitionsIn } from '@process/services/cmake/workspace/compiled/definitions';

/** Finding where the code of a chapter's subject probably is, without a model. */

const guides = guidesFor('zh');
const moduleOf = (name: string, chapter: string) => ({ name, from: [name], tables: [], chapter });
const topics = (...names: string[]): Topic[] =>
  topicsOf(
    names.map((name, at) => moduleOf(name, `C${at + 1}`)),
    ({ name }) => guides.filter((guide) => guide.name === name)
  );
function placesIn(files: Record<string, string>, about: Topic[], taken: string[] | null = null) {
  const finder = createPlaceFinder(about);
  for (const [file, source] of Object.entries(files)) finder.visit(file, definitionsIn(source), source);
  return finder.places(taken && new Set(taken));
}
const namesIn = (places: { name: string }[] = []) => places.map(({ name }) => name);

/** Code that is about nothing in particular, so that a word can be rare. */
const FILLER = Array.from({ length: 30 }, (_, at) => `int helper_${at}(int a)\n{\n  return a + ${at};\n}\n`).join('\n');

describe('the words of a subject', () => {
  it('are there for every checklist Woody brings along', () => {
    const ids = builtinGuides('zh').map(({ id }) => id);
    expect(Object.keys(CODE_WORDS).toSorted()).toEqual([...ids].toSorted());
    expect(Object.keys(SIDE_WORDS).every((id) => ids.includes(id))).toBe(true);
  });

  it('are its own names when Woody knows none', () => {
    const [{ words }] = topicsOf([moduleOf('Valve state', 'C1')], () => []);
    expect(words).toEqual(['valve*', 'state*']);
  });
});

describe('the places of a subject', () => {
  it('are found by names, and by what a comment above them says', () => {
    const source = [
      FILLER,
      'static const item_t lcd_list[] = { { 1, 2 }, { 3, 4 } };',
      '/* 背光：按键后点亮，液晶随后熄灭 */',
      'void timer_off(void)',
      '{',
      '  lamp = 0;',
      '}',
    ].join('\n');
    const { C1 } = placesIn({ 'src/a.c': source }, topics('显示'));
    expect(namesIn(C1)).toEqual(expect.arrayContaining(['lcd_list', 'timer_off']));
    expect(namesIn(C1).some((name) => name.startsWith('helper'))).toBe(false);
  });

  it('come with their lines, and with the value of a setting', () => {
    const { C1 } = placesIn({ 'inc/config.h': `${FILLER}\n#define BACKLIGHT_SECONDS 30u` }, topics('显示'));
    const line = FILLER.split('\n').length + 1;
    expect(C1).toEqual([
      { file: 'inc/config.h', start: line, end: line, kind: 'macro', name: 'BACKLIGHT_SECONDS', value: '30u' },
    ]);
  });

  it.each([
    ['LCD_TIME (30u) /* seconds */', '(30u)'],
    ['LCD_TIME(a) ((a) * 2)', undefined],
    ['LCD_TIME (PAGE * 2) // pages', undefined],
  ])('tell what %s is worth when that is one value', (macro, value) => {
    const { C1 } = placesIn({ 'inc/config.h': `${FILLER}\n#define ${macro}` }, topics('显示'));
    expect(C1).toHaveLength(1);
    expect(C1[0].value).toBe(value);
  });

  it('do not depend on which file was read first', () => {
    const files = { 'src/b.c': 'int lcd_page;', 'src/a.c': 'int lcd_page;', 'src/c.c': FILLER };
    const turned = Object.fromEntries(Object.entries(files).toReversed());
    expect(placesIn(files, topics('显示'))).toEqual(placesIn(turned, topics('显示')));
  });

  it('name every variable that a line declares, and no prototype', () => {
    const header = `${FILLER}\nextern int64_t energy_import[5], energy_export[5];\nvoid energy_add(int step);`;
    const { C1 } = placesIn({ 'inc/app.h': header }, topics('计量'));
    expect(namesIn(C1)).toEqual(['energy_import, energy_export']);
  });

  it('are those of the build when it is known', () => {
    const files = { 'src/a.c': `${FILLER}\nint relay_open;`, 'old/b.c': 'int relay_closed;' };
    expect(namesIn(placesIn(files, topics('负荷控制')).C1)).toHaveLength(2);
    expect(namesIn(placesIn(files, topics('负荷控制'), ['src/a.c']).C1)).toEqual(['relay_open']);
  });

  it('put the code of others last', () => {
    const files = { 'third_party/lcd/a.c': 'int lcd_mode;', 'src/b.c': `${FILLER}\nint lcd_page;` };
    expect(namesIn(placesIn(files, topics('显示')).C1)).toEqual(['lcd_page', 'lcd_mode']);
    expect(['src/display.c', 'src/libra.c'].some(isForeign)).toBe(false);
  });

  it('are not those of what is only asked beside the subject', () => {
    const files = { 'src/eeprom.c': `${FILLER}\nint eeprom_page;`, 'src/b.c': 'int energy_total;' };
    expect(namesIn(placesIn(files, topics('计量')).C1)).toEqual(['energy_total']);
  });

  it('leave a subject out that nothing speaks of', () => {
    expect(placesIn({ 'src/a.c': FILLER }, topics('预付费', '显示'))).toEqual({});
  });
});

describe('the words no source has', () => {
  const absentIn = (files: Record<string, string>, taken: string[] | null = null) => {
    const finder = createPlaceFinder(topics('计量'));
    for (const [file, source] of Object.entries(files)) finder.visit(file, definitionsIn(source), source);
    return finder.absent(taken && new Set(taken)).C1 ?? [];
  };

  it('are told also for what is asked beside the subject, wherever in a file they could be', () => {
    const absent = absentIn({ 'src/a.c': '/* the last value goes to the eeprom */\nint x;\nint mypulsecount;' });
    expect(absent).toEqual(expect.arrayContaining(['nvram', 'reactive']));
    expect(absent).not.toContain('eeprom');
    expect(absent).not.toContain('pulse');
  });

  it('are those of the build when it is known', () => {
    const files = { 'src/a.c': 'int x;', 'old/b.c': 'int pulse;' };
    expect(absentIn(files)).not.toContain('pulse');
    expect(absentIn(files, ['src/a.c'])).toContain('pulse');
  });

  it('are none when there is no source to look at', () => {
    expect(absentIn({})).toEqual([]);
    expect(absentIn({ 'src/a.c': 'int x;' }, [])).toEqual([]);
  });
});
