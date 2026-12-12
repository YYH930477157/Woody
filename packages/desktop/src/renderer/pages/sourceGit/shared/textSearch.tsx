/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';

export type TextMatchRange = {
  start: number;
  end: number;
};

export type HighlightClasses = {
  match: string;
  active: string;
};

/** Find all non-overlapping literal occurrences of `query` inside `text`. */
export function findTextMatches(text: string, query: string, caseSensitive: boolean): TextMatchRange[] {
  if (!query || !text) return [];
  const haystack = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: TextMatchRange[] = [];
  let fromIndex = 0;
  while (fromIndex <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, fromIndex);
    if (idx === -1) break;
    matches.push({ start: idx, end: idx + needle.length });
    fromIndex = idx + needle.length;
  }
  return matches;
}

/**
 * Render `text` with `<mark>` spans for every match in `matches`,
 * marking the active global occurrence so callers can highlight and scroll to it.
 */
export function renderHighlightedText(
  text: string,
  matches: readonly TextMatchRange[],
  firstGlobalIndex: number,
  activeGlobalIndex: number,
  classes: HighlightClasses,
  setActiveMatchEl?: (el: HTMLElement | null) => void
): React.ReactNode {
  if (matches.length === 0) return text;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  matches.forEach((range, localIdx) => {
    if (range.start > cursor) {
      parts.push(text.slice(cursor, range.start));
    }
    const globalIdx = firstGlobalIndex + localIdx;
    const isActive = globalIdx === activeGlobalIndex;
    parts.push(
      <mark
        key={`${range.start}-${range.end}`}
        ref={isActive ? setActiveMatchEl : undefined}
        className={isActive ? classes.active : classes.match}
        data-testid={isActive ? 'sourcegit-search-active-match' : 'sourcegit-search-match'}
      >
        {text.slice(range.start, range.end)}
      </mark>
    );
    cursor = range.end;
  });
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return parts;
}
