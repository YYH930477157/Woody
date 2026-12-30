/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { builtinLanguageOf } from '@/common/types/todo/docStandards';
import { createDocStandardsStore, describeDocStandard } from '@process/services/todo/docStandards';

let root: string;
let dir: string;
let clock: number;
const store = () => createDocStandardsStore(dir, () => clock);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'doc-standards-'));
  dir = path.join(root, 'doc-standards');
  clock = Date.UTC(2026, 11, 9);
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const sample = (name: string, content = 'PK fake') => {
  const file = path.join(root, name);
  fs.writeFileSync(file, content);
  return file;
};

describe('the document standards store', () => {
  it('starts empty', () => {
    const data = store().get();
    expect(data.standards).toEqual({ manual: { kind: 'manual', rules: '', template: null, updated_at: 0 } });
    expect(data.code_guide).toBe('');
    expect(data.check_chats).toBe(3);
  });

  it('keeps how many chats check at the same time, and takes no other number', () => {
    expect(store().save({ check_chats: 1 }).check_chats).toBe(1);
    for (const check_chats of [0, 4, 1.5]) expect(store().save({ check_chats }).check_chats).toBe(1);
    expect(store().save({ code_guide: 'x' }).check_chats).toBe(1);
  });

  it('saves the rules and the code guide, each without touching the other', () => {
    const standards = store();
    standards.save({ rules: { manual: '- Tables: header #D9D9D9\r\n- Captions above' } });
    const data = standards.save({ code_guide: 'Event codes: the event enum' });
    expect(data.standards.manual.rules).toBe('- Tables: header #D9D9D9\n- Captions above');
    expect(createDocStandardsStore(dir).get().code_guide).toBe('Event codes: the event enum');
  });

  it('keeps the chapter sources when rules or the template change, and drops what is not one', () => {
    const standards = store();
    const label = { title: 'Events', level: 1, nth: 0, source: 'generated' as const };
    standards.saveChapters([label, { ...label, source: 'fixed' } as never]);
    standards.save({ rules: { manual: '- Captions above' } });
    expect(createDocStandardsStore(dir).get().standards.manual.chapters).toEqual([label]);
  });

  it('keeps the ticked format beside the rules, without what cannot be chosen', () => {
    const standards = store();
    standards.save({ rules: { manual: '- Captions above' } });
    const body = { latin: 'Arial"/><w:x', size_pt: 10.5, colour: 'red' };
    standards.save({ format: { manual: { body, table_header: { fill: 'D9D9D9' }, page: { size: 'A4' } } } as never });
    const { manual } = createDocStandardsStore(dir).get().standards;
    expect(manual.format).toEqual({ body: { size_pt: 10.5 }, table_header: { fill: 'D9D9D9' } });
    expect(manual.rules).toBe('- Captions above');
  });

  it('keeps the language of the built-in template, and refuses one it does not have', () => {
    const standards = store();
    standards.save({ rules: { manual: 'kept' } });
    standards.setBuiltin('en');
    expect(() => standards.setBuiltin('fr' as never)).toThrow();
    expect(createDocStandardsStore(dir).get().standards.manual).toMatchObject({ builtin: 'en', rules: 'kept' });
  });

  it.each([
    [undefined, 'zh-CN', 'zh'],
    [undefined, 'en-US', 'en'],
    ['en', 'zh-CN', 'en'],
  ] as const)(
    'takes the built-in template in the language chosen (%s), else of the app (%s)',
    (chosen, app, language) => {
      expect(builtinLanguageOf(chosen, app)).toBe(language);
    }
  );

  it('refuses rules longer than the limit without changing what was saved', () => {
    const standards = store();
    standards.save({ rules: { manual: 'kept' } });
    expect(() => standards.save({ rules: { manual: 'x'.repeat(30_001) } })).toThrow('docStandards.tooLong');
    expect(() => standards.save({ code_guide: 'x'.repeat(10_001) })).toThrow('docStandards.tooLong');
    expect(standards.get().standards.manual.rules).toBe('kept');
  });

  it('reads a damaged file as empty instead of failing, and can save over it', () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'standards.json'), '{ not json');
    expect(store().get().standards.manual.rules).toBe('');
    expect(store().save({ rules: { manual: 'new' } }).standards.manual.rules).toBe('new');
  });

  it('leaves what an earlier version saved for other documents in the file, without showing it', () => {
    const file = path.join(dir, 'standards.json');
    const spec = { kind: 'spec', rules: 'Item | Options', template: null, updated_at: 5 };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ version: 1, standards: [spec, null], code_guide: '', updated_at: 5 }));
    const standards = store();
    standards.save({ rules: { manual: 'first' } });
    expect(Object.keys(standards.save({ rules: { manual: 'second' } }).standards)).toEqual(['manual']);
    const stored = JSON.parse(fs.readFileSync(file, 'utf8')).standards;
    expect(stored).toEqual([expect.objectContaining({ kind: 'manual', rules: 'second' }), spec]);
  });
});

