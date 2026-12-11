/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { graphColor } from '@/common/git/graph';
import type { GraphRow } from '@/common/git/graphTypes';

const LANE_WIDTH = 14;
const ROW_HEIGHT = 30;
const HALF_H = ROW_HEIGHT / 2;
const PADDING_X = 8;

const laneX = (lane: number): number => PADDING_X + lane * LANE_WIDTH;
const posY = (y: 0 | 1 | 2): number => (y === 0 ? 0 : y === 1 ? HALF_H : ROW_HEIGHT);

export type CommitGraphCellProps = {
  row: GraphRow;
  isHead?: boolean;
  isMerge?: boolean;
};

/**
 * Smooth SourceGit-style cubic Bezier SVG graph cell for a single commit row.
 */
export const CommitGraphCell: React.FC<CommitGraphCellProps> = ({ row, isHead = false, isMerge = false }) => {
  const width = Math.max(24, PADDING_X * 2 + Math.max(1, row.width) * LANE_WIDTH);
  const cx = laneX(row.lane);
  const nodeStroke = graphColor(row.color, 0.65, 0.72);

  return (
    <svg width={width} height={ROW_HEIGHT} className='shrink-0 block' aria-hidden='true'>
      {row.edges.map((edge, idx) => {
        const x1 = laneX(edge.fromLane);
        const y1 = posY(edge.fromY);
        const x2 = laneX(edge.toLane);
        const y2 = posY(edge.toY);
        const stroke = graphColor(edge.color, 0.65, 0.72);
        const d =
          x1 === x2
            ? `M ${x1} ${y1} L ${x2} ${y2}`
            : `M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`;
        return (
          <path
            key={idx}
            d={d}
            fill='none'
            stroke={stroke}
            strokeWidth={1.8}
            strokeDasharray={edge.dashed ? '3 2' : undefined}
          />
        );
      })}
      {isHead ? (
        <>
          <circle cx={cx} cy={HALF_H} r={5.5} fill='var(--bg-1)' stroke={nodeStroke} strokeWidth={2.2} />
          <circle cx={cx} cy={HALF_H} r={2.2} fill={nodeStroke} />
        </>
      ) : isMerge ? (
        <circle cx={cx} cy={HALF_H} r={4.5} fill='var(--bg-1)' stroke={nodeStroke} strokeWidth={2} />
      ) : (
        <circle cx={cx} cy={HALF_H} r={3.8} fill={nodeStroke} />
      )}
    </svg>
  );
};

/** Dotted node for the virtual "Working Copy" row anchored above HEAD. */
export const WorkingCopyGraphCell: React.FC = () => (
  <svg width={24} height={ROW_HEIGHT} className='shrink-0 block' aria-hidden='true'>
    <line
      x1={PADDING_X}
      y1={HALF_H + 5}
      x2={PADDING_X}
      y2={ROW_HEIGHT}
      stroke='rgb(var(--warning-6))'
      strokeWidth={1.8}
      strokeDasharray='2 2'
    />
    <circle
      cx={PADDING_X}
      cy={HALF_H}
      r={4.5}
      fill='var(--bg-1)'
      stroke='rgb(var(--warning-6))'
      strokeWidth={1.8}
      strokeDasharray='2 1.5'
    />
  </svg>
);
