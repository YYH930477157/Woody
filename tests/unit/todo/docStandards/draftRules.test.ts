/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import i18next, { type TFunction } from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DocSampleFacts } from '@/common/types/todo/docStandards';
import zhSettings from '@/renderer/services/i18n/locales/zh-CN/settings.json';
import enSettings from '@/renderer/services/i18n/locales/en-US/settings.json';
import { formatDocDraft } from '@/renderer/pages/team/Workbench/DocStandards/draftRules';

let zh: TFunction;
let en: TFunction;
beforeAll(async () => {
  const make = async (lng: string, settings: object) => {
    const instance = i18next.createInstance();
    await instance.init({
      lng,
      resources: { [lng]: { translation: { settings } } },
      interpolation: { escapeValue: false },
    });
    return instance.t.bind(instance) as TFunction;
  };
  zh = await make('zh-CN', zhSettings);
  en = await make('en-US', enSettings);
});

const plain = { latin: 'Arial', east_asian: '宋体', size_pt: 10.5, bold: false, align: null, first_line_chars: null };

const FACTS: DocSampleFacts = {
  file: 'Demo Manual.docx',
  page: {
    paper: 'A4',
    landscape: false,
    width_mm: 210,
    height_mm: 297,
    margins_mm: { top: 11, right: 15, bottom: 8.3, left: 20 },
  },
  body: { ...plain, style: 'Normal', first_line_chars: 2 },
  headings: [
    { ...plain, size_pt: 16, bold: true, level: 1, style: 'heading 1', numbering: '1' },
    { ...plain, east_asian: '黑体', size_pt: 15, bold: true, level: 2, style: 'heading 2', numbering: '1.1' },
  ],
  captions: {
    table: { ...plain, align: 'center', style: '表格', label: 'Table 1 - ', position: 'above' },
    figure: null,
  },
  tables: {
    count: 54,
    header_fill: 'D9D9D9',
    other_fills: ['E6E6E6', 'BFBFBF'],
    unshaded: 28,
    header_bold: true,
    header_align: 'left',
    border_pt: 0.5,
    border_color: '000000',
    full_width: true,
    place: 'left',
    row_height_cm: 0,
    vertical: 'top',
    margin_side_cm: 0.19,
    margin_top_cm: 0,
    rows_split: true,
    cell: plain,
    repeat_header: false,
  },
  header: { texts: ['Title:', 'Demo Manual', 'Rev.:', '1.0'], fields: ['PAGE', 'NUMPAGES'], pictures: 1 },
  footer: null,
  front: {
    cover: ['User Manual', 'Model X1'],
    revision_columns: ['Revision', 'Date', 'Note'],
    toc: true,
    toc_title: 'Content',
  },
  outline: [
    { level: 1, number: '7', title: 'LCD Display', tables: [], figures: 0 },
    {
      level: 2,
      number: '7.2',
      title: 'Display Mode',
      tables: [{ caption: 'default auto scroll display list:', columns: ['Code', 'Format', 'Description'] }],
      figures: 1,
    },
  ],
  outline_truncated: false,
};

describe('draft rules from a sample document', () => {
  it('writes every fact with a translated line, leaving no key or placeholder behind', () => {
    for (const t of [zh, en]) {
      const draft = formatDocDraft(t, 'manual', FACTS);
      expect(draft).not.toMatch(/settings\.docStandards|\{\{/);
    }
  });

  it('leaves fonts, fills and borders to the format choices', () => {
    const draft = formatDocDraft(zh, 'manual', FACTS);
    expect(draft).toContain('- 1 级标题：样式“heading 1”，编号形如 1\n');
    expect(draft).toContain('- 样例里有 54 个表格，格式见上面的选项');
    for (const part of ['Arial', '宋体', '磅', 'D9D9D9', '底色']) expect(draft).not.toContain(part);
  });

  it('says what a caption looks like and that Word numbers it', () => {
    const draft = formatDocDraft(zh, 'manual', FACTS);
    expect(draft).toContain('- 表格标题：样式“表格”，写成“Table 1 - 标题文字”\n');
    expect(draft).toContain('不要手写编号');
  });

  it('lists the chapters indented by level with their tables', () => {
    expect(formatDocDraft(en, 'manual', FACTS)).toContain(
      '  - 7.2 Display Mode — tables: default auto scroll display list (Code | Format | Description), 1 figures'
    );
  });

  it('describes a sample with no page setup, tables or captions without inventing any', () => {
    const empty: DocSampleFacts = {
      ...FACTS,
      page: null,
      body: null,
      headings: [],
      captions: { table: null, figure: null },
      tables: { ...FACTS.tables, count: 0 },
      header: null,
      front: { cover: [], revision_columns: null, toc: false, toc_title: null },
      outline: [],
    };
    const draft = formatDocDraft(zh, 'spec', empty);
    expect(draft).toContain('# 订货规范规范');
    expect(draft).toContain('- 样例里没有表格');
    expect(draft).toContain('- 表格标题：样例里没有找到带编号的表格标题');
    expect(draft).not.toContain('边框');
  });
});
