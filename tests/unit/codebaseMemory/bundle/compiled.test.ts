import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

type Result = { isError?: boolean; content: { type: string; text: string }[] };
type Send = (body: Record<string, unknown>) => Promise<unknown>;
const { compileStatus, markCompiled, placesIn, ask } = createRequire(import.meta.url)(
  path.resolve('resources/bundled-mcp/codebase-memory/lib/compiled.cjs')
) as {
  compileStatus: (repo: string, args: Record<string, unknown>, send?: Send) => Promise<Result>;
  markCompiled: (repo: string, tool: string, result: Result, send?: Send) => Promise<Result>;
  placesIn: (tool: string, text: string) => { name: string; file: string; line: number }[];
  ask: (body: unknown, env: Record<string, string>, request?: typeof fetch) => Promise<unknown>;
};

const answer = (text: string): Result => ({ content: [{ type: 'text', text }] });
const SEARCH = [
  'results: 3  (cols: qn label file lines matches matches_omitted in out)',
  '  demo.src.log.tamper Function src/log.c 13-19 16;18 0 0 0',
  '  demo.src.log.depth Function src/log.c 9-9 "9" 0 0 0',
  '  demo.src.old.start Function src/old.c 4-8 "4" 0 0 0',
  'total_results: 3',
].join('\n');

describe('marking search results with what the build compiles', () => {
  it('lists the places left out by #if and those outside the build', async () => {
    const send = vi.fn<Send>(async () => ({
      label: 'product=a1',
      lines: [
        { state: 'skipped', condition: 'defined(TAMPER)' },
        { state: 'compiled' },
        { state: 'compiled' },
        { state: 'unused' },
      ],
    }));
    const marked = await markCompiled('D:/demo', 'search_code', answer(SEARCH), send);
    expect(send.mock.calls[0][0]).toMatchObject({ action: 'compiledLines', projectPath: 'D:/demo' });
    expect(marked.content[0].text).toBe(SEARCH);
    expect(marked.content[1].text).toContain('(configured build: product=a1): 2 of 4 matching lines are compiled.');
    expect(marked.content[1].text).toContain('- tamper src/log.c:16 (#if defined(TAMPER))');
    expect(marked.content[1].text).toContain('not part of this build:\n- start src/old.c:4');
  });

  it('leaves the answer as it is when nothing is configured', async () => {
    const result = answer(SEARCH);
    const send: Send = async () => {
      throw new Error('compiled.notConfigured');
    };
    expect(await markCompiled('D:/demo', 'search_code', result, send)).toBe(result);
  });

  it('asks nothing for other tools, failed calls and answers without source places', async () => {
    const send = vi.fn<Send>();
    await markCompiled('D:/demo', 'trace_path', answer(SEARCH), send);
    await markCompiled('D:/demo', 'search_code', { ...answer(SEARCH), isError: true }, send);
    await markCompiled('D:/demo', 'search_code', answer('results: 0'), send);
    expect(send).not.toHaveBeenCalled();
  });

  it('looks at the matching lines of a text search, also outside functions', () => {
    const rows = '  demo.src.log Module src/log.c 1-27 "6" 0 0 0\n  demo.src.log.a Function src/log.c 9-12  0 0 0\n';
    expect(placesIn('search_code', rows).map(({ line }) => line)).toEqual([6, 9]);
  });

  it('reads an outline, and skips files and modules in a graph search', () => {
    const outline =
      'file_path: src/log.c\nresults: 1  (cols: name label lines qn)\n  tamper Function 13-19 demo.src.log.tamper\n';
    expect(placesIn('get_file_outline', outline)).toEqual([{ name: 'tamper', file: 'src/log.c', line: 13 }]);
    const graph = '  demo.src.log Module src/log.c 1-27 0 0\n  demo.src.log.depth Function src/log.c 9-9 0 0\n';
    expect(placesIn('search_graph', graph)).toEqual([{ name: 'depth', file: 'src/log.c', line: 9 }]);
  });
});

describe('compile_status', () => {
  it('passes the question on and returns the text', async () => {
    const send = vi.fn<Send>(async () => ({ text: 'DEPTH = 100' }));
    const result = await compileStatus('D:/demo', { macro: 'DEPTH', file_path: 'src/log.c' }, send);
    expect(send).toHaveBeenCalledWith({
      action: 'compileStatus',
      projectPath: 'D:/demo',
      file: 'src/log.c',
      macro: 'DEPTH',
    });
    expect(result).toEqual(answer('DEPTH = 100'));
  });

  it('says the status is unknown, and what to do, without a configured build', async () => {
    const send: Send = async () => {
      throw new Error('compiled.notConfigured');
    };
    const result = await compileStatus('D:/demo', { file_path: 'src/log.c' }, send);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/^Unknown: .*press Configure/);
  });

  it('names the targets of a Keil or IAR project to choose from, and passes the chosen one on', async () => {
    const send = vi.fn<Send>(async () => {
      throw new Error('compiled.chooseBuild: Keil a.uvprojx: One | Keil a.uvprojx: Two');
    });
    const result = await compileStatus('D:/demo', { macro: 'DEPTH', build: 'One' }, send);
    expect(send.mock.calls[0][0]).toMatchObject({ macro: 'DEPTH', build: 'One' });
    expect(result.content[0].text).toMatch(/Ask the user which one .*Keil a.uvprojx: One \| Keil a.uvprojx: Two$/);
  });

  it('reports the error of the service, and that Woody is not reachable', async () => {
    const env = { AIONUI_CMAKE_PORT: '1234', AIONUI_CMAKE_TOKEN: 'secret' };
    const request = vi.fn(async () => new Response('{"error":"compiled.outside"}', { status: 400 }));
    await expect(ask({}, env, request as unknown as typeof fetch)).rejects.toThrow('compiled.outside');
    await expect(ask({}, {})).rejects.toThrow('not reachable');
  });
});
