/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ManualBlock, ManualRunText } from '@/common/types/todo/manualRun';
import { isShort } from '../Rows';
import styles from './Paper.module.css';

const Runs = ({ runs }: { runs: ManualRunText[] }) => (
  <>
    {runs.map(({ text, bold, italic }, index) => {
      const words = italic ? <em>{text}</em> : text;
      // oxlint-disable-next-line react/no-array-index-key -- the runs of a paragraph never change places
      return <React.Fragment key={index}>{bold ? <strong>{words}</strong> : words}</React.Fragment>;
    })}
  </>
);

function Block({ block }: { block: ManualBlock }) {
  const { t } = useTranslation();
  switch (block.kind) {
    case 'heading':
      return block.level <= 2 ? <h4>{block.text}</h4> : <h5>{block.text}</h5>;
    case 'table':
      return (
        <div className={styles.scroll}>
          {block.caption && <p className={styles.caption}>{block.caption}</p>}
          <table>
            <thead>
              <tr>
                {block.columns.map((column, index) => (
                  // oxlint-disable-next-line react/no-array-index-key -- two columns can have the same name
                  <th key={index} data-short={isShort(column)}>
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, at) => (
                // oxlint-disable-next-line react/no-array-index-key -- the rows of a written table stay as they are
                <tr key={at}>
                  {row.map((cell, index) => (
                    // oxlint-disable-next-line react/no-array-index-key -- the cells of a row stay as they are
                    <td key={index} data-short={isShort(cell)}>
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'picture':
      return <div className={styles.picture}>{t('manualApp.work.picture', { caption: block.caption })}</div>;
    case 'item':
      return (
        <p className={styles.item} style={{ paddingInlineStart: (block.level ?? 0) * 20 }}>
          <i>{block.mark ?? '•'}</i>
          <span>
            <Runs runs={block.runs} />
          </span>
        </p>
      );
    default:
      return (
        <p className={block.kind === 'note' ? styles.note : undefined}>
          <Runs runs={block.runs} />
        </p>
      );
  }
}

/** A chapter as it stands on paper. */
export default function Paper({
  title,
  blocks,
  ticked = 0,
  newest = null,
  waiting = false,
  remarks = [],
}: {
  title: string;
  blocks: ManualBlock[];
  /** So many of the pieces have been read again and agreed with. */
  ticked?: number;
  /** The piece being written at the moment. */
  newest?: number | null;
  /** The chapter is being written, and there is nothing of it yet. */
  waiting?: boolean;
  /** What the second reader found. */
  remarks?: string[];
}) {
  const last = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (newest !== null) last.current?.scrollIntoView({ block: 'nearest' });
  }, [newest]);
  return (
    <div className={styles.page} data-testid='paper'>
      <h3>{title}</h3>
      {remarks.length > 0 && (
        <ul className={styles.remarks}>
          {remarks.map((remark) => (
            <li key={remark}>{remark}</li>
          ))}
        </ul>
      )}
      {blocks.map((block, index) => (
        <div
          // oxlint-disable-next-line react/no-array-index-key -- a piece is known by its place in the chapter
          key={index}
          ref={index === newest ? last : undefined}
          className={`${styles.block} ${index === newest ? styles.in : ''}`}
        >
          {index < ticked && (
            <svg className={styles.tick} viewBox='0 0 24 24' aria-hidden='true'>
              <path d='m4 13 5 6L20 5' />
            </svg>
          )}
          <Block block={block} />
        </div>
      ))}
      {waiting && blocks.length === 0 && (
        <div className={styles.lines} aria-hidden='true'>
          {['92%', '100%', '74%', '96%', '88%', '52%'].map((width) => (
            <i key={width} style={{ width }} />
          ))}
        </div>
      )}
    </div>
  );
}
