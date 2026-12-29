/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The parts of the built-in template's Word package around its text: styles, lists, page header and footer. */

import { W_NS } from '@process/services/todo/docSample';
import { fieldXml } from '../text/properties';
import { xmlText } from '../workbook';
import type { TemplateText } from './types';

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const NAMESPACES = `xmlns:w="${W_NS}" xmlns:r="${REL}"`;

/** A4 with 2.5 cm on each side, in twips. */
export const TEXT_WIDTH = 9072;
const INK = '1F3864';
const LINE = 'BFBFBF';

/** Lists of the template by their number in numbering.xml; every group of steps has one of its own after them. */
export const LISTS = { headings: 1, steps: 2, points: 3 };
export const stepsOf = (group: number): number => LISTS.points + group;

const NAMED = ['header', 'footer'] as const;
const PARTS = ['styles', 'numbering', 'settings', ...NAMED];

export const contentTypes = `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${WORD_TYPE}.document.main+xml"/>${PARTS.map((name) => `<Override PartName="/word/${name}.xml" ContentType="${WORD_TYPE}.${name}+xml"/>`).join('')}</Types>`;
export const packageRelations = `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`;
export const documentRelations = `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${PARTS.map((name) => `<Relationship Id="${name}" Type="${REL}/${name}" Target="${name}.xml"/>`).join('')}</Relationships>`;
export const settings = `${HEAD}<w:settings ${NAMESPACES}><w:zoom w:percent="100"/><w:defaultTabStop w:val="420"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;

const fonts = (latin: string, chinese: string): string =>
  `<w:rFonts w:ascii="${latin}" w:hAnsi="${latin}" w:eastAsia="${chinese}" w:cs="${latin}"/>`;
const size = (points: number): string => `<w:sz w:val="${points * 2}"/><w:szCs w:val="${points * 2}"/>`;

type StyleParts = {
  id: string;
  name: string;
  based?: string;
  next?: string;
  pPr?: string;
  rPr?: string;
  more?: string;
};
const paragraphStyle = ({ id, name, based = 'Normal', next, pPr = '', rPr = '', more = '' }: StyleParts): string =>
  `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/>${based ? `<w:basedOn w:val="${based}"/>` : ''}${next ? `<w:next w:val="${next}"/>` : ''}<w:uiPriority w:val="9"/><w:qFormat/>${more}${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}</w:style>`;

const box = (color: string, fill: string): string =>
  `<w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:color="${color}"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="${fill}"/><w:spacing w:before="120" w:after="120"/><w:ind w:left="240"/>`;

export function stylesXml({ fonts: font, guide }: TemplateText): string {
  const { latin, body, heading, language } = font;
  const headings = [
    { level: 1, points: 16, before: 360 },
    { level: 2, points: 13, before: 280 },
    { level: 3, points: 11.5, before: 200 },
  ].map(({ level, points, before }) =>
    paragraphStyle({
      id: `Heading${level}`,
      name: `heading ${level}`,
      next: 'BodyText',
      pPr: `<w:keepNext/><w:keepLines/><w:numPr><w:ilvl w:val="${level - 1}"/><w:numId w:val="${LISTS.headings}"/></w:numPr><w:spacing w:before="${before}" w:after="120"/><w:outlineLvl w:val="${level - 1}"/>`,
      rPr: `${fonts(latin, heading)}<w:b/><w:color w:val="${INK}"/>${size(points)}`,
    })
  );
  const contents = [1, 2, 3].map((level) =>
    paragraphStyle({
      id: `TOC${level}`,
      name: `toc ${level}`,
      pPr: `<w:tabs><w:tab w:val="left" w:pos="${420 * level + 210 * (level - 1)}"/><w:tab w:val="right" w:leader="dot" w:pos="${TEXT_WIDTH}"/></w:tabs><w:spacing w:before="${level === 1 ? 80 : 0}" w:after="40"/><w:ind w:left="${420 * (level - 1)}"/>`,
    })
  );
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="${LINE}"/>`;
  return `${HEAD}<w:styles ${NAMESPACES}><w:docDefaults><w:rPrDefault><w:rPr>${fonts(latin, body)}${size(10.5)}<w:lang w:val="${language === 'zh-CN' ? 'en-US' : language}" w:eastAsia="zh-CN" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>${[
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>`,
    `<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>`,
    `<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>`,
    `<w:style w:type="table" w:styleId="ManualTable"><w:name w:val="Manual Table"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>`,
    ...headings,
    ...contents,
    paragraphStyle({ id: 'BodyText', name: 'Body Text', pPr: '<w:spacing w:after="120"/>' }),
    paragraphStyle({ id: 'ListNumber', name: 'List Number', pPr: '<w:spacing w:after="60"/>' }),
    paragraphStyle({ id: 'ListBullet', name: 'List Bullet', pPr: '<w:spacing w:after="60"/>' }),
    paragraphStyle({ id: 'Note', name: 'Manual Note', next: 'BodyText', pPr: box('2F5597', 'EEF3FA') }),
    paragraphStyle({ id: 'Warning', name: 'Manual Warning', next: 'BodyText', pPr: box('C00000', 'FDF1EF') }),
    paragraphStyle({
      id: 'Caption',
      name: 'caption',
      next: 'BodyText',
      pPr: '<w:spacing w:before="120" w:after="80"/><w:jc w:val="center"/>',
      rPr: `${fonts(latin, heading)}${size(9.5)}`,
    }),
    paragraphStyle({
      id: 'Picture',
      name: 'Manual Picture',
      next: 'Caption',
      pPr: '<w:keepNext/><w:spacing w:before="120"/><w:jc w:val="center"/>',
    }),
    paragraphStyle({
      id: 'TableHead',
      name: 'Table Head',
      pPr: '<w:keepNext/><w:spacing w:line="260" w:lineRule="auto"/>',
      rPr: `${fonts(latin, heading)}<w:b/>${size(9.5)}`,
    }),
    paragraphStyle({
      id: 'TableText',
      name: 'Table Text',
      pPr: '<w:spacing w:line="260" w:lineRule="auto"/>',
      rPr: size(9.5),
    }),
    paragraphStyle({
      id: 'Title',
      name: 'Title',
      pPr: '<w:spacing w:before="3600" w:after="240"/>',
      rPr: `${fonts(latin, heading)}<w:b/><w:color w:val="${INK}"/>${size(30)}`,
    }),
    paragraphStyle({
      id: 'Subtitle',
      name: 'Subtitle',
      pPr: '<w:spacing w:after="1200"/>',
      rPr: `${fonts(latin, heading)}<w:color w:val="595959"/>${size(20)}`,
    }),
    paragraphStyle({ id: 'CoverText', name: 'Cover Text', pPr: '<w:spacing w:after="80"/>', rPr: size(12) }),
    paragraphStyle({
      id: 'FrontHeading',
      name: 'Front Heading',
      next: 'BodyText',
      pPr: '<w:keepNext/><w:pageBreakBefore/><w:spacing w:after="200"/>',
      rPr: `${fonts(latin, heading)}<w:b/><w:color w:val="${INK}"/>${size(16)}`,
    }),
    paragraphStyle({
      id: 'Guide',
      name: guide,
      next: 'BodyText',
      pPr: '<w:pBdr><w:top w:val="dashed" w:sz="4" w:space="4" w:color="7F7F7F"/><w:left w:val="dashed" w:sz="4" w:space="4" w:color="7F7F7F"/><w:bottom w:val="dashed" w:sz="4" w:space="4" w:color="7F7F7F"/><w:right w:val="dashed" w:sz="4" w:space="4" w:color="7F7F7F"/></w:pBdr><w:spacing w:before="80" w:after="120"/><w:ind w:left="100" w:right="100"/>',
      rPr: `<w:color w:val="7F7F7F"/>${size(9.5)}`,
    }),
    paragraphStyle({
      id: 'Header',
      name: 'header',
      pPr: `<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="${LINE}"/></w:pBdr>`,
      rPr: `<w:color w:val="595959"/>${size(9)}`,
    }),
    paragraphStyle({
      id: 'Footer',
      name: 'footer',
      pPr: '<w:jc w:val="center"/>',
      rPr: `<w:color w:val="595959"/>${size(9)}`,
    }),
  ].join('')}</w:styles>`;
}

/** `groups`: how many groups of steps there are, each counted from 1. */
export function numberingXml(groups: number): string {
  const level = (at: number, format: string, text: string, left: number, hanging: number, more = '') =>
    `<w:lvl w:ilvl="${at}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>${more}<w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${left}" w:hanging="${hanging}"/></w:pPr></w:lvl>`;
  const lists: Record<number, string[]> = {
    [LISTS.headings]: ['%1', '%1.%2', '%1.%2.%3'].map((text, at) =>
      level(at, 'decimal', text, [567, 709, 851][at], [567, 709, 851][at], `<w:pStyle w:val="Heading${at + 1}"/>`)
    ),
    [LISTS.steps]: [
      ['decimal', '%1.'],
      ['lowerLetter', '%2)'],
      ['lowerRoman', '%3.'],
    ].map(([format, text], at) => level(at, format, text, 420 * (at + 1), 420)),
    [LISTS.points]: ['•', '–', '▪'].map((text, at) => level(at, 'bullet', text, 420 * (at + 1), 420)),
  };
  const ids = Object.keys(lists);
  const abstracts = ids.map(
    (id) =>
      `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="multilevel"/>${lists[Number(id)].join('')}</w:abstractNum>`
  );
  const nums = ids.map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`);
  const steps = Array.from(
    { length: groups },
    (_, at) =>
      `<w:num w:numId="${stepsOf(at + 1)}"><w:abstractNumId w:val="${LISTS.steps}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`
  );
  return `${HEAD}<w:numbering ${NAMESPACES}>${abstracts.join('')}${nums.join('')}${steps.join('')}</w:numbering>`;
}

export const headerXml = ({ blanks, title }: TemplateText): string =>
  `${HEAD}<w:hdr ${NAMESPACES}><w:p><w:pPr><w:pStyle w:val="Header"/></w:pPr><w:r><w:t xml:space="preserve">${xmlText(`${blanks.product} ${title}`)}</w:t></w:r></w:p></w:hdr>`;

export const footerXml = (): string =>
  `${HEAD}<w:ftr ${NAMESPACES}><w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr>${fieldXml('', 'PAGE', '<w:t>1</w:t>')}<w:r><w:t xml:space="preserve"> / </w:t></w:r>${fieldXml('', 'NUMPAGES', '<w:t>1</w:t>')}</w:p></w:ftr>`;
