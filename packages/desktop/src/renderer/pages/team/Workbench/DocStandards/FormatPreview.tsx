/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { NO_FILL, type DocFormat, type DocPartFormat } from '@/common/types/todo/docFormat';

const K = 'settings.docStandards.format.preview';
/** Shown smaller than on paper, so that a heading fits. */
const SCALE = 0.8;

const styleOf = (format: DocPartFormat | undefined, size: number): React.CSSProperties => {
  const pt = (format?.size_pt ?? size) * SCALE;
  return {
    fontFamily:
      [format?.latin, format?.east_asian].flatMap((name) => (name ? [`"${name}"`] : [])).join(', ') || undefined,
    fontSize: `${pt}pt`,
    lineHeight: 1.5,
    fontWeight: format?.bold ? 700 : 400,
    textAlign: format?.align === 'both' ? 'justify' : format?.align,
    textIndent: format?.first_line_chars ? `${format.first_line_chars}em` : undefined,
  };
};

/** A few lines of a document in the chosen format. */
export default function FormatPreview({ format }: { format: DocFormat }) {
  const { t } = useTranslation();
  const { body, heading1, heading2, caption, table, table_header: header, table_cell: cell } = format;
  const border = table?.border_pt ?? 0.5;
  const line =
    border > 0
      ? `${Math.max(1, border)}px solid ${table?.border_color ? `#${table.border_color}` : 'currentColor'}`
      : 'none';
  const boxStyle: React.CSSProperties = {
    border: line,
    padding: `${(table?.margin_top_cm ?? 0) * SCALE}cm ${(table?.margin_side_cm ?? 0.19) * SCALE}cm`,
    height: table?.row_height_cm ? `${table.row_height_cm * SCALE}cm` : undefined,
    verticalAlign: table?.vertical === 'center' ? 'middle' : (table?.vertical ?? 'top'),
  };
  const captionLine = <div style={styleOf(caption, 9)}>{t(`${K}.caption`)}</div>;
  const headerStyle: React.CSSProperties = {
    ...styleOf({ ...cell, align: header?.align, bold: header?.bold }, 9),
    ...boxStyle,
    backgroundColor: header?.fill && header.fill !== NO_FILL ? `#${header.fill}` : undefined,
  };
  const cellStyle: React.CSSProperties = { ...styleOf(cell, 9), ...boxStyle };
  return (
    <div className='w-260px shrink-0 flex flex-col gap-6px' data-testid='doc-format-preview'>
      <div className='text-12px text-t-tertiary'>{t(`${K}.title`)}</div>
      <div className='flex flex-col gap-6px p-12px rd-8px bg-color-white text-color-black border border-solid border-[var(--border-base)] overflow-hidden'>
        <div style={styleOf(heading1, 16)}>{t(`${K}.heading1`)}</div>
        <div style={styleOf(heading2, 14)}>{t(`${K}.heading2`)}</div>
        <div style={styleOf(body, 10.5)}>{t(`${K}.body`)}</div>
        {caption?.table_position !== 'below' && captionLine}
        <table
          className='border-collapse'
          style={{
            width: table?.width === 'auto' ? undefined : '100%',
            marginLeft: table?.place === 'center' || table?.place === 'right' ? 'auto' : undefined,
            marginRight: table?.place === 'center' ? 'auto' : undefined,
          }}
        >
          <thead>
            <tr>
              <th style={headerStyle}>{t(`${K}.code`)}</th>
              <th style={headerStyle}>{t(`${K}.name`)}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={cellStyle}>01</td>
              <td style={cellStyle}>{t(`${K}.value`)}</td>
            </tr>
          </tbody>
        </table>
        {caption?.table_position === 'below' && captionLine}
      </div>
    </div>
  );
}
