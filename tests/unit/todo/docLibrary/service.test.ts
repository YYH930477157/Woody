/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Block, Extracted } from '@process/services/memory/docLibrary/blocks';
import { normalize, type EmbeddingEndpoint, type embedTexts } from '@process/services/memory/docLibrary/embedder';
import { createDocLibraryService, type DocLibraryDeps } from '@process/services/memory/docLibrary/service';
import { libraryRoot, readLibrary, textPath, writeLibrary } from '@process/services/memory/docLibrary/store';

/** Made-up documents are text files with a Word name: "# " lines are chapters, the rest paragraphs. */
async function fakeExtract(file: string): Promise<Extracted> {
  const text = await fs.promises.readFile(file, 'utf8');
  if (text.startsWith('LOCKED')) throw new Error('encrypted');
  const blocks: Block[] = text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) =>
      line.startsWith('#')
        ? { kind: 'heading', level: line.indexOf(' '), text: line.slice(line.indexOf(' ') + 1) }
        : { kind: 'para', text: line }
    );
  return { blocks };
}

/** A vector from the characters of the text, so similar texts get similar vectors. */
const fakeVector = (text: string): Float32Array => {
  const values = Array.from({ length: 8 }, () => 0);
  for (const char of text) values[char.codePointAt(0)! % 8] += 1;
  return normalize(values);
};

const fakeEmbed: typeof embedTexts = async (_endpoint, texts, options) => {
  const vectors: Float32Array[] = [];
  for (let start = 0; start < texts.length; start += 2) {
    if (options.signal?.cancelled) break;
    const batch = texts.slice(start, start + 2).map(fakeVector);
    vectors.push(...batch);
    await options.onBatch?.(batch, vectors.length);
  }
  return vectors;
};

/** The fake model answering in a given vector size, as another service behind the same name would. */
const embedWithSize =
  (size: () => number): typeof embedTexts =>
  async (_endpoint, texts, options) => {
    const vectors: Float32Array[] = [];
    for (let start = 0; start < texts.length; start += 2) {
      if (options.signal?.cancelled) break;
      const dims = size();
      const batch = texts.slice(start, start + 2).map((text) => fakeVector(text).slice(0, dims));
      vectors.push(...batch);
      await options.onBatch?.(batch, vectors.length);
    }
    return vectors;
  };

const MODEL: EmbeddingEndpoint = { base_url: 'http://embed.local/v1', api_key: 'k', model: 'qwen3-embedding-8b' };

let workspace: string;
let docs: string;
let clock: number;
let endpoint: EmbeddingEndpoint | null;
let made: ReturnType<typeof createDocLibraryService>[] = [];

const service = (overrides: Partial<DocLibraryDeps> = {}) => {
  const library = createDocLibraryService({
    embedding: async () => endpoint,
    extract: (file) => fakeExtract(file),
    embed: fakeEmbed,
    now: () => clock,
    log: () => undefined,
    ...overrides,
  });
  made.push(library);
  return library;
};

const writeDoc = async (name: string, text: string) => {
  const file = path.join(docs, name);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, text);
  return file;
};

const SPEC = [
  '# 5 数据冻结',
  '日冻结在每天零点保存正向有功总电量，保存62天。',
  '## 5.2 月冻结',
  '月冻结在每月1日零点保存电量，保存12个月。',
  '# 6 事件',
  '过压事件在电压超过115%持续60秒时记录。',
].join('\n');

beforeEach(async () => {
  workspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'doc-library-ws-'));
  docs = path.join(workspace, 'requirements');
  clock = 1_000_000;
  endpoint = MODEL;
});
afterEach(async () => {
  // Background vector jobs finish before the folder goes.
  for (const library of made) await library.idle(workspace).catch((): undefined => undefined);
  made = [];
  await fs.promises.rm(workspace, { recursive: true, force: true });
});

