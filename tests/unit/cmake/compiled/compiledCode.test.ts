import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProcessRequest, ProcessRunner } from '@process/services/cmake/processRunner';
import { createCompiledCode } from '@process/services/cmake/workspace/compiled';
import { compileStatus, inFolder } from '@process/services/cmake/workspace/compiled/describe';
import {
  createOutputReader,
  parseCompileCommands,
  preprocessorArguments,
  splitCommandLine,
} from '@process/services/cmake/workspace/compiled/preprocess';

let root: string;
let calls: ProcessRequest[];
/** What the pretend compiler prints per source file name; a number is its exit code. */
let output: Record<string, (file: (name: string) => string) => string | number>;

const at = (name: string) => path.join(root, ...name.split('/'));
const marker = (name: string) => `"${at(name).replaceAll('\\', '\\\\')}"`;
const compiler = () => at('gcc.exe');

const runner: ProcessRunner = async (request) => {
  calls.push(request);
  const reply = output[path.basename(request.args.at(-1)!)](marker);
  if (typeof reply === 'number') {
    request.onError!('src/x.c:1:10: fatal error: gone.h: No such file or directory\n');
    return { code: reply, output: '' };
  }
  // Messages come while the output is read; the lines keep their numbers all the same.
  request.onError?.('src/log.c:2:9: note: #pragma message: building\n');
  // Split inside a line, as a pipe would.
  request.onOutput(reply.slice(0, 7));
  request.onError?.('one more message\n');
  request.onOutput(reply.slice(7));
  return { code: 0, output: '' };
};

const commands = (files: string[], program = compiler()) =>
  fs.writeFile(
    at('build/compile_commands.json'),
    JSON.stringify(
      files.map((name) => ({
        directory: at('build'),
        file: at(name),
        arguments: [program, '-DPRODUCT=1', '-o', 'x.obj', '-c', at(name)],
      }))
    )
  );

