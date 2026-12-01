/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import type { Options as ReactMarkdownOptions } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';

/**
 * Shared remark plugin set for every markdown surface: GFM tables/strikethrough,
 * `$...$` / `$$...$$` math, and hard line breaks. Kept as a single module-level
 * constant so all renderers stay in sync and React sees a stable reference.
 */
export const MARKDOWN_REMARK_PLUGINS = [remarkGfm, remarkMath, remarkBreaks];

/** Windows drive letters, which URL parsing reads as the protocol of `C:/path`. */
const DRIVE_LETTER_PROTOCOLS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

/**
 * Rehype pipeline for surfaces that render raw HTML embedded in semi-trusted
 * document content (the file preview panel reads arbitrary local/agent-authored
 * markdown). Order is load-bearing:
 *   1. rehype-raw      — parse embedded HTML strings into real HAST nodes
 *   2. rehype-sanitize — drop dangerous nodes/attributes (`<script>`, `<iframe>`,
 *                        `srcdoc`, inline `on*` handlers, `javascript:` URLs)
 *   3. rehype-katex    — runs AFTER sanitize, so KaTeX's own markup is never
 *                        stripped. The default sanitize schema already preserves
 *                        the `language-*` / `math-inline` / `math-display` classes
 *                        that remark-math emits, so formulas still render.
 *
 * Sanitizing before KaTeX (not after) is what lets raw HTML be shown safely while
 * math keeps working — this is the behaviour that must not regress.
 */
export const SANITIZED_HTML_REHYPE_PLUGINS: ReactMarkdownOptions['rehypePlugins'] = [
  rehypeRaw,
  [
    rehypeSanitize,
    {
      ...defaultSchema,
      protocols: {
        ...defaultSchema.protocols,
        // Local images (E:/shot.png) render through LocalImageView, so keep drive-letter sources.
        src: [...(defaultSchema.protocols?.src || []), 'data', 'file', ...DRIVE_LETTER_PROTOCOLS],
        href: [
          ...(defaultSchema.protocols?.href || []),
          'file',
          // Allow Windows drive letter paths (e.g. C:/path) parsed as protocols
          ...DRIVE_LETTER_PROTOCOLS,
        ],
      },
    },
  ],
  rehypeKatex,
];

type HastChild = { type: string; value?: string; children?: HastChild[] };

const KBD_OPEN = /^<kbd>$/i;
const KBD_CLOSE = /^<\/kbd>$/i;
const isRawTag = (node: HastChild | undefined, tag: RegExp): boolean =>
  node?.type === 'raw' && typeof node.value === 'string' && tag.test(node.value.trim());

function liftKbd(node: HastChild): void {
  if (!node.children) return;
  const next: HastChild[] = [];
  for (let index = 0; index < node.children.length; index++) {
    const child = node.children[index];
    if (isRawTag(child, KBD_OPEN)) {
      const close = node.children.findIndex((candidate, at) => at > index && isRawTag(candidate, KBD_CLOSE));
      const inner = close === -1 ? [] : node.children.slice(index + 1, close);
      if (close !== -1 && inner.every((item) => item.type === 'text')) {
        next.push({ type: 'element', tagName: 'kbd', properties: {}, children: inner } as HastChild);
        index = close;
        continue;
      }
    }
    liftKbd(child);
    next.push(child);
  }
  node.children = next;
}

/**
 * Turns `<kbd>Ctrl</kbd>` written in chat into a real key element, and nothing
 * else: every other raw HTML (`Vec<String>`, `<your-api-key>`) stays literal text,
 * as react-markdown shows raw HTML when no HTML parser runs.
 */
export const rehypeKbdOnly = () => (tree: HastChild) => liftKbd(tree);

/**
 * Default rehype pipeline for chat and standard markdown surfaces: model replies
 * are not parsed as HTML (angle-bracket text must survive), only `<kbd>` pairs
 * become elements, then KaTeX.
 */
export const DEFAULT_REHYPE_PLUGINS: ReactMarkdownOptions['rehypePlugins'] = [rehypeKbdOnly, rehypeKatex];

/** Table override shared by the chat and preview renderers: horizontal scroll + collapsed borders. */
export const MarkdownTable = ({ node: _node, ...rest }: Record<string, unknown>) => (
  <div style={{ overflowX: 'auto', maxWidth: '100%' }}>
    <table
      {...(rest as React.TableHTMLAttributes<HTMLTableElement>)}
      style={{
        ...(rest as { style?: React.CSSProperties }).style,
        borderCollapse: 'collapse',
        border: '1px solid var(--bg-3)',
        minWidth: '100%',
      }}
    />
  </div>
);

/** Table-cell override shared by the chat and preview renderers: consistent padding + borders. */
export const MarkdownTd = ({ node: _node, ...rest }: Record<string, unknown>) => (
  <td
    {...(rest as React.TdHTMLAttributes<HTMLTableCellElement>)}
    style={{
      ...(rest as { style?: React.CSSProperties }).style,
      padding: '8px',
      border: '1px solid var(--bg-3)',
      minWidth: '120px',
    }}
  />
);
