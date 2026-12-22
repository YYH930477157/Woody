/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  it('starts empty for every kind of document', () => {
    const data = store().get();
    expect(Object.keys(data.standards)).toEqual(['manual', 'spec', 'check']);
    expect(data.standards.spec).toEqual({ kind: 'spec', rules: '', template: null, updated_at: 0 });
    expect(data.code_guide).toBe('');
  });

  it('saves the rules of one kind and the code guide, keeping the rest', () => {
    const standards = store();
    standards.save({ rules: { manual: '- Tables: header #D9D9D9\r\n- Captions above' } });
    const data = standards.save({ code_guide: 'Event codes: the event enum' });
    expect(data.standards.manual.rules).toBe('- Tables: header #D9D9D9\n- Captions above');
    expect(data.standards.spec.rules).toBe('');
    expect(createDocStandardsStore(dir).get().code_guide).toBe('Event codes: the event enum');
  });

  it('keeps the chapter sources when rules or the template change, and drops what is not one', () => {
    const standards = store();
    const label = { title: 'Events', level: 1, nth: 0, source: 'generated' as const };
    standards.saveChapters([label, { ...label, source: 'fixed' } as never]);
    standards.save({ rules: { manual: '- Captions above' } });
    expect(createDocStandardsStore(dir).get().standards.manual.chapters).toEqual([label]);
  });

  it('refuses rules longer than the limit without changing what was saved', () => {
    const standards = store();
    standards.save({ rules: { manual: 'kept' } });
    expect(() => standards.save({ rules: { manual: 'x'.repeat(30_001) } })).toThrow('docStandards.tooLong');
    expect(() => standards.save({ code_guide: 'x'.repeat(10_001) })).toThrow('docStandards.tooLong');
    expect(standards.get().standards.manual.rules).toBe('kept');
  });

  it('reads a damaged file as empty instead of failing', () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'standards.json'), '{ not json');
    expect(store().get().standards.manual.rules).toBe('');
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

  it('refuses a file of the wrong type for the kind, and a missing file', async () => {
    await expect(store().setTemplate('check', sample('form.docx'))).rejects.toThrow('docStandards.templateType');
    await expect(store().setTemplate('manual', sample('sheet.xlsx'))).rejects.toThrow('docStandards.templateType');
    await expect(store().setTemplate('spec', path.join(root, 'gone.docx'))).rejects.toThrow(
      'docStandards.templateMissing'
    );
    expect(store().get().standards.check.template).toBeNull();
  });

  it('deletes its copy when the template is removed', async () => {
    const standards = store();
    const data = await standards.setTemplate('check', sample('check.xlsx'));
    const copy = data.standards.check.template!.path;
    const after = await standards.setTemplate('check', null);
    expect(after.standards.check.template).toBeNull();
    expect(fs.existsSync(copy)).toBe(false);
  });
});

describe('what the documentation expert reads', () => {
  it('gives the template copy, the rules and the code guide of the kind asked', async () => {
    const standards = store();
    await standards.setTemplate('manual', sample('manual.docx'));
    standards.save({ rules: { manual: '- Captions above tables' }, code_guide: '- Event codes: the event enum' });
    const text = describeDocStandard(standards.get(), 'manual');
    expect(text).toContain(`Template: ${path.join(dir, 'templates', 'manual.docx')}`);
    expect(text).toContain('never change this file');
    expect(text).toContain('- Captions above tables');
    expect(text).toContain('- Event codes: the event enum');
  });

  it('says plainly when nothing is set, and names the kinds that are', () => {
    const standards = store();
    standards.save({ rules: { spec: 'Item | Options | Specify by client' } });
    const text = describeDocStandard(standards.get(), 'manual');
    expect(text).toContain('Template: none');
    expect(text).toContain('None set. Follow your skill.');
    expect(text).toContain('Standards are also set for: order specification (spec).');
  });
});