const compiled = () =>
  createCompiledCode(
    { buildDirectory: at('build'), compilers: [compiler()], env: {}, label: 'product=a1', root },
    runner
  );

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'compiled-code-'));
  calls = [];
  await Promise.all(['build', 'src', 'inc'].map((folder) => fs.mkdir(at(folder))));
  await fs.writeFile(
    at('inc/config.h'),
    '#if PRODUCT == 2\n#define DEPTH 200\n#else\n#define DEPTH (BASE * 2)\n#endif\n'
  );
  await fs.writeFile(
    at('src/log.c'),
    '#include "config.h"\n#ifdef TAMPER\nint tamper(void) { return 1; }\n#endif\nint depth = DEPTH;\n'
  );
  await fs.writeFile(at('src/old.c'), 'int old;\n');
  await commands(['src/log.c']);
  output = {
    'log.c': (file) =>
      [
        '# 0 "<command-line>"',
        '#define PRODUCT 1',
        '#define BASE 50',
        `# 1 ${file('src/log.c')}`,
        '#include "config.h"',
        `# 1 ${file('inc/config.h')} 1`,
        '',
        '',
        '',
        '#define DEPTH (BASE * 2)',
        `# 5 ${file('src/log.c')} 2`,
        'int depth = (50 * 2);',
        '',
      ].join('\n'),
  };
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('asking the compiler what the build compiles', () => {
  it('reads what the build is given, also from a response file', async () => {
    const [entry] = JSON.parse(await fs.readFile(at('build/compile_commands.json'), 'utf8'));
    await fs.writeFile(at('build/more.rsp'), '-I../inc -DSMALL -include ../inc/config.h');
    entry.arguments.push('@more.rsp');
    await fs.writeFile(at('build/compile_commands.json'), JSON.stringify([entry]));
    const { defines, sources, includes } = await compiled().inputs();
    expect(defines).toEqual({ PRODUCT: '1', SMALL: '1' });
    expect(sources.map((file) => path.relative(root, file).replace(/\\/g, '/'))).toEqual(['src/log.c', 'inc/config.h']);
    expect(includes.map((file) => path.relative(root, file))).toEqual(['inc']);
  });

  it('tells the branches of a source file and of a header it includes', async () => {
    const code = compiled();
    const source = await code.file(at('src/log.c'));
    const header = await code.file(at('inc/config.h'));
    expect(source).toMatchObject({ state: 'compiled', branches: [{ condition: 'defined(TAMPER)', state: 'skipped' }] });
    expect(header).toMatchObject({ state: 'compiled', branches: [{ state: 'skipped' }, { state: 'compiled' }] });
  });

  it('says a file nobody compiles or includes is unused', async () => {
    expect(await compiled().file(at('src/old.c'))).toEqual({ state: 'unused' });
  });

  it('asks the compiler again only after a source changed', async () => {
    const code = compiled();
    await code.file(at('src/log.c'));
    await code.file(at('inc/config.h'));
    expect(calls).toHaveLength(1);
    await fs.utimes(at('inc/config.h'), new Date(), new Date(Date.now() + 5000));
    await code.file(at('src/log.c'));
    expect(calls).toHaveLength(2);
  });

  it('gives a macro with the place that defined it and the macros it uses', async () => {
    const depth = await compiled().macro('DEPTH');
    expect(depth?.definition).toEqual({ value: '(BASE * 2)', file: at('inc/config.h'), line: 4 });
    expect(depth?.uses).toEqual([{ name: 'BASE', definition: { value: '50', file: null, line: 1 } }]);
    expect((await compiled().macro('TAMPER'))?.definition).toBeNull();
  });

  it('never starts a program other than the chosen compiler', async () => {
    await commands(['src/log.c'], at('other.exe'));
    expect(await compiled().file(at('src/log.c'))).toEqual({ state: 'unknown', reason: 'compiled.otherCompiler' });
    expect(calls).toHaveLength(0);
  });

  it('is unknown, not unused, when the compiler fails', async () => {
    output['log.c'] = () => 1;
    const status = await compiled().file(at('src/log.c'));
    expect(status).toMatchObject({ state: 'unknown', reason: expect.stringContaining('gone.h') });
  });

  it('leaves lines open when the compiler is slow, and has them ready for the next question', async () => {
    let release = () => {};
    const slow: ProcessRunner = async (request) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return runner(request);
    };
    const context = { buildDirectory: at('build'), compilers: [compiler()], env: {}, label: '' };
    const code = createCompiledCode(context, slow);
    const place = [{ file: at('src/log.c'), line: 3 }];
    expect(await code.lines(place, 200)).toEqual([{ state: 'unknown' }]);
    const next = code.lines(place, 5000);
    release();
    expect(await next).toEqual([{ state: 'skipped', condition: 'defined(TAMPER)' }]);
    expect(calls).toHaveLength(1);
  });

  it('runs a few compilers at a time, however many files are asked about', async () => {
    const names = Array.from({ length: 12 }, (_, index) => `src/f${index}.c`);
    await Promise.all(names.map((name) => fs.writeFile(at(name), 'int a;\n')));
    await commands(names);
    let active = 0;
    let most = 0;
    const counting: ProcessRunner = async (request) => {
      most = Math.max(most, ++active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active--;
      request.onOutput(`# 1 ${marker(`src/${path.basename(request.args.at(-1)!)}`)}\nint a;\n`);
      return { code: 0, output: '' };
    };
    const code = createCompiledCode(
      { buildDirectory: at('build'), compilers: [compiler()], env: {}, label: '' },
      counting
    );
    const states = await code.lines(
      names.map((name) => ({ file: at(name), line: 1 })),
      5000
    );
    expect(states.every(({ state }) => state === 'compiled')).toBe(true);
    expect(most).toBe(4);
  });

  it('finds a macro of the project without going through all files of a library', async () => {
    await fs.mkdir(at('lib'));
    const library = Array.from({ length: 40 }, (_, index) => `lib/l${index}.c`);
    await Promise.all(library.map((name) => fs.writeFile(at(name), 'int a;\n')));
    await commands([...library, 'src/log.c']);
    for (const name of library) output[path.basename(name)] = (mark) => `# 1 ${mark(name)}\nint a;\n`;
    const code = compiled();
    // DEPTH is only used in the header, so no source names it.
    expect(await code.macro('BASE')).toMatchObject({ unit: at('src/log.c') });
    expect(calls.length).toBeLessThanOrEqual(4);
    calls = [];
    await code.macro('BASE');
    expect(calls.map(({ args }) => path.basename(args.at(-1)!))).not.toContain('log.c');
  });

  it('does not call a macro undefined when a file could not be read', async () => {
    await fs.writeFile(at('src/bad.c'), 'int bad;\n');
    await commands(['src/log.c', 'src/bad.c']);
    output['bad.c'] = () => 1;
    expect(await compiled().macro('TAMPER')).toMatchObject({ definition: null, complete: false });
    expect((await compileStatus(compiled(), { projectPath: root, macro: 'TAMPER' })).text).toContain('unknown');
  });

  it('refuses to answer without a configured build', async () => {
    await fs.rm(at('build/compile_commands.json'));
    await expect(compiled().file(at('src/log.c'))).rejects.toThrow('compiled.notConfigured');
  });
});