describe('templates', () => {
  it('copies the picked file into the data folder, so the original may move', async () => {
    const original = sample('公司手册模板.docx', 'template bytes');
    const data = await store().setTemplate('manual', original);
    const template = data.standards.manual.template!;
    expect(template.name).toBe('公司手册模板.docx');
    expect(path.dirname(template.path)).toBe(path.join(dir, 'templates'));
    fs.rmSync(original);
    expect(fs.readFileSync(template.path, 'utf8')).toBe('template bytes');
  });

  it.each([
    ['a file of the wrong type', () => store().setTemplate('manual', sample('sheet.xlsx')), 'templateType'],
    ['a missing file', () => store().setTemplate('manual', path.join(root, 'gone.docx')), 'templateMissing'],
    ['a document it has no standard for', () => store().setTemplate('spec' as never, sample('form.docx')), 'kind'],
  ])('refuses %s', async (_, set, error) => {
    await expect(set()).rejects.toThrow(`docStandards.${error}`);
    expect(store().get().standards.manual.template).toBeNull();
  });

  it('deletes its copy when the template is removed', async () => {
    const standards = store();
    const data = await standards.setTemplate('manual', sample('manual.docx'));
    const copy = data.standards.manual.template!.path;
    const after = await standards.setTemplate('manual', null);
    expect(after.standards.manual.template).toBeNull();
    expect(fs.existsSync(copy)).toBe(false);
  });
});

describe('the checklists of the user', () => {
  const guide = { id: 'own-1', name: ' Valve ', words: ['valve', ' valve', '', 'tap'], text: 'What it closes\r\n' };
  const saved = () => store().get().standards.manual.guides;

  it('are kept tidy, changed by id and taken away again', () => {
    store().saveGuide(guide);
    expect(saved()).toEqual([{ id: 'own-1', name: 'Valve', words: ['valve', 'tap'], text: 'What it closes' }]);
    store().saveGuide({ ...guide, name: 'Tap', text: '' });
    expect(saved()).toMatchObject([{ name: 'Tap', text: '' }]);
    store().removeGuide('own-1');
    expect(saved()).toEqual([]);
  });

  it('stay when the rules are saved', () => {
    store().saveGuide(guide);
    store().save({ rules: { manual: '- Short sentences' } });
    expect(saved()).toHaveLength(1);
  });

  it.each([
    ['no name', { name: ' ' }, 'docStandards.guide'],
    ['no word to find chapters by', { words: [' '] }, 'docStandards.guide'],
    ['too much text', { text: 'x'.repeat(6001) }, 'docStandards.guideTooLong'],
  ])('are refused with %s', (_, over, error) => {
    expect(() => store().saveGuide({ ...guide, ...over })).toThrow(error);
    expect(saved()).toBeUndefined();
  });

  it('are read without entries that are damaged', () => {
    store().saveGuide(guide);
    const file = path.join(dir, 'standards.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.standards[0].guides.push({ id: 'x' }, null);
    fs.writeFileSync(file, JSON.stringify(data));
    expect(saved()).toHaveLength(1);
  });

  it('are named to the expert with the file they are in', () => {
    const text = describeDocStandard(store().get(), { guides: 'C:/checklists.md' });
    expect(text).toContain('C:/checklists.md');
    expect(describeDocStandard(store().get())).not.toContain('Checklists');
  });
});

describe('what the documentation expert reads', () => {
  it('gives the template copy, the rules and the code guide', async () => {
    const standards = store();
    await standards.setTemplate('manual', sample('manual.docx'));
    standards.save({ rules: { manual: '- Captions above tables' }, code_guide: '- Event codes: the event enum' });
    const text = describeDocStandard(standards.get());
    expect(text).toContain(`Template: ${path.join(dir, 'templates', 'manual.docx')}`);
    expect(text).toContain('never change this file');
    expect(text).toContain('- Captions above tables');
    expect(text).toContain('- Event codes: the event enum');
  });

  it('gives the ticked format in words, and says that it wins', () => {
    const standards = store();
    const data = standards.save({
      format: {
        manual: {
          body: { latin: 'Arial', east_asian: '宋体', size_pt: 10.5, align: 'both', first_line_chars: 2 },
          caption: { bold: false, table_position: 'above' },
          table: { width: 'full', row_height_cm: 0.6, repeat_header: true, rows_split: false },
          table_header: { fill: 'none' },
        },
      },
    });
    const text = describeDocStandard(data);
    expect(text).toContain('It wins over the template and the rules');
    expect(text).toContain(
      '- Body text: Latin font Arial, Chinese font 宋体, 10.5 pt, justified, first line indented 2 characters\n- Captions: not bold, above tables\n- Tables: as wide as the text, rows at least 0.6 cm high, header row repeated on every page, rows never break across pages\n- Header rows of tables: no fill\n'
    );
  });

  it('names the built-in template while the user has none, and theirs once they have', async () => {
    const standards = store();
    const file = path.join(dir, 'builtin', 'manual-zh.docx');
    expect(describeDocStandard(standards.get(), { builtin: file })).toContain(`Template: ${file}`);
    await standards.setTemplate('manual', sample('manual.docx'));
    expect(describeDocStandard(standards.get(), { builtin: file })).not.toContain(file);
  });

  it('names the language of the built-in template, but none for a template of the user', async () => {
    const standards = store();
    const builtin = path.join(dir, 'builtin', 'manual-en.docx');
    const text = describeDocStandard(standards.get(), { builtin, language: 'en' });
    expect(text).toContain('Language: English');
    expect(text).toContain('whatever language the user talks to you in');
    await standards.setTemplate('manual', sample('manual.docx'));
    expect(describeDocStandard(standards.get(), { builtin, language: 'en' })).not.toContain('Language:');
  });

  it('keeps the code out of a manual that no program checks', () => {
    const text = describeDocStandard(store().get());
    expect(text).toContain('commands and modes of the factory');
    expect(text).toContain('call manual_run with op: write first');
    expect(text).toContain('names a source file, a line number');
    expect(text).toContain('separate internal file beside the manual');
  });

  it('says plainly when nothing is set', () => {
    const text = describeDocStandard(store().get());
    expect(text).toContain('Template: none');
    expect(text).toContain('None set. Follow your skill.');
    expect(text).not.toContain('Format the user chose');
  });
});
