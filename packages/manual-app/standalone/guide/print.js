/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Makes the PDF of the user guide from guide.md. Run it again after a change to the text or the pictures:
 *
 *   bunx electron packages/manual-app/standalone/guide/print.js
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow } = require('electron');
const { createElement: h, Children } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const root = path.resolve(__dirname, '../../../..');
const TITLE = ['Woody 手册', '使用手册'];
const TARGET = path.join(__dirname, 'Woody手册使用手册.pdf');
const { version } = require('../../package.json');

const textOf = (children) =>
  Children.toArray(children)
    .map((child) => (typeof child === 'string' ? child : textOf(child.props?.children)))
    .join('');

/** Without a base address for all: links within the guide would lead to a file on this computer. */
const urlOf = (file) => pathToFileURL(path.join(__dirname, file)).href;

/** Whether a PNG is higher than wide. */
const isTall = (file) => {
  const head = fs.readFileSync(path.join(__dirname, file));
  return head.readUInt32BE(20) > head.readUInt32BE(16);
};

/** The guide as HTML; `pageOf` has the pages of its chapters once they are known. */
async function page(pageOf) {
  const [{ default: Markdown }, { default: gfm }] = await Promise.all([import('react-markdown'), import('remark-gfm')]);
  const chapters = [];
  const components = {
    h2: ({ children }) => {
      const id = `chapter-${chapters.push(textOf(children))}`;
      return h('h2', { id }, children);
    },
    img: ({ src, alt }) =>
      h(
        'figure',
        null,
        h('img', { src: urlOf(src), alt, className: isTall(src) ? 'tall' : null }),
        h('figcaption', null, alt)
      ),
    p: ({ node, children }) => {
      if (node.children.every((child) => child.tagName === 'img')) return children;
      return h('p', null, children);
    },
  };
  const body = renderToStaticMarkup(
    h(Markdown, { remarkPlugins: [gfm], components }, fs.readFileSync(path.join(__dirname, 'guide.md'), 'utf8'))
  );
  const date = new Date().toISOString().slice(0, 10);
  const front = [
    h(
      'section',
      { className: 'cover' },
      h('img', { src: pathToFileURL(path.join(root, 'resources/manual-app/app.png')).href, alt: '' }),
      h('h1', null, TITLE[0]),
      h('p', null, TITLE[1]),
      h('small', null, `适用版本 ${version}　${date}`)
    ),
    h(
      'nav',
      { className: 'contents' },
      h('h2', { id: 'contents' }, '目录'),
      h(
        'ol',
        null,
        chapters.map((title, index) =>
          h(
            'li',
            { key: title },
            h('a', { href: `#chapter-${index + 1}` }, title, h('i'), h('b', null, pageOf.get(title) ?? ''))
          )
        )
      )
    ),
  ].map((part) => renderToStaticMarkup(part));
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${TITLE.join('')}</title><link rel="stylesheet" href="${urlOf('guide.css')}"></head><body>${front.join('')}<main>${body}</main></body></html>`;
}

async function print(window, file, pageOf) {
  fs.writeFileSync(file, await page(pageOf), 'utf8');
  await window.loadFile(file);
  await window.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
  return window.webContents.printToPDF({
    preferCSSPageSize: true,
    printBackground: true,
    generateTaggedPDF: true,
    generateDocumentOutline: true,
  });
}

/** The pages the chapters begin on, from the bookmarks of the PDF. */
async function pagesIn(pdf) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const document = await getDocument({ data: new Uint8Array(pdf) }).promise;
  const flat = (entries) => entries.flatMap((entry) => [entry, ...flat(entry.items)]);
  const pages = new Map();
  for (const { title, dest } of flat((await document.getOutline()) ?? [])) {
    const [ref] = typeof dest === 'string' ? await document.getDestination(dest) : dest;
    if (!pages.has(title)) pages.set(title, (await document.getPageIndex(ref)) + 1);
  }
  return { pages, count: document.numPages };
}

app.whenReady().then(async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'guide-'));
  try {
    const window = new BrowserWindow({ show: false });
    const file = path.join(folder, 'guide.html');
    const { pages } = await pagesIn(await print(window, file, new Map()));
    const pdf = await print(window, file, pages);
    const { count } = await pagesIn(pdf);
    if (pdf.includes('file:/')) throw new Error('The guide names files of this computer.');
    fs.writeFileSync(TARGET, pdf);
    console.log(`${path.basename(TARGET)}: ${count} pages, ${Math.round(pdf.length / 1024)} KB`);
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});