describe('adding documents', () => {
  it('reads a document into passages and computes their vectors in the background', async () => {
    const library = service();
    const file = await writeDoc('规格书.docx', SPEC);
    const result = await library.add(workspace, [file], 'user');
    expect(result.added.map((doc) => [doc.title, doc.status, doc.chunks])).toEqual([['规格书', 'embedding', 3]]);
    await library.idle(workspace);
    const state = await library.state(workspace);
    expect(state.docs[0]).toMatchObject({ status: 'ready', embedded: 3, sections: 3 });
    expect([state.model, state.dims]).toEqual(['qwen3-embedding-8b', 8]);
  });

  it('keeps a document ready without vectors when no model is chosen', async () => {
    endpoint = null;
    const library = service();
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'agent');
    await library.idle(workspace);
    const [doc] = (await library.state(workspace)).docs;
    expect(doc).toMatchObject({ status: 'ready', embedded: 0, added_by: 'agent' });
  });

  it('skips a document already stored and unchanged', async () => {
    const library = service();
    const file = await writeDoc('规格书.docx', SPEC);
    await library.add(workspace, [file], 'agent');
    const again = await library.add(workspace, [file], 'agent');
    expect([again.added.length, again.unchanged.length]).toEqual([0, 1]);
  });

  it('records a file it cannot read with the reason, and still adds the others', async () => {
    const library = service();
    const locked = await writeDoc('加密.docx', 'LOCKED');
    const fine = await writeDoc('规格书.docx', SPEC);
    const result = await library.add(workspace, [locked, fine], 'user');
    expect(result.failed).toEqual([{ source: locked, error: 'encrypted' }]);
    expect(result.added).toHaveLength(1);
    const failed = (await library.state(workspace)).docs.find((doc) => doc.title === '加密');
    expect(failed).toMatchObject({ status: 'failed', error: 'encrypted' });
  });

  it('adds the supported files of a folder, skipping tool folders, Office lock files and other types', async () => {
    const library = service();
    await writeDoc('a.docx', SPEC);
    await writeDoc('sub/b.pdf', SPEC);
    await writeDoc('~$a.docx', 'lock');
    await writeDoc('.woody/c.docx', SPEC);
    await writeDoc('node_modules/d.xlsx', SPEC);
    await writeDoc('notes.txt', 'text');
    const result = await library.add(workspace, [docs], 'user');
    expect(result.added.map((doc) => doc.title).toSorted()).toEqual(['a', 'b']);
    expect(result.skipped).toBe(1);
  });

  it('reports a path that does not exist', async () => {
    const library = service();
    const result = await library.add(workspace, [path.join(docs, 'gone.docx')], 'user');
    expect(result.failed).toEqual([{ source: path.join(docs, 'gone.docx'), error: 'missing' }]);
  });

  it('refuses a relative workspace', async () => {
    await expect(service().state('relative/folder')).rejects.toThrow('docLibrary.workspace');
  });
});

