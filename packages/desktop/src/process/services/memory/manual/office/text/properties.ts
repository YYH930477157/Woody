/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** Changing the properties of paragraphs, runs and tables, with every child where Word expects it. */

import { elementChildren, firstChild, parseXml, W_NS } from '@process/services/todo/docSample';
import { XMLSerializer } from '@xmldom/xmldom';

/** Children of property elements in the order Word requires; only what stands near ours matters. */
const ORDER: Record<string, readonly string[]> = {
  rPr: (
    'rStyle rFonts b bCs i iCs caps smallCaps strike dstrike outline shadow emboss imprint noProof snapToGrid vanish ' +
    'webHidden color spacing w kern position sz szCs highlight u effect bdr shd fitText vertAlign rtl cs em lang ' +
    'eastAsianLayout specVanish oMath'
  ).split(' '),
  pPr: (
    'pStyle keepNext keepLines pageBreakBefore framePr widowControl numPr suppressLineNumbers pBdr shd tabs ' +
    'suppressAutoHyphens kinsoku wordWrap overflowPunct topLinePunct autoSpaceDE autoSpaceDN bidi adjustRightInd ' +
    'snapToGrid spacing ind contextualSpacing mirrorIndents suppressOverlap jc textDirection textAlignment ' +
    'textboxTightWrap outlineLvl divId cnfStyle rPr sectPr pPrChange'
  ).split(' '),
  tcPr: 'cnfStyle tcW gridSpan hMerge vMerge tcBorders shd noWrap tcMar textDirection tcFitText vAlign hideMark'.split(
    ' '
  ),
  trPr: (
    'cnfStyle divId gridBefore gridAfter wBefore wAfter cantSplit trHeight tblHeader tblCellSpacing jc hidden ins del ' +
    'trPrChange'
  ).split(' '),
  tblPr: (
    'tblStyle tblpPr tblOverlap bidiVisual tblStyleRowBandSize tblStyleColBandSize tblW jc tblCellSpacing tblInd ' +
    'tblBorders shd tblLayout tblCellMar tblLook tblCaption tblDescription'
  ).split(' '),
};

export const create = (near: Element, name: string): Element => near.ownerDocument.createElementNS(W_NS, `w:${name}`);
export const set = (el: Element, name: string, value: string): void => el.setAttributeNS(W_NS, `w:${name}`, value);

/** The child `name` of a properties element, made in its place when it is not there. */
export function childOf(properties: Element, name: string): Element {
  const found = firstChild(properties, name);
  if (found) return found;
  const order = ORDER[properties.localName];
  const after = elementChildren(properties).find((el) => order.indexOf(el.localName) > order.indexOf(name)) ?? null;
  return properties.insertBefore(create(properties, name), after);
}

/** The properties element of a paragraph, run, cell or table: always its first child. */
export const propertiesOf = (el: Element, name: string): Element =>
  firstChild(el, name) ?? el.insertBefore(create(el, name), el.firstChild);

export const drop = (properties: Element, name: string): void => {
  const found = firstChild(properties, name);
  if (found) properties.removeChild(found);
};

/** Elements read from XML that uses the `w:` prefix. */
export const elementsIn = (xml: string): Element[] =>
  Array.from(parseXml(`<root xmlns:w="${W_NS}">${xml}</root>`).documentElement.childNodes) as Element[];

/** Changes properties given as XML; an empty text starts from none. */
export function edited(xml: string, name: 'pPr' | 'rPr', change: (properties: Element) => void): string {
  const [properties] = elementsIn(xml || `<w:${name}/>`);
  change(properties);
  return new XMLSerializer().serializeToString(properties);
}

/**
 * A field made of runs, all in the same format: Word gives the text it counts later the format of
 * the field, which a simple field does not have.
 */
export function fieldXml(rPr: string, instruction: string, result: string): string {
  const run = (xml: string) => `<w:r>${rPr}${xml}</w:r>`;
  const mark = (type: string) => run(`<w:fldChar w:fldCharType="${type}"/>`);
  const code = run(`<w:instrText xml:space="preserve"> ${instruction} </w:instrText>`);
  return `${mark('begin')}${code}${mark('separate')}${run(result)}${mark('end')}`;
}

/** Switches a mark such as bold on. */
export const marked = (rPr: string, ...names: ('b' | 'i')[]): string =>
  names.length === 0
    ? rPr
    : edited(rPr, 'rPr', (properties) => {
        for (const name of names) childOf(properties, name).removeAttributeNS(W_NS, 'val');
      });
