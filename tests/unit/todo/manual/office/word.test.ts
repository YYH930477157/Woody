/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attr, descendants, firstChild, parseXml, textOf } from '@process/services/todo/docSample';
import { chapterText, openWord, type WordFile } from '@process/services/memory/manual/office/template';
import { parseChapter } from '@process/services/memory/manual/office/text/content';
import { buildWord, columnWidths, type BuildInput } from '@process/services/memory/manual/office/word';
import { readZip, writeZip } from '@process/services/memory/manual/office/zip';
import { writeTemplate } from '../fixtures';

let root: string;
let template: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'manual-word-'));
  template = path.join(root, 'template.docx');
  await writeTemplate(template);
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

/** The manual with these texts for chapters of the template, by title. */
async function built(texts: Record<string, string>, more: Partial<BuildInput> = {}) {
  const word = await openWord(template);
  const file = path.join(root, 'out.docx');
  const written = Object.entries(texts).map(([title, markdown]) => ({
    chapter: word.chapters.find((chapter) => chapter.title === title)!,
    content: parseChapter(markdown),
    tables: {},
  }));
  const picture = (shows: string) => `[PICTURE ${shows}]`;
  const result = await buildWord(word, file, { written, removed: [], cover: [], picture, ...more });
  const out = await openWord(file);
  return { result, out, texts: out.elements.map(textOf) };
}
const find = (word: WordFile, text: string) => word.elements.find((el) => textOf(el).includes(text))!;
const numberOf = (el: Element) => {
  const numPr = firstChild(firstChild(el, 'pPr'), 'numPr');
  return numPr && { list: attr(firstChild(numPr, 'numId'), 'val'), level: attr(firstChild(numPr, 'ilvl'), 'val') };
};
const instructions = (el: Element) => descendants(el, 'instrText').map((code) => code.textContent!.trim());
/** Changes the document part of the template. */
const changeTemplate = async (change: (xml: string) => string) => {
  const entries = await readZip(template);
  await writeZip(
    template,
    entries.map(({ name, data }) =>
      name === 'word/document.xml' ? { name, data: Buffer.from(change(data.toString('utf8'))) } : { name, data }
    )
  );
};

describe('lists in the built manual', () => {
  it('are counted by Word, each from its own start', async () => {
    const { out } = await built({ Display: '1. Press.\n   - Light.\n2. Hold.\n\nThen:\n\n1. Leave.' });
    const [press, light, hold, leave] = ['Press.', 'Light.', 'Hold.', 'Leave.'].map((text) =>
      numberOf(find(out, text))
    );
    expect(hold).toEqual(press);
    expect(light).toMatchObject({ level: '1' });
    expect(leave!.list).not.toBe(press!.list);
    expect(textOf(find(out, 'Press.'))).toBe('Press.');
  });

  it('works for a template that has no lists at all', async () => {
    const entries = await readZip(template);
    const bare = entries
      .filter(({ name }) => name !== 'word/numbering.xml')
      .map(({ name, data }) => ({
        name,
        data: /rels$|Types/.test(name)
          ? Buffer.from(data.toString('utf8').replace(/<(?:Relationship|Override) [^>]*numbering[^>]*\/>/g, ''))
          : data,
      }));
    await writeZip(template, bare);
    const { out } = await built({ Display: '1. Press.' });
    const part = (name: string) => out.entries.find((entry) => entry.name === name)!.data.toString('utf8');
    expect(part('word/numbering.xml')).toContain('w:startOverride');
    expect(part('word/_rels/document.xml.rels')).toContain('Target="numbering.xml"');
    expect(part('[Content_Types].xml')).toContain('/word/numbering.xml');
  });
});

describe('references in the built manual', () => {
  it('become fields with the numbers of tables, figures and headings', async () => {
    const markdown = [
      'See {{ref:New list}}, {{ref:Keys}} and section {{ref:Old names}}.',
      '',
      'Table: New list',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '{{new_figure:the keys}}',
      'Figure: Keys',
      '',
      '## Old names',
      'Text.',
    ].join('\n');
    const { out, result } = await built({ Display: markdown });
    const sentence = find(out, 'See Table 1');
    // The template's headings have no numbers, so the title stands for one.
    expect(textOf(sentence)).toBe('See Table 1, Figure 1 and section Old names.');
    expect(instructions(sentence)).toHaveLength(3);
    const names = instructions(sentence).map((code) => /REF (\S+)/.exec(code)![1]);
    const marks = descendants(out.body, 'bookmarkStart').map((el) => attr(el, 'name'));
    expect(marks).toEqual(expect.arrayContaining(names));
    expect(result.lost).toEqual(['Table 2']);
  });

  it('work in the cells of a table', async () => {
    const markdown = [
      'The keys:',
      '',
      '| Key | Use |',
      '| --- | --- |',
      '| 1 | Repairs, see chapter {{ref:Service}} |',
      '| 2 | See {{ref:Nowhere}} |',
    ].join('\n');
    const { out, result } = await built({ Display: markdown });
    const table = out.elements.filter((el) => el.localName === 'tbl').find((el) => textOf(el).includes('Repairs'))!;
    expect(textOf(table)).toContain('Repairs, see chapter Service');
    expect(instructions(table)).toHaveLength(1);
    expect(result.lost).toContain('Nowhere');
  });

  it('reach chapters of the template that stay', async () => {
    const { out } = await built({ Display: 'For repairs see {{ref:Service}}.' });
    expect(textOf(find(out, 'For repairs'))).toBe('For repairs see Service.');
    expect(textOf(find(out, 'Send the XM-1'))).toContain('XM-1');
  });

  it('leave the words and are reported when their place is not in the manual', async () => {
    const word = await openWord(template);
    const removed = word.chapters.filter(({ title }) => title === 'Relay');
    const { out, result } = await built({ Display: 'See {{ref:Relay}}.' }, { removed });
    expect(textOf(find(out, 'See '))).toBe('See Relay.');
    expect(result.lost).toContain('Relay');
  });
});

