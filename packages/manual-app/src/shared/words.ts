/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Titles and questions as the window shows them. */

/** A chapter without its number: that is the one of the template, and another in a manual of some modules. */
export const chapterName = (label: string): string => label.replace(/^\d+(?:\.\d+)*\.?\s+/, '');

/** The first line of a question, without the remark to the writer that a table answers it best. */
export const questionText = (text: string): string =>
  text
    .split('\n')[0]
    .replace(/\s*[（(](?:表格|(?:as a |a )?table)[）)]\s*$/i, '')
    .trim();