describe('what an agent reads', () => {
  it('names the parts of a file that are left out', async () => {
    const { text } = await compileStatus(compiled(), { projectPath: root, file: 'src/log.c' });
    expect(text).toContain('Configured build: product=a1.');
    expect(text).toContain('NOT compiled:\n- lines 2-4: #if defined(TAMPER)');
  });

  it('answers for one line and for a macro', async () => {
    const code = compiled();
    expect((await compileStatus(code, { projectPath: root, file: 'src/log.c', line: 3 })).text).toContain(
      'src/log.c:3 is NOT compiled (lines 2-4: #if defined(TAMPER)'
    );
    expect((await compileStatus(code, { projectPath: root, macro: 'DEPTH' })).text).toContain(
      'DEPTH = (BASE * 2) (inc/config.h:4; seen in src/log.c).\n- BASE = 50 (compiler or command line)'
    );
  });

  it('refuses a path outside the project and a question about nothing', async () => {
    expect(() => inFolder(root, '../secret.c')).toThrow('compiled.outside');
    await expect(compileStatus(compiled(), { projectPath: root })).rejects.toThrow('compiled.question');
  });
});

describe('compile commands', () => {
  it('splits a Windows command line with quotes inside a definition', () => {
    expect(splitCommandLine('C:\\bin\\gcc.exe -DNAME="\\"a b\\"" @inc.rsp  -c "E:\\my src\\a.c"')).toEqual([
      'C:\\bin\\gcc.exe',
      '-DNAME="a b"',
      '@inc.rsp',
      '-c',
      'E:\\my src\\a.c',
    ]);
  });

  it('keeps what the preprocessor needs and drops what writes files or loads code', () => {
    const args = ['-DA=1', '-I', 'inc', '-isystem', 'sys', '-mcpu=cortex-m4', '-O2', '-fshort-enums'];
    const dropped = [
      '-o',
      'a.obj',
      '-c',
      '-MD',
      '-MF',
      'a.d',
      '-fplugin=x.dll',
      '-fdump-tree-all',
      '-wrapper',
      'x',
      '-Bdir',
    ];
    expect(preprocessorArguments([...args, ...dropped])).toEqual(args);
  });

  it('leaves out entries that make no sense', () => {
    expect(parseCompileCommands('[null, {"file":"a.c"}, {"directory":"b","file":"a.c","command":""}]')).toEqual([]);
    expect(parseCompileCommands('{}')).toEqual([]);
  });

  it('forgets a macro that is undefined again', () => {
    const reader = createOutputReader(root);
    for (const line of ['# 1 "a.c"', '#define LAST 5', '#define MAX(a,b) ((a)>(b)?(a):(b))', '#undef LAST'])
      reader.line(line);
    expect([...reader.result.macros]).toEqual([
      ['MAX', { value: '(a,b) ((a)>(b)?(a):(b))', file: path.resolve(root, 'a.c'), line: 2 }],
    ]);
  });
});
