/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** What the built-in template says in one language. */
export type TemplateText = {
  /** Places the plan fills in, on the cover, in the page headers and in the text. */
  blanks: { product: string; model: string; version: string; date: string; company: string; author: string };
  title: string;
  cover: { model: string; version: string; date: string };
  revision: { title: string; columns: [string, string, string, string]; first: string };
  contents: { title: string; hint: string };
  labels: { table: string; figure: string };
  /** The name of the paragraph style for notes to the writer. */
  guide: string;
  fonts: { latin: string; body: string; heading: string; language: string };
  /**
   * The chapters in the form agents write them, with a source after the headings that are not fixed
   * (`{generated}`, `{by_hand}`) and notes to the writer on lines that start with `%%`.
   */
  body: string;
};
