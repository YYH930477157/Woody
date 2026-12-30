/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDocStandardsStore } from '@process/services/todo/docStandards';
import { exportStandards, importStandards } from '@process/services/todo/docStandards/exchange';

let root: string;
let file: string;
const storeIn = (name: string) => createDocStandardsStore(path.join(root, name));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-exchange-'));
  file = path.join(root, 'standards.json');
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const chapter = { title: 'Events', level: 1, nth: 0, source: 'generated' as const };
const guide = { id: 'own-1', name: 'Prepayment', words: ['credit'], text: 'How credit is loaded' };

/** Standards with everything in them. */
async function makeFull() {
  const store = storeIn('mine');
  store.save({ rules: { manual: '- Captions above' }, code_guide: 'Events: the enum' });
  const template = path.join(root, 'Company.docx');
  fs.writeFileSync(template, 'PK template');
  await store.setTemplate('manual', template);
  store.saveChapters([chapter]);
  store.saveGuide(guide);
  await exportStandards(store, file);
}
const change = (over: object) =>
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...over }));

describe('standards handed to a colleague', () => {
  it('arrive with the template, the chapters and the checklists', async () => {
    await makeFull();
    const { standards, code_guide } = await importStandards(storeIn('other'), file);

    const { rules, template, chapters, guides } = standards.manual;
    expect({ rules, code_guide, chapters }).toEqual({
      rules: '- Captions above',
      code_guide: 'Events: the enum',
      chapters: [chapter],
    });
    expect(guides).toMatchObject([guide]);
    expect(template?.name).toBe('Company.docx');
    expect(fs.readFileSync(template!.path, 'utf8')).toBe('PK template');
  });

  it('take the place of the own ones, also where they have nothing', async () => {
    await makeFull();
    const empty = path.join(root, 'empty.json');
    await exportStandards(storeIn('empty'), empty);
    const { standards } = await importStandards(storeIn('mine'), empty);

    expect(standards.manual).toMatchObject({ rules: '', template: null });
    expect(standards.manual.guides ?? []).toEqual([]);
  });

  it.each([
    ['another file', () => fs.writeFileSync(file, '{"kind": "something else"}')],
    ['no JSON', () => fs.writeFileSync(file, 'PK')],
    ['a template that is no Word file', () => change({ template: { name: 'a.docx', content: 'TVo=' } })],
  ])('change nothing when the file is %s', async (_name, spoil) => {
    await makeFull();
    spoil();

    await expect(importStandards(storeIn('mine'), file)).rejects.toThrow('docStandards.exchangeFile');
    expect(storeIn('mine').get().standards.manual.rules).toBe('- Captions above');
  });

  it('cannot put the template anywhere else by its name', async () => {
    await makeFull();
    change({ template: { name: '..\\..\\outside.exe', content: Buffer.from('PK x').toString('base64') } });
    const { standards } = await importStandards(storeIn('other'), file);

    expect(standards.manual.template!.name).toBe('outside.docx');
    expect(path.relative(path.join(root, 'other'), standards.manual.template!.path)).not.toMatch(/^\.\./);
  });
});
