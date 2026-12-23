/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Checkbox, Select } from '@arco-design/web-react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  CELL_VERTICALS,
  DOC_ALIGNS,
  DOC_FORMAT_FIELDS,
  DOC_FORMAT_PARTS,
  DOC_POSITIONS,
  isFormatValue,
  NO_FILL,
  TABLE_PLACES,
  TABLE_WIDTHS,
  type DocFormat,
  type DocFormatField,
  type DocFormatPart,
  type DocPartFormat,
} from '@/common/types/todo/docFormat';
import FormatPreview from './FormatPreview';

const K = 'settings.docStandards.format';

type Value = string | number;

const FONTS: Record<'latin' | 'east_asian', readonly string[]> = {
  latin: ['Arial', 'Calibri', 'Cambria', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Verdana'],
  east_asian: ['宋体', '黑体', '微软雅黑', '等线', '仿宋', '楷体'],
};
/** Sizes with a name of their own in Chinese Word, and the usual ones between them. */
const NAMED_SIZES = [22, 18, 16, 15, 14, 12, 10.5, 9, 7.5];
const SIZES = [22, 18, 16, 15, 14, 12, 11, 10.5, 10, 9, 8, 7.5];
const FILLS = [NO_FILL, 'F2F2F2', 'D9D9D9', 'BFBFBF', 'DEEAF6', 'E2EFD9', 'FFF2CC'];
const CHOICES: Partial<Record<DocFormatField, readonly Value[]>> = {
  ...FONTS,
  size_pt: SIZES,
  align: DOC_ALIGNS,
  first_line_chars: [0, 2],
  table_position: DOC_POSITIONS,
  figure_position: DOC_POSITIONS,
  fill: FILLS,
  width: TABLE_WIDTHS,
  place: TABLE_PLACES,
  border_pt: [0, 0.5, 0.75, 1, 1.5],
  border_color: ['000000', '7F7F7F', 'BFBFBF'],
  row_height_cm: [0, 0.5, 0.6, 0.7, 0.8, 1],
  vertical: CELL_VERTICALS,
  margin_side_cm: [0, 0.1, 0.19, 0.25, 0.3, 0.4],
  margin_top_cm: [0, 0.05, 0.1, 0.15, 0.2],
};
const WIDTHS: Partial<Record<DocFormatField, string>> = {
  latin: '!w-150px',
  east_asian: '!w-120px',
  size_pt: '!w-138px',
  align: '!w-150px',
  first_line_chars: '!w-120px',
  fill: '!w-150px',
  width: '!w-120px',
  row_height_cm: '!w-138px',
};
/** Values a user may type when they are not in the list. */
const OPEN_FIELDS: readonly DocFormatField[] = ['latin', 'east_asian', 'fill', 'border_color'];
const COLORS: readonly DocFormatField[] = ['fill', 'border_color'];
const SWITCHES: readonly DocFormatField[] = ['bold', 'repeat_header', 'rows_split'];
/** Values that a summary leaves out: what a reader expects anyway. */
const USUAL: Partial<Record<DocFormatField, Value | boolean>> = {
  bold: false,
  first_line_chars: 0,
  place: 'left',
  border_color: '000000',
  row_height_cm: 0,
  vertical: 'top',
  margin_side_cm: 0.19,
  margin_top_cm: 0,
  rows_split: true,
  repeat_header: false,
};
/** Values that say nothing without the name of what they are. */
const NAMED: readonly DocFormatField[] = [
  'fill',
  'place',
  'border_pt',
  'border_color',
  'row_height_cm',
  'vertical',
  'margin_side_cm',
  'margin_top_cm',
  'table_position',
  'figure_position',
];

const HEADING: DocPartFormat = { latin: 'Arial', east_asian: '黑体', align: 'left', bold: true };
/** What a newly ticked part starts with when there is no template to take it from. */
const STARTS: Record<DocFormatPart, DocPartFormat> = {
  body: { latin: 'Arial', east_asian: '宋体', size_pt: 10.5, align: 'both', first_line_chars: 0 },
  heading1: { ...HEADING, size_pt: 16 },
  heading2: { ...HEADING, size_pt: 14 },
  heading3: { ...HEADING, size_pt: 12 },
  caption: {
    latin: 'Arial',
    east_asian: '宋体',
    size_pt: 9,
    align: 'center',
    bold: false,
    table_position: 'above',
    figure_position: 'below',
  },
  table: {
    width: 'full',
    place: 'center',
    border_pt: 0.5,
    border_color: '000000',
    row_height_cm: 0,
    vertical: 'center',
    margin_side_cm: 0.19,
    margin_top_cm: 0,
    repeat_header: true,
    rows_split: false,
  },
  table_header: { fill: 'D9D9D9', align: 'center', bold: true },
  table_cell: { latin: 'Arial', east_asian: '宋体', size_pt: 9, align: 'left' },
};

/** A value as the lists and the summaries show it. */
function valueText(t: TFunction, field: DocFormatField, value: Value | boolean): string {
  switch (field) {
    case 'size_pt':
      return NAMED_SIZES.includes(Number(value))
        ? t(`${K}.sizes.s${String(value).replace('.', '_')}`)
        : t(`${K}.points`, { pt: value });
    case 'bold':
    case 'repeat_header':
    case 'rows_split':
      return t(`${K}.${field}.${value ? 'on' : 'off'}`);
    case 'width':
      return t(`${K}.width.${value}`);
    case 'place':
      return t(`${K}.align.${value}`);
    case 'vertical':
      return t(`${K}.vertical.${value}`);
    case 'border_color':
      return t(`${K}.colors.c${value}`, { defaultValue: `#${value}` });
    case 'row_height_cm':
      return value === 0 ? t(`${K}.autoHeight`) : t(`${K}.atLeast`, { cm: value });
    case 'margin_side_cm':
    case 'margin_top_cm':
      return t(`${K}.cm`, { cm: value });
    case 'align':
      return t(`${K}.align.${value}`);
    case 'first_line_chars':
      return value === 0 ? t(`${K}.noIndent`) : t(`${K}.indentChars`, { chars: value });
    case 'table_position':
    case 'figure_position':
      return t(`${K}.position.${value}`);
    case 'fill':
      return FILLS.includes(String(value)) ? t(`${K}.fills.c${value}`) : `#${value}`;
    case 'border_pt':
      return value === 0 ? t(`${K}.noBorder`) : t(`${K}.points`, { pt: value });
    default:
      return String(value);
  }
}

/** "Arial / 宋体, 10.5 pt, bold": what a part looks like, in one line. */
export function partSummary(t: TFunction, part: DocFormatPart, format: DocPartFormat | undefined): string {
  if (!format) return '';
  const fonts = [...new Set([format.latin, format.east_asian].filter(Boolean))].join(' / ');
  const rest = DOC_FORMAT_FIELDS[part].flatMap((field) => {
    const value = format[field];
    if (field === 'latin' || field === 'east_asian' || value === undefined || value === USUAL[field]) return [];
    const text = valueText(t, field, value);
    return [NAMED.includes(field) ? t(`${K}.named`, { name: t(`${K}.field.${field}`), value: text }) : text];
  });
  return [fonts, ...rest].filter(Boolean).join(t(`${K}.separator`));
}

function Field({
  part,
  field,
  value,
  onChange,
}: {
  part: DocFormatPart;
  field: DocFormatField;
  value: Value | boolean | undefined;
  onChange: (value: Value | boolean | undefined) => void;
}) {
  const { t } = useTranslation();
  const testId = `doc-format-${part}-${field}`;
  if (SWITCHES.includes(field)) {
    return (
      <Checkbox checked={value === true} onChange={onChange} data-testid={testId}>
        <span className='text-12px'>{t(`${K}.${field}.on`)}</span>
      </Checkbox>
    );
  }
  const choices = CHOICES[field] ?? [];
  const all = value === undefined || choices.includes(value as Value) ? choices : [value as Value, ...choices];
  const label = t(`${K}.field.${field}`);
  const open = OPEN_FIELDS.includes(field);
  return (
    // Not a label element: it would hand the click on and close the list again.
    <div className='flex items-center gap-4px text-12px text-t-tertiary'>
      {label}
      <Select
        size='mini'
        className={WIDTHS[field] ?? '!w-104px'}
        value={value as Value | undefined}
        placeholder={t(`${K}.asTemplate`)}
        allowClear
        showSearch={open}
        allowCreate={open}
        aria-label={`${t(`${K}.part.${part}`)} ${label}`}
        data-testid={testId}
        options={all.map((entry) => ({ value: entry, label: valueText(t, field, entry) }))}
        renderFormat={(option, shown) => option?.children ?? valueText(t, field, shown as unknown as Value)}
        onChange={(next: Value | undefined) => {
          const isTyped = COLORS.includes(field) && next !== undefined && next !== NO_FILL;
          const tidy = isTyped ? String(next).replace(/^#/, '').toUpperCase() : next;
          if (tidy === undefined || isFormatValue(field, tidy)) onChange(tidy);
        }}
      />
    </div>
  );
}

/**
 * Fonts, headings, captions and tables as choices: a ticked part has the values chosen here, the
 * others follow the template, whose own values are shown beside them.
 */
export default function FormatOptions({
  format,
  template,
  hasTemplate,
  onChange,
}: {
  format: DocFormat;
  /** What the template has; null while it is read, or when it cannot be. */
  template: DocFormat | null;
  hasTemplate: boolean;
  onChange: (next: DocFormat) => void;
}) {
  const { t } = useTranslation();
  const tick = (part: DocFormatPart, on: boolean) => {
    const { [part]: _dropped, ...others } = format;
    onChange(on ? { ...others, [part]: template?.[part] ?? STARTS[part] } : others);
  };
  const followed = (part: DocFormatPart): string => {
    if (!hasTemplate) return t(`${K}.byExpert`);
    const summary = partSummary(t, part, template?.[part]);
    return summary ? t(`${K}.followsWith`, { summary }) : t(`${K}.follows`);
  };
  return (
    <div className='flex flex-wrap items-start gap-12px'>
      <div className='flex-1 min-w-420px flex flex-col rd-8px bg-fill-1 px-12px py-4px'>
        {DOC_FORMAT_PARTS.map((part) => {
          const chosen = format[part];
          return (
            <div
              key={part}
              className='flex items-start gap-10px py-8px border-0 border-b border-solid border-[var(--border-base)] last:border-b-0'
              data-testid={`doc-format-${part}`}
            >
              <Checkbox
                className='!w-104px shrink-0 leading-24px'
                checked={Boolean(chosen)}
                onChange={(on) => tick(part, on)}
                data-testid={`doc-format-tick-${part}`}
              >
                <span className='text-13px text-t-primary'>{t(`${K}.part.${part}`)}</span>
              </Checkbox>
              {chosen ? (
                <div className='flex-1 min-w-0 flex flex-wrap items-center gap-x-12px gap-y-6px min-h-24px'>
                  {DOC_FORMAT_FIELDS[part].map((field) => (
                    <Field
                      key={field}
                      part={part}
                      field={field}
                      value={chosen[field]}
                      onChange={(value) => onChange({ ...format, [part]: { ...chosen, [field]: value } })}
                    />
                  ))}
                </div>
              ) : (
                <span className='flex-1 min-w-0 text-12px leading-24px text-t-tertiary'>{followed(part)}</span>
              )}
            </div>
          );
        })}
      </div>
      <FormatPreview format={{ ...template, ...format }} />
    </div>
  );
}
