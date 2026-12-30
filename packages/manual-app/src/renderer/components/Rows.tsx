/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import styles from './Rows.module.css';

const CELLS = ' | ';
const SHORT_CHARS = 5;
type Piece = string | string[][];

/** A word that stays on one line; beside a long text it would end up with a character per line. */
export const isShort = (cell: string): boolean => cell.length <= SHORT_CHARS;

/** Lines of cells that follow each other are one table; everything else stays text. */
export function piecesOf(text: string): Piece[] {
  const pieces: Piece[] = [];
  for (const line of text.split('\n')) {
    const last = pieces.at(-1);
    if (line.includes(CELLS)) {
      const cells = line.split(CELLS).map((cell) => cell.trim());
      if (Array.isArray(last)) last.push(cells);
      else pieces.push([cells]);
    } else if (typeof last === 'string') pieces[pieces.length - 1] = `${last}\n${line}`;
    else pieces.push(line);
  }
  return pieces.map((piece) => (Array.isArray(piece) && piece.length === 1 ? piece[0].join(CELLS) : piece));
}

/** What the code told, with its tables as tables. */
export default function Rows({ text }: { text: string }) {
  return (
    <>
      {piecesOf(text).map((piece, at) =>
        typeof piece === 'string' ? (
          // oxlint-disable-next-line react/no-array-index-key -- the text does not change its order
          <strong key={at}>{piece}</strong>
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- see above
          <table key={at} className={styles.table}>
            <thead>
              <tr>
                {piece[0].map((cell, column) => (
                  // oxlint-disable-next-line react/no-array-index-key -- see above
                  <th key={column} data-short={isShort(cell)}>
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {piece.slice(1).map((row, line) => (
                // oxlint-disable-next-line react/no-array-index-key -- see above
                <tr key={line}>
                  {row.map((cell, column) => (
                    // oxlint-disable-next-line react/no-array-index-key -- see above
                    <td key={column} data-short={isShort(cell)}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )
      )}
    </>
  );
}