describe('notes and pictures in the built manual', () => {
  it('sets a note apart also where the template has none', async () => {
    const { out } = await built({ Display: '> **Note:** Wait.\n\n> **Warning:** Live parts.\n\nText.' });
    const fill = (text: string) => attr(firstChild(firstChild(find(out, text), 'pPr'), 'shd'), 'fill');
    expect(fill('Wait.')).toBeTruthy();
    expect(fill('Live parts.')).not.toBe(fill('Wait.'));
    expect(fill('Text.')).toBeNull();
  });

  it('gives a note the look of the ones in the template, its text not in bold', async () => {
    const shaded =
      '<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="ABCDEF"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>NOTE: </w:t></w:r><w:r><w:t>Old note.</w:t></w:r></w:p>';
    await changeTemplate((xml) => xml.replace(/(<w:p>(?:(?!<\/w:p>).)*Send the )/, `${shaded}$1`));
    const { out } = await built({ Display: '> **Note:** New note.' });
    const note = find(out, 'New note.');
    expect(attr(firstChild(firstChild(note, 'pPr'), 'shd'), 'fill')).toBe('ABCDEF');
    const bold = descendants(note, 'r').map((run) => Boolean(firstChild(firstChild(run, 'rPr'), 'b')));
    expect(bold).toEqual([true, false]);
  });

  it('keeps a visible place for a picture, and counts captions the template has no look for', async () => {
    // Without the figure caption of the template.
    await changeTemplate((xml) => xml.replace(/<w:p>(?:(?!<\/w:p>).)*SEQ Figure(?:(?!<\/w:p>).)*<\/w:p>/, ''));
    const { out, texts } = await built({ Display: '{{new_figure:the keys}}\nFigure: Keys' });
    expect(texts).toEqual(expect.arrayContaining(['[PICTURE the keys]', 'Figure 1 Keys']));
    expect(instructions(find(out, 'Figure 1 Keys'))[0]).toContain('SEQ Figure');
  });
});

describe('what the writer sees of the template', () => {
  it('is the whole chapter, with steps, points and notes in the form agents write', async () => {
    const source = `Intro text that is long enough to be a sample.\n\n1. One.\n   - Sub.\n2. Two.\n\n> **Note:** Care.\n\n${'A long text of the chapter. '.repeat(400)}\n\nThe end.`;
    await built({ Display: source });
    const word = await openWord(path.join(root, 'out.docx'));
    const text = chapterText(word, word.chapters.find(({ title }) => title === 'Display')!);
    expect(text).toContain('1. One.\n   - Sub.\n2. Two.\n> Note: Care.');
    expect(text.endsWith('The end.')).toBe(true);
  });

  it('is only the heading for a chapter without a text', async () => {
    await built({ Relay: ' ' });
    const word = await openWord(path.join(root, 'out.docx'));
    expect(chapterText(word, word.chapters.find(({ title }) => title === 'Relay')!)).toBe('# Relay');
  });
});

it('writes parts that are well-formed', async () => {
  const { out } = await built({ Display: '1. A & B < C\n\n> **Note:** "x"' });
  for (const { name, data } of out.entries)
    if (name.endsWith('.xml')) expect(() => parseXml(data.toString())).not.toThrow();
});

describe('the columns of a table', () => {
  const total = (widths: number[]) => widths.reduce((a, b) => a + b, 0);
  const long = 'a text of many words that takes up most of the line';

  it('leave room for a short word next to columns with much text', () => {
    const [unit, ...others] = columnWidths(
      [
        ['Unit', 'A', 'B', 'C'],
        ['kWh', long, long, long],
      ],
      9000
    );
    // Four letters of the head and the sides of the cell.
    expect(unit).toBeGreaterThanOrEqual(4 * 130 + 240);
    expect(others[0]).toBeGreaterThan(unit);
    expect(total([unit, ...others])).toBeLessThanOrEqual(9000);
  });

  it('are shared by the amount of text where every word has room', () => {
    expect(
      columnWidths(
        [
          ['Key', 'Use'],
          ['Up', 'Next page of the list'],
        ],
        9000
      )
    ).toEqual([1862, 7137]);
  });

  it('give way alike when the words are longer than the page is wide', () => {
    const word = 'X'.repeat(60);
    expect(columnWidths([[word, word]], 9000)).toEqual([4500, 4500]);
  });
});