describe('keeping documents current', () => {
  it('reads a document again when its source changed', async () => {
    const library = service();
    const file = await writeDoc('规格书.docx', SPEC);
    await library.add(workspace, [file], 'user');
    await library.idle(workspace);
    await fs.promises.writeFile(file, `${SPEC}\n# 7 通信\n红外口波特率1200。`);
    clock += 60_000;
    await library.state(workspace);
    await library.idle(workspace);
    const [doc] = (await library.state(workspace)).docs;
    expect(doc).toMatchObject({ status: 'ready', chunks: 4, embedded: 4 });
  });

  it('reads a workbook again that an older reader stored, although the file did not change', async () => {
    const library = service();
    const file = await writeDoc('需求列表.xlsx', SPEC);
    const { added } = await library.add(workspace, [file], 'agent');
    await library.idle(workspace);
    const root = libraryRoot(workspace);
    const stored = await readLibrary(root);
    delete stored.docs[0].reader;
    await writeLibrary(root, stored);
    await fs.promises.writeFile(textPath(root, added[0].id), 'text with a key');
    clock += 60_000;
    await library.state(workspace);
    await library.idle(workspace);
    expect(await fs.promises.readFile(textPath(root, added[0].id), 'utf8')).toContain('日冻结');
    expect((await library.add(workspace, [file], 'agent')).unchanged).toHaveLength(1);
  });

  it('flags a document whose source is gone and keeps it searchable', async () => {
    endpoint = null;
    const library = service();
    const file = await writeDoc('规格书.docx', SPEC);
    await library.add(workspace, [file], 'user');
    await fs.promises.rm(file);
    clock += 60_000;
    const [doc] = (await library.state(workspace)).docs;
    expect(doc.status).toBe('missing');
    const result = await library.search(workspace, '过压事件');
    expect(result.hits[0].section).toEqual(['6 事件']);
  });

  it('drops vectors computed for the old text when a document is read again meanwhile', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const slowEmbed: typeof embedTexts = async (endpointArg, texts, options) => {
      calls++;
      if (calls === 1) await gate;
      return fakeEmbed(endpointArg, texts, options);
    };
    const library = service({ embed: slowEmbed });
    const file = await writeDoc('规格书.docx', SPEC);
    await library.add(workspace, [file], 'user');
    await fs.promises.writeFile(file, `${SPEC}\n# 7 通信\n红外口波特率1200。`);
    const id = (await library.state(workspace)).docs[0].id;
    await library.reindex(workspace, id);
    release();
    await library.idle(workspace);
    const root = (await library.state(workspace)).root;
    const vectors = await fs.promises.stat(path.join(root, 'vectors', `${id}.f32`));
    expect(vectors.size).toBe(4 * 8 * 4);
  });

  it('computes every vector again with a newly chosen model', async () => {
    const library = service();
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    await library.idle(workspace);
    endpoint = { ...MODEL, model: 'text-embedding-3-small' };
    library.modelChanged();
    await library.idle(workspace);
    const state = await library.state(workspace);
    expect([state.model, state.docs[0].embedded]).toEqual(['text-embedding-3-small', 3]);
  });

  it('computes every vector again when the same model name answers in another size', async () => {
    const first = service();
    await first.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    await first.idle(workspace);
    // Another service behind the same model name: 4 values per vector instead of 8.
    const switched = service({ embed: embedWithSize(() => 4) });
    await switched.add(workspace, [await writeDoc('事件.docx', '# 1 掉电\n掉电事件记录发生时刻。')], 'user');
    await switched.idle(workspace);
    const state = await switched.state(workspace);
    expect(state.embed_error).toBeNull();
    expect(state.dims).toBe(4);
    expect(state.docs).toHaveLength(2);
    expect(state.docs.every((doc) => doc.status === 'ready' && doc.embedded === doc.chunks)).toBe(true);
    for (const doc of state.docs) {
      const stat = await fs.promises.stat(path.join(state.root, 'vectors', `${doc.id}.f32`));
      expect(stat.size).toBe(doc.chunks * 4 * 4);
    }
  });

  it('starts the vectors again when a search gets a query vector of another size', async () => {
    const first = service();
    await first.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    await first.idle(workspace);
    const switched = service({ embed: embedWithSize(() => 4) });
    const during = await switched.search(workspace, '月冻结保存多久');
    expect([during.mode, during.reason]).toEqual(['keyword', 'pending']);
    await switched.idle(workspace);
    const state = await switched.state(workspace);
    expect([state.dims, state.docs[0].embedded]).toEqual([4, 3]);
    const after = await switched.search(workspace, '月冻结保存多久');
    expect(after.mode).toBe('hybrid');
  });

  it('stops with the reason when the vector size keeps changing within one run', async () => {
    let calls = 0;
    const library = service({ embed: embedWithSize(() => (calls++ % 2 === 0 ? 8 : 4)) });
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    await library.idle(workspace);
    const state = await library.state(workspace);
    expect(state.embed_error).toContain('vector dimensions changed');
    expect(state.docs[0].status).toBe('embedding');
  });

  it('starts embedding on state() when a model is configured for an existing keyword-only library', async () => {
    endpoint = null;
    const first = service();
    await first.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    await first.idle(workspace);
    // Simulate reopening the workspace in a fresh service instance after choosing a model elsewhere.
    endpoint = MODEL;
    const reopened = service();
    await reopened.state(workspace);
    await reopened.idle(workspace);
    const state = await reopened.state(workspace);
    expect([state.model, state.docs[0].status, state.docs[0].embedded]).toEqual(['qwen3-embedding-8b', 'ready', 3]);
  });

  it('truncates orphan vector bytes left by an interrupted batch before resuming', async () => {
    endpoint = null;
    const initial = service();
    await initial.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    const { root, docs: stored } = await initial.state(workspace);
    const id = stored[0].id;
    // Plant orphan bytes on disk as if an earlier batch wrote .f32 right before a crash.
    const vecPath = path.join(root, 'vectors', `${id}.f32`);
    await fs.promises.mkdir(path.dirname(vecPath), { recursive: true });
    await fs.promises.writeFile(vecPath, Buffer.alloc(2 * 8 * 4, 0xff));

    endpoint = MODEL;
    const resumed = service();
    await resumed.state(workspace);
    await resumed.idle(workspace);
    const stat = await fs.promises.stat(vecPath);
    expect(stat.size).toBe(3 * 8 * 4);
  });

  it('keeps the reason when the model cannot be reached, leaving the document waiting for vectors', async () => {
    const failing: typeof embedTexts = async () => {
      throw new Error('connect ECONNREFUSED');
    };
    const library = service({ embed: failing });
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    await library.idle(workspace);
    const state = await library.state(workspace);
    expect(state.embed_error).toContain('ECONNREFUSED');
    expect(state.docs[0].status).toBe('embedding');
  });
});

