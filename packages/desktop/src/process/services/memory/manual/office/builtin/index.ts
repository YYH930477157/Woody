/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * A template for the user manual of an electricity meter that Woody brings along, for users who have
 * none of their own. It holds nothing of any company. It is an ordinary Word document: the program
 * treats it like a template the user chose, and the user can save a copy, change it and choose that.
 */

import fs from 'fs';
import path from 'path';
import type { BuiltinLanguage, ChapterLabel } from '@/common/types/todo/docStandards';
import type { Chapter } from '../template';
import { parseChapter, type Content, type Run } from '../text/content';
import { fieldXml, marked } from '../text/properties';
import { xmlText } from '../workbook';
import { zipBytes } from '../zip';
import { EN } from './en';
import {
  contentTypes,
  documentRelations,
  footerXml,
  HEAD,
  headerXml,
  LISTS,
  NAMESPACES,
  numberingXml,
  packageRelations,
  settings,
  stepsOf,
  stylesXml,
  TEXT_WIDTH,
} from './parts';
import type { TemplateText } from './types';
import { ZH } from './zh';

const TEXTS: Record<BuiltinLanguage, TemplateText> = { zh: ZH, en: EN };
const SOURCE = /^(#+ .*?)\s*\{(generated|by_hand)\}$/;
const GUIDE = /^%% /;

const runXml = (text: string, rPr = ''): string => `<w:r>${rPr}<w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`;
const paragraph = (style: string, content: string, more = ''): string =>
  `<w:p><w:pPr><w:pStyle w:val="${style}"/>${more}</w:pPr>${content}</w:p>`;
const runsXml = (runs: Run[]): string =>
  runs.map(({ text, bold }) => runXml(text, bold ? marked('', 'b') : '')).join('');

function tableXml(rows: readonly (readonly string[])[], shares: readonly number[]): string {
  const total = shares.reduce((sum, share) => sum + share, 0);
  const widths = shares.map((share) => Math.round((share / total) * TEXT_WIDTH));
  const row = (cells: readonly string[], header: boolean) =>
    `<w:tr><w:trPr><w:cantSplit/>${header ? '<w:tblHeader/>' : ''}</w:trPr>${cells
      .map(
        (text, at) =>
          `<w:tc><w:tcPr><w:tcW w:w="${widths[at]}" w:type="dxa"/>${header ? '<w:shd w:val="clear" w:color="auto" w:fill="DCE6F2"/>' : ''}<w:vAlign w:val="center"/></w:tcPr>${paragraph(header ? 'TableHead' : 'TableText', runXml(text))}</w:tc>`
      )
      .join('')}</w:tr>`;
  return `<w:tbl><w:tblPr><w:tblStyle w:val="ManualTable"/><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${rows.map((cells, at) => row(cells, at === 0)).join('')}</w:tbl>`;
}

const PLACE = { zh: (shows: string) => `【待补图：${shows}】`, en: (shows: string) => `[Picture to add: ${shows}]` };
/** Columns as wide as their longest text needs, within reason. */
const sharesOf = (rows: string[][]): number[] =>
  rows[0].map((_, at) => Math.min(30, Math.max(8, ...rows.map((row) => row[at].length))));

function contentXml(content: Content, text: TemplateText, language: BuiltinLanguage): string {
  const caption = (label: string, words: string, more = '') =>
    paragraph(
      'Caption',
      runXml(`${label} `) + fieldXml('', `SEQ ${label} \\* ARABIC`, '<w:t>1</w:t>') + runXml(` ${words}`),
      more
    );
  switch (content.kind) {
    case 'heading':
      return paragraph(`Heading${content.level}`, runXml(content.text));
    case 'item': {
      const [style, list] = content.ordered ? ['ListNumber', stepsOf(content.list)] : ['ListBullet', LISTS.points];
      const place = `<w:numPr><w:ilvl w:val="${content.level}"/><w:numId w:val="${list}"/></w:numPr>`;
      return paragraph(style, runsXml(content.runs), place);
    }
    case 'note':
      return paragraph(content.urgent ? 'Warning' : 'Note', runsXml(content.runs));
    case 'table':
      return (
        caption(text.labels.table, content.caption, '<w:keepNext/>') +
        tableXml(content.rows, sharesOf(content.rows)) +
        paragraph('BodyText', '')
      );
    case 'new_figure': {
      const shown = runXml(PLACE[language](content.shows), '<w:rPr><w:color w:val="7F7F7F"/></w:rPr>');
      return paragraph('Picture', shown) + caption(text.labels.figure, content.caption);
    }
    default:
      return paragraph('BodyText', 'runs' in content ? runsXml(content.runs) : '');
  }
}

/** The chapters, with the notes to the writer between their texts, and how many groups of steps they have. */
function bodyXml(text: TemplateText, language: BuiltinLanguage): { xml: string; groups: number } {
  const parts: string[] = [];
  let chunk: string[] = [];
  let groups = 0;
  const flush = () => {
    const contents = parseChapter(chunk.join('\n'));
    const before = groups;
    for (const content of contents) {
      const counted = content.kind === 'item' && content.ordered;
      if (counted) groups = Math.max(groups, before + content.list);
      parts.push(contentXml(counted ? { ...content, list: before + content.list } : content, text, language));
    }
    chunk = [];
  };
  for (const line of text.body.split('\n')) {
    if (GUIDE.test(line)) {
      flush();
      parts.push(paragraph('Guide', runXml(line.replace(GUIDE, ''))));
    } else chunk.push(line.replace(SOURCE, '$1'));
  }
  flush();
  return { xml: parts.join(''), groups };
}

function documentXml(text: TemplateText, chapters: string): string {
  const { blanks, cover, revision, contents, title } = text;
  const { model, version, date } = blanks;
  const front = [
    paragraph('Title', runXml(blanks.product)),
    paragraph('Subtitle', runXml(title)),
    paragraph('CoverText', runXml(`${cover.model}${model}`)),
    paragraph('CoverText', runXml(`${cover.version}${version}`)),
    paragraph('CoverText', runXml(`${cover.date}${date}`)),
    paragraph('CoverText', runXml(blanks.company)),
    paragraph('FrontHeading', runXml(revision.title)),
    tableXml([revision.columns, [version, date, revision.first, blanks.author]], [15, 20, 45, 20]),
    `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr><w:sdtContent>${paragraph('FrontHeading', runXml(contents.title))}${paragraph('TOC1', fieldXml('', 'TOC \\o "1-3" \\h \\z \\u', `<w:t xml:space="preserve">${xmlText(contents.hint)}</w:t>`))}</w:sdtContent></w:sdt>`,
    '<w:p><w:r><w:br w:type="page"/></w:r></w:p>',
  ];
  const page =
    '<w:sectPr><w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="851" w:footer="737" w:gutter="0"/><w:titlePg/></w:sectPr>';
  return `${HEAD}<w:document ${NAMESPACES}><w:body>${front.join('')}${chapters}${page}</w:body></w:document>`;
}

/** The template as a Word file; the same bytes every time. */
export function builtinTemplate(language: BuiltinLanguage): Buffer {
  const text = TEXTS[language];
  const { xml, groups } = bodyXml(text, language);
  const parts: [name: string, xml: string][] = [
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', packageRelations],
    ['word/document.xml', documentXml(text, xml)],
    ['word/_rels/document.xml.rels', documentRelations],
    ['word/styles.xml', stylesXml(text)],
    ['word/numbering.xml', numberingXml(groups)],
    ['word/settings.xml', settings],
    ['word/header.xml', headerXml(text)],
    ['word/footer.xml', footerXml()],
  ];
  return zipBytes(parts.map(([name, xml]) => ({ name, data: Buffer.from(xml, 'utf8') })));
}

/** Its chapters without opening the file, with the ids they have there. */
export const builtinHeadings = (language: BuiltinLanguage): Pick<Chapter, 'id' | 'level' | 'title'>[] =>
  TEXTS[language].body
    .split('\n')
    .flatMap((line) => {
      const [, marks, title] = /^(#+) (.*)$/.exec(line.replace(SOURCE, '$1')) ?? [];
      return marks ? [{ level: marks.length, title }] : [];
    })
    .map((heading, at) => ({ id: `C${at + 1}`, ...heading }));

/** Chapters it had before: a choice that was made with them still counts for the others. */
const GONE: Record<BuiltinLanguage, readonly string[]> = {
  zh: ['外观', '铭牌', '安装与接线', '安装步骤', '接线图'],
  en: ['Appearance', 'Nameplate', 'Installation and wiring', 'Installation steps', 'Wiring diagram'],
};

/** Which of its chapters are written and which a person fills in. */
export const builtinChapters = (language: BuiltinLanguage): ChapterLabel[] =>
  TEXTS[language].body.split('\n').flatMap((line): ChapterLabel[] => {
    const [, heading, source] = SOURCE.exec(line) ?? [];
    if (!heading) return [];
    const [, marks, title] = /^(#+) (.*)$/.exec(heading)!;
    return [{ title, level: marks.length, nth: 0, source: source as ChapterLabel['source'] }];
  });

/** The user's choice of chapters when it was made for this template, else what suits it. */
export function chaptersOfBuiltin(language: BuiltinLanguage, chosen: readonly ChapterLabel[]): ChapterLabel[] {
  const own = builtinChapters(language);
  const headings = builtinHeadings(language);
  const isOwn = ({ title, level }: ChapterLabel) =>
    headings.some((heading) => heading.title === title && heading.level === level);
  const left = chosen.filter(({ title }) => !GONE[language].includes(title));
  // The choice for another template may name a chapter that happens to be here too.
  return left.length > 0 && left.every(isOwn) ? left : own;
}

/** Its file in `dir`, written when it is not there or from another version of Woody. */
export async function builtinTemplateFile(dir: string, language: BuiltinLanguage): Promise<string> {
  const file = path.join(dir, `manual-${language}.docx`);
  const data = builtinTemplate(language);
  const saved = await fs.promises.readFile(file).catch((): null => null);
  if (saved?.equals(data)) return file;
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(`${file}.tmp`, data);
  await fs.promises.rename(`${file}.tmp`, file);
  return file;
}
