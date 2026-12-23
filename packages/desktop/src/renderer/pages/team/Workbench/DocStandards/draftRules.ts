/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TFunction } from 'i18next';
import type {
  DocSampleCaption,
  DocSampleFacts,
  DocSamplePart,
  DocSampleSection,
  DocStandardKind,
} from '@/common/types/todo/docStandards';

const K = 'settings.docStandards.draft';

const caption = (t: TFunction, what: 'table' | 'figure', facts: DocSampleCaption | null): string =>
  facts
    ? t(`${K}.caption.${what}`, {
        style: facts.style || 'Normal',
        label: facts.label.trim(),
      })
    : t(`${K}.caption.none.${what}`);

const partLine = (t: TFunction, which: 'header' | 'footer', part: DocSamplePart | null): string => {
  if (!part) return t(`${K}.part.none.${which}`);
  const extras = [
    part.fields.length ? t(`${K}.part.fields`, { fields: part.fields.join(', ') }) : null,
    part.pictures ? t(`${K}.part.pictures`, { count: part.pictures }) : null,
  ].filter(Boolean);
  return t(`${K}.part.${which}`, {
    texts: part.texts.join(' | ') || t(`${K}.part.noText`),
    extras: extras.length ? `${t(`${K}.separator`)}${extras.join(t(`${K}.separator`))}` : '',
  });
};

const sectionLine = (t: TFunction, section: DocSampleSection): string => {
  const indent = '  '.repeat(section.level - 1);
  const title = section.number ? `${section.number} ${section.title}` : section.title;
  const tables = section.tables.map((table) =>
    table.caption
      ? t(`${K}.section.table`, { caption: table.caption.replace(/[:：]\s*$/, ''), columns: table.columns.join(' | ') })
      : t(`${K}.section.tableNoCaption`, { columns: table.columns.join(' | ') })
  );
  const extras = [
    tables.length ? t(`${K}.section.tables`, { tables: tables.join(t(`${K}.listSeparator`)) }) : null,
    section.figures ? t(`${K}.section.figures`, { count: section.figures }) : null,
  ].filter(Boolean);
  return `${indent}- ${title}${extras.length ? ` — ${extras.join(t(`${K}.separator`))}` : ''}`;
};

/**
 * Draft rules from what a sample document shows and the format choices have no place for: page,
 * styles and numbering, header and footer, front matter and the chapters with their tables. The
 * user reads and edits it before saving; the documentation expert follows the saved text.
 */
export function formatDocDraft(t: TFunction, kind: DocStandardKind, facts: DocSampleFacts): string {
  const lines: string[] = [t(`${K}.title`, { kind: t(`settings.docStandards.kinds.${kind}`), file: facts.file }), ''];

  lines.push(`## ${t(`${K}.sections.page`)}`);
  if (facts.page) {
    const { margins_mm: margins } = facts.page;
    lines.push(
      t(`${K}.page`, {
        paper: facts.page.paper ?? t(`${K}.customPaper`, { width: facts.page.width_mm, height: facts.page.height_mm }),
        orientation: t(facts.page.landscape ? `${K}.landscape` : `${K}.portrait`),
        top: margins.top,
        bottom: margins.bottom,
        left: margins.left,
        right: margins.right,
      })
    );
  } else {
    lines.push(t(`${K}.unknown`));
  }

  lines.push('', `## ${t(`${K}.sections.text`)}`);
  if (facts.body) lines.push(t(`${K}.body`, { style: facts.body.style }));
  for (const heading of facts.headings) {
    lines.push(
      t(`${K}.heading`, {
        level: heading.level,
        style: heading.style,
        numbering: heading.numbering ? t(`${K}.numbered`, { example: heading.numbering }) : t(`${K}.notNumbered`),
      })
    );
  }
  if (facts.headings.some((heading) => heading.numbering)) lines.push(t(`${K}.headingNumbers`));

  lines.push('', `## ${t(`${K}.sections.captions`)}`);
  lines.push(caption(t, 'table', facts.captions.table), caption(t, 'figure', facts.captions.figure));
  if (facts.captions.table || facts.captions.figure) lines.push(t(`${K}.caption.auto`));

  const tables = facts.tables;
  lines.push('', `## ${t(`${K}.sections.tables`)}`);
  if (tables.count === 0) {
    lines.push(t(`${K}.table.none`));
  } else {
    lines.push(t(`${K}.table.count`, { count: tables.count }));
  }

  lines.push('', `## ${t(`${K}.sections.pages`)}`);
  lines.push(partLine(t, 'header', facts.header), partLine(t, 'footer', facts.footer), t(`${K}.part.keep`));

  lines.push('', `## ${t(`${K}.sections.front`)}`);
  if (facts.front.cover.length) lines.push(t(`${K}.front.cover`, { lines: facts.front.cover.join(' / ') }));
  if (facts.front.revision_columns) {
    lines.push(t(`${K}.front.revision`, { columns: facts.front.revision_columns.join(' | ') }));
  }
  lines.push(
    facts.front.toc
      ? facts.front.toc_title
        ? t(`${K}.front.toc`, { title: facts.front.toc_title })
        : t(`${K}.front.tocUntitled`)
      : t(`${K}.front.noToc`)
  );

  lines.push('', `## ${t(`${K}.sections.chapters`)}`, t(`${K}.chaptersIntro`));
  for (const section of facts.outline) lines.push(sectionLine(t, section));
  if (facts.outline_truncated) lines.push(t(`${K}.truncated`, { count: facts.outline.length }));

  return `${lines.join('\n')}\n`;
}