describe('a model that cannot be reached', () => {
  it('is not called again by polling until a while has passed', async () => {
    const failing = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED');
    });
    const library = service({ embed: failing });
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    await library.idle(workspace);
    await library.state(workspace);
    await library.idle(workspace);
    expect(failing).toHaveBeenCalledTimes(1);
    clock += 6 * 60_000;
    await library.state(workspace);
    await library.idle(workspace);
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('is called again at once when the user adds a document', async () => {
    const failing = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED');
    });
    const library = service({ embed: failing });
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    await library.idle(workspace);
    await library.add(workspace, [await writeDoc('附录.docx', SPEC)], 'user');
    await library.idle(workspace);
    expect(failing).toHaveBeenCalledTimes(2);
  });
});

describe('searching and reading', () => {
  it('searches by keywords and vectors once vectors exist', async () => {
    const library = service();
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    await library.idle(workspace);
    const result = await library.search(workspace, '每月几号冻结电量', 2);
    expect(result.mode).toBe('hybrid');
    expect(result.hits[0].section).toEqual(['5 数据冻结', '5.2 月冻结']);
  });

  it('falls back to keywords and says why when no model is chosen', async () => {
    endpoint = null;
    const library = service();
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    const result = await library.search(workspace, '过压');
    expect([result.mode, result.reason]).toEqual(['keyword', 'noModel']);
  });

  it('falls back to keywords when the model fails at search time', async () => {
    const library = service();
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    await library.idle(workspace);
    const broken = service({
      embed: vi.fn(async () => {
        throw new Error('timeout');
      }),
    });
    const result = await broken.search(workspace, '过压');
    expect([result.mode, result.reason, result.hits.length > 0]).toEqual(['keyword', 'unreachable', true]);
  });

  it('reads the passages around one, or a whole chapter by its number', async () => {
    endpoint = null;
    const library = service();
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    const around = await library.read(workspace, { doc: '规格书', chunk: 0, around: 1 });
    expect(around.chunks.map((chunk) => chunk.n)).toEqual([0, 1]);
    const chapter = await library.read(workspace, { doc: '规格书.docx', section: '5' });
    expect(chapter.chunks.map((chunk) => chunk.section.at(-1))).toEqual(['5 数据冻结', '5.2 月冻结']);
  });

  it('gives the chapter list when no part is asked for, and refuses an unknown document', async () => {
    endpoint = null;
    const library = service();
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    const outline = await library.read(workspace, { doc: '规格' });
    expect(outline.outline.map((entry) => entry.chunk)).toEqual([0, 1, 2]);
    await expect(library.read(workspace, { doc: '不存在' })).rejects.toThrow('docLibrary.notFound');
  });

  it('removes a document with its stored text', async () => {
    endpoint = null;
    const library = service();
    await library.add(workspace, [await writeDoc('规格书.docx', SPEC)], 'user');
    const { root, docs: stored } = await library.state(workspace);
    await library.remove(workspace, stored[0].id);
    expect((await readLibrary(root)).docs).toEqual([]);
    expect(fs.existsSync(path.join(root, 'text', `${stored[0].id}.md`))).toBe(false);
  });

  it('rejects path-traversal doc ids in remove, reindex and textFilePath', async () => {
    endpoint = null;
    const library = service();
    const escapeId = '../../outside';
    await expect(library.remove(workspace, escapeId)).rejects.toThrow('docLibrary.notFound');
    await expect(library.reindex(workspace, escapeId)).rejects.toThrow('docLibrary.notFound');
    await expect(library.textFilePath(workspace, escapeId)).rejects.toThrow('docLibrary.notFound');
  });

  it('prefers exact and prefix chapter matches over earlier substring matches', async () => {
    endpoint = null;
    const library = service();
    const docText = ['# 1 概述', '概述正文。', '## 1.2 背景', '背景正文。', '# 2 架构', '架构正文。'].join('\n');
    await library.add(workspace, [await writeDoc('设计.docx', docText)], 'user');
    const read = await library.read(workspace, { doc: '设计', section: '2' });
    expect(read.chunks.map((chunk) => chunk.section.at(-1))).toEqual(['2 架构']);
  });

  it('does not report pending vectors when searching an empty library', async () => {
    const library = service();
    const result = await library.search(workspace, '冻结');
    expect(result.hits).toEqual([]);
    expect(result.reason).toBeUndefined();
  });
});
