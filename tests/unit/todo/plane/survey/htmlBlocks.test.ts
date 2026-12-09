/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest';
import { htmlBlocks, maskBlock, maskHtml, templateCandidates, textLead } from '@process/services/todo/plane/htmlBlocks';

describe('htmlBlocks', () => {
  it('reads headings, paragraphs and list items in order, with their place', () => {
    const blocks = htmlBlocks(
      '<h3>【问题描述】</h3><p>上电后&nbsp;显示&lt;花屏&gt;</p><ul><li><p>步骤一</p></li><li>步骤二</li></ul>'
    );
    expect(blocks.map(({ path, text }) => [path, text])).toEqual([
      ['h3', '【问题描述】'],
      ['p', '上电后 显示<花屏>'],
      ['ul>li>p', '步骤一'],
      ['ul>li', '步骤二'],
    ]);
  });

  it('keeps empty paragraphs and cells, which show where a template is still blank', () => {
    const blocks = htmlBlocks('<h3>原因分析</h3><p></p><p><br></p><table><tr><td>负责人</td><td></td></tr></table>');
    expect(blocks.map(({ path, text }) => [path, text])).toEqual([
      ['h3', '原因分析'],
      ['p', ''],
      ['p', ''],
      ['table>tr>td', '负责人'],
      ['table>tr>td', ''],
    ]);
  });

  it('splits lines at line breaks', () => {
    expect(htmlBlocks('<p>【原因分析】<br>采样电阻焊错<br/>已更换</p>').map((block) => block.text)).toEqual([
      '【原因分析】',
      '采样电阻焊错',
      '已更换',
    ]);
  });

  it('finds the heading in front of content: a bold run, a colon or brackets', () => {
    const [bold, colon, brackets, plain] = htmlBlocks(
      '<p><strong>自测结果：</strong>通过 12 项</p><p>回归版本：V2.3</p><p>【解决方案】改用双字节校验</p><p>只有内容</p>'
    );
    expect(bold).toMatchObject({ text: '自测结果：通过 12 项', lead: '自测结果：', bold: false });
    expect(colon.lead).toBe('回归版本：');
    expect(brackets.lead).toBe('【解决方案】');
    expect(plain.lead).toBeUndefined();
    expect(htmlBlocks('<p><b>整行加粗</b></p>')[0]).toMatchObject({ bold: true, lead: undefined });
    expect(textLead('原因分析：')).toBeUndefined();
  });

  it('numbers table rows and columns, and counts images', () => {
    const blocks = htmlBlocks(
      '<table><thead><tr><th>字段</th><th>内容</th></tr></thead><tbody><tr><td>版本</td><td><p>V1.0 <img src="https://x/a.png"></p></td></tr></tbody></table>'
    );
    expect(blocks.map(({ text, row, col, images }) => [text, row, col, images])).toEqual([
      ['字段', 0, 0, 0],
      ['内容', 0, 1, 0],
      ['版本', 1, 0, 0],
      ['V1.0', 1, 1, 1],
    ]);
  });

  it('ignores scripts, styles and comments', () => {
    expect(
      htmlBlocks('<p>a<!-- note --></p><script>alert(1)</script><style>p{}</style><p>b</p>').map((b) => b.text)
    ).toEqual(['a', 'b']);
  });
});

describe('templateCandidates', () => {
  it('takes short lines and line headings, but not value cells of a table', () => {
    const blocks = htmlBlocks(
      '<p>【原因分析】焊错</p><p><b>自测：</b>通过</p><p>客户甲：要求加急</p>' +
        '<table><tr><th>字段</th><th>内容</th></tr><tr><td>负责人</td><td>张三</td></tr></table>'
    );
    expect(Object.fromEntries(templateCandidates(blocks, 80))).toEqual({
      '【原因分析】焊错': true,
      '【原因分析】': true,
      '自测：通过': true,
      '自测：': true,
      '客户甲：要求加急': true,
      // A plain "word：" in front of content is not evidence of a heading by itself.
      '客户甲：': false,
      字段: true,
      内容: true,
      负责人: true,
    });
  });
});

describe('masking', () => {
  const keep = new Set(['【原因分析】', '自测结果：', '原因分析']);

  it('keeps template text and counts the rest', () => {
    const [heading, lead, content, empty] = htmlBlocks(
      '<h3>原因分析</h3><p>【原因分析】采样电阻焊错</p><p>改用双字节校验</p><p></p>'
    ).map((block) => maskBlock(block, keep));
    expect(heading).toEqual({ path: 'h3', text: '原因分析', hidden: 0 });
    expect(lead).toEqual({ path: 'p', lead: '【原因分析】', hidden: 6 });
    expect(content).toEqual({ path: 'p', hidden: 7 });
    expect(empty).toEqual({ path: 'p', hidden: 0 });
  });

  it('hides text, links, sources and mentions in the HTML but keeps its layout', () => {
    const { html, truncated } = maskHtml(
      '<h3 class="editor-heading" id="x1">原因分析</h3><p class="p"><strong>自测结果：</strong>通过 <a href="https://intranet.test/r/1">报告</a></p>' +
        '<p>【原因分析】采样电阻焊错<img src="https://intranet.test/a.png" alt="现场照片"></p>' +
        '<mention-component entity_identifier="u-1" label="张三" /><table><tr><td colspan="2">值</td></tr></table>',
      keep,
      10_000
    );
    expect(html).toBe(
      '<h3 class="editor-heading">原因分析</h3><p class="p"><strong>自测结果：</strong>[2]<a>[2]</a></p>' +
        '<p>【原因分析】[6]<img></p><mention-component /><table><tr><td colspan="2">[1]</td></tr></table>'
    );
    expect(truncated).toBe(false);
    expect(maskHtml('<p>一二三四五六</p>', keep, 8)).toEqual({ html: '<p>[6]</', truncated: true });
  });
});
