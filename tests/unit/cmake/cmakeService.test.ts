import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CmakeService } from '../../../packages/desktop/src/process/services/cmake/cmakeService';
import { cpuThreads, defaultConfiguration } from '../../../packages/desktop/src/process/services/cmake/configuration';
import { storeConfiguration } from '../../../packages/desktop/src/process/services/cmake/workspace';
import type { ProcessRequest, ProcessRunner } from '../../../packages/desktop/src/process/services/cmake/processRunner';
import type { CmakeJobRead } from '../../../packages/desktop/src/common/types/cmake';

let root: string;
let project: string;
let storage: string;
let toolsDir: string;
const services: CmakeService[] = [];

async function pe(file: string, machine = 0x14c): Promise<void> {
  const buffer = Buffer.alloc(256);
  buffer.write('MZ');
  buffer.writeUInt32LE(128, 60);
  buffer.write('PE\0\0', 128);
  buffer.writeUInt16LE(machine, 132);
  await fs.writeFile(file, buffer);
}

const normalRunner: ProcessRunner = async (request) => {
  const args = request.args;
  let output = '';
  if (args.includes('--version'))
    output = request.executable.includes('cmake') ? 'cmake version 3.5.0' : 'GNU tool 8.1';
  if (args.includes('-o')) await pe(args[args.indexOf('-o') + 1]);
  if (args.includes('-G')) await fs.writeFile(path.join(request.cwd, 'CMakeCache.txt'), 'configured');
  if (args.includes('-N')) output = 'Total Tests: 2';
  request.onOutput(output);
  return { code: 0, output };
};

async function service(
  runner: ProcessRunner = normalRunner,
  options: { maxLogChars?: number; maxCompletedJobs?: number } = {}
): Promise<CmakeService> {
  const instance = new CmakeService(storage, {
    runner,
    env: { PATH: toolsDir, AIONUI_BACKEND_TOKEN: 'secret' },
    ...options,
  });
  services.push(instance);
  return instance;
}

async function finish(instance: CmakeService, id: string): Promise<CmakeJobRead> {
  for (let i = 0; i < 100; i++) {
    const read = instance.read(id);
    if (read.job.status !== 'running') return read;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('job did not finish');
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'woody-cmake-'));
  project = path.join(root, 'project with spaces');
  storage = path.join(root, 'settings');
  toolsDir = path.join(root, 'tool bin');
  await fs.mkdir(project);
  await fs.mkdir(toolsDir);
  await fs.writeFile(
    path.join(project, 'CMakeLists.txt'),
    'cmake_minimum_required(VERSION 3.5)\nproject(test LANGUAGES C CXX)'
  );
  for (const name of ['cmake', 'ctest', 'gcc', 'g++', 'mingw32-make'])
    await fs.writeFile(path.join(toolsDir, `${name}.exe`), 'fake');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(services.splice(0).map((instance) => instance.dispose()));
  await fs.rm(root, { recursive: true, force: true });
});

describe('the build that compiles a folder', () => {
  const makeProject = async (...parts: string[]) => {
    const folder = path.join(root, 'firmware', ...parts);
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, 'CMakeLists.txt'), 'project(test LANGUAGES C)');
    return folder;
  };
  /** Sources beside the CMake project, with a library that brings a project of its own. */
  const layout = async () => {
    const [chosen] = await Promise.all([makeProject('project'), makeProject('code', 'thirdparty', 'graphics')]);
    return { workspace: path.join(root, 'firmware'), sources: path.join(root, 'firmware', 'code'), chosen };
  };
  const configure = async (instance: CmakeService, folder: string) => {
    const { config } = await instance.inspect(folder);
    await instance.save(folder, { ...config, require32Bit: false });
    const { job } = await finish(instance, (await instance.start(folder, 'configure')).id);
    expect(job.status).toBe('succeeded');
  };

  it('is the project chosen in the panel, also for a chat in the source folder beside it', async () => {
    const instance = await service();
    const { workspace, sources, chosen } = await layout();
    await expect(instance.compiledCode(workspace)).rejects.toThrow('cmake.ambiguousProject');
    await instance.discover(workspace, 'project');
    await expect(instance.compiledCode(sources)).rejects.toThrow('compiled.notConfigured');
    await configure(instance, chosen);
    const compiled = await instance.compiledCode(workspace);
    expect(await instance.compiledCode(sources)).toBe(compiled);
    expect(await instance.compiledCode(chosen)).toBe(compiled);
  });

  it('takes the only target of a Keil project, and asks which when there are several', async () => {
    const instance = await service();
    const { sources } = await layout();
    const target = (name: string) =>
      `<Target><TargetName>${name}</TargetName><TargetOption><TargetCommonOption/></TargetOption></Target>`;
    const project = (...names: string[]) =>
      fs.writeFile(
        path.join(sources, 'demo.uvprojx'),
        `<Project><Targets>${names.map(target).join('')}</Targets></Project>`
      );
    await project('One');
    expect((await instance.compiledCode(sources)).label).toBe('Keil demo.uvprojx: One');
    await project('One', 'Two');
    await expect(instance.compiledCode(sources)).rejects.toThrow('compiled.chooseBuild: Keil demo.uvprojx: One | Keil');
    expect((await instance.compiledCode(sources, 'Keil demo.uvprojx: Two')).label).toBe('Keil demo.uvprojx: Two');
    expect(await instance.compiledBuilds(sources)).toEqual(['Keil demo.uvprojx: One', 'Keil demo.uvprojx: Two']);
    await expect(instance.compiledCode(sources, 'Keil demo.uvprojx: Gone')).rejects.toThrow('compiled.chooseBuild');
  });

  it('is not guessed when nothing was chosen', async () => {
    const instance = await service();
    const { chosen, sources } = await layout();
    await configure(instance, chosen);
    await expect(instance.compiledCode(sources)).rejects.toThrow('compiled.notConfigured');
  });
});

describe('CMake workbench service', () => {
  it.each([1, 2])('keeps tool settings recoverable when tool metadata read %i is denied', async (deniedRead) => {
    const instance = await service();
    const initial = await instance.inspect(project);
    const blocked = path.join(toolsDir, 'cmake.exe');
    const config = { ...initial.config, tools: { ...initial.config.tools, cmake: blocked } };
    await instance.save(project, config);
    const stat = fs.stat.bind(fs);
    let reads = 0;
    vi.spyOn(fs, 'stat').mockImplementation((async (...args: Parameters<typeof fs.stat>) => {
      if (String(args[0]).toLowerCase() === blocked.toLowerCase() && ++reads >= deniedRead)
        throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return stat(...args);
    }) as typeof fs.stat);
    const inspected = await instance.inspect(project);
    expect(inspected.config.tools.cmake).toBe(blocked);
    expect(inspected.toolChecks).toContainEqual({
      name: 'cmake',
      path: blocked,
      status: 'failed',
      error: 'cmake.readDenied',
    });
    expect(inspected.configurationError).toBeUndefined();
    expect(inspected.buildDirectory).toBe('');
    await expect(instance.save(project, config)).resolves.toMatchObject({ config });
    await expect(instance.start(project, 'configure')).rejects.toThrow('denied');
  });
  it('reports an inaccessible tool as failed while checking the other tools independently', async () => {
    const instance = await service();
    const blocked = path.join(toolsDir, 'cmake.exe');
    const stat = fs.stat.bind(fs);
    vi.spyOn(fs, 'stat').mockImplementation((async (...args: Parameters<typeof fs.stat>) => {
      if (String(args[0]).toLowerCase() === blocked.toLowerCase())
        throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return stat(...args);
    }) as typeof fs.stat);
    const result = await finish(instance, (await instance.start(project, 'check')).id);
    expect(result.job.toolChecks?.find((tool) => tool.name === 'cmake')).toMatchObject({
      status: 'failed',
      error: 'cmake.readDenied',
    });
    expect(result.job.toolChecks?.filter((tool) => tool.status === 'found')).toHaveLength(4);
  });
  it('checks installed tools with broken variants without reading project code or writing build files', async () => {
    const calls: ProcessRequest[] = [];
    const instance = await service(async (request) => {
      calls.push(request);
      return normalRunner(request);
    });
    await fs.writeFile(path.join(project, 'cmake-variants.yaml'), 'broken: [');
    await fs.writeFile(path.join(project, 'CMakeLists.txt'), Buffer.from([0xff, 0xfe, 0xff]));
    const read = await finish(instance, (await instance.start(project, 'check')).id);
    expect(read.job.status).toBe('succeeded');
    expect(calls.every((call) => call.args.length === 1 && call.args[0] === '--version')).toBe(true);
    expect(read.job.toolChecks?.map((tool) => tool.status)).toEqual(Array(5).fill('found'));
    expect((await fs.readdir(project)).toSorted()).toEqual(['CMakeLists.txt', 'cmake-variants.yaml'].toSorted());
  });
  it('reports all missing tools and retains the explicitly configured path', async () => {
    const instance = await service();
    const initial = await instance.inspect(project);
    const missingPath = path.join(root, 'missing-cmake.exe');
    await instance.save(project, { ...initial.config, tools: { ...initial.config.tools, cmake: missingPath } });
    await fs.rm(path.join(toolsDir, 'gcc.exe'));
    const read = await finish(instance, (await instance.start(project, 'check')).id);
    expect(read.job.toolChecks?.filter((tool) => tool.status === 'missing').map((tool) => tool.name)).toEqual([
      'cmake',
      'cCompiler',
    ]);
    expect(read.job.toolChecks?.find((tool) => tool.name === 'cmake')?.path).toBe(missingPath);
    expect(read.job.status).toBe('failed');
  });
  it('defaults old settings to automatic reading and persists explicit reader settings', async () => {
    const instance = await service();
    const initial = await instance.inspect(project);
    expect(initial.config.read).toEqual({ mode: 'auto', encoding: 'auto', powershellPath: '' });
    const read = { mode: 'direct', encoding: 'utf-8', powershellPath: '' } as const;
    await instance.save(project, { ...initial.config, read });
    expect((await (await service()).inspect(project)).config.read).toEqual(read);
  });
  it('repairs a legacy saved PowerShell path instead of failing to load the project', async () => {
    const legacy = defaultConfiguration();
    legacy.read = {
      mode: 'auto',
      encoding: 'auto',
      powershellPath: path.join(root, 'powershell.exe'),
    };
    await storeConfiguration(storage, project, legacy);
    const loaded = await (await service()).inspect(project);
    expect(loaded.config.read).toEqual({ mode: 'auto', encoding: 'auto', powershellPath: '' });
  });
  it('reuses the selected project reader settings for workspace discovery after restart', async () => {
    const instance = await service();
    await instance.discover(root);
    const initial = await instance.inspect(project);
    await instance.save(project, {
      ...initial.config,
      read: { mode: 'direct', encoding: 'utf-16le', powershellPath: '' },
    });
    await fs.mkdir(path.join(root, '.vscode'));
    await fs.writeFile(
      path.join(root, '.vscode', 'settings.json'),
      Buffer.from(JSON.stringify({ 'cmake.sourceDirectory': 'project with spaces' }), 'utf16le')
    );
    const reopened = await (await service()).discover(root);
    expect(reopened.selectedProjectPath).toBe(await fs.realpath(project));
  });
  it('rejects invalid reader options before saving them', async () => {
    const instance = await service();
    const initial = await instance.inspect(project);
    await expect(
      instance.save(project, { ...initial.config, read: { mode: 'direct', encoding: 'auto', powershellPath: 'x.ps1' } })
    ).rejects.toThrow('cmake.invalidConfiguration');
  });
  it('rejects a non-pwsh PowerShell path when saving', async () => {
    const instance = await service();
    const initial = await instance.inspect(project);
    await expect(
      instance.save(project, {
        ...initial.config,
        read: {
          mode: 'auto',
          encoding: 'auto',
          powershellPath: path.join(root, 'powershell.exe'),
        },
      })
    ).rejects.toThrow('cmake.invalidConfiguration');
  });
  it('reloads repaired variants without changing saved tool paths and only reveals an in-workspace file', async () => {
    const instance = await service();
    const file = path.join(project, 'cmake-variants.yaml');
    await fs.writeFile(file, 'mode: [');
    const invalid = await instance.inspect(project);
    await instance.save(project, {
      ...invalid.config,
      tools: { ...invalid.config.tools, cmake: path.join(toolsDir, 'cmake.exe') },
    });
    await fs.writeFile(file, 'mode: {choices: {normal: {}}}');
    const recovered = await instance.reload(project);
    expect(recovered.configurationError).toBeUndefined();
    expect(recovered.config.tools.cmake).toBe(path.join(toolsDir, 'cmake.exe'));
    expect(await instance.configurationPath(project)).toBe(await fs.realpath(file));
  });
  it('can save a repaired encoding when the replacement variants removed the old selections', async () => {
    const instance = await service();
    const file = path.join(project, 'cmake-variants.yaml');
    await fs.writeFile(file, 'mode: {choices: {old: {}}}');
    const initial = await instance.inspect(project);
    await instance.save(project, {
      ...initial.config,
      read: { mode: 'direct', encoding: 'utf-8', powershellPath: '' },
      selections: { mode: 'old' },
    });
    await fs.writeFile(file, Buffer.from('mode: {choices: {new: {short: "\u65b0"}}}', 'utf16le'));
    const invalid = await instance.inspect(project);
    expect(invalid.configurationError).toBeDefined();
    const saved = await instance.save(project, {
      ...invalid.config,
      read: { mode: 'direct', encoding: 'utf-16le', powershellPath: '' },
    });
    expect(saved.config.selections).toEqual({});
    expect(saved.selection).toEqual({ mode: 'new' });
    expect((await instance.inspect(project)).configurationError).toBeUndefined();
  });
  it('reconciles a stale selection even when the reader settings are unchanged', async () => {
    const instance = await service();
    const file = path.join(project, 'cmake-variants.yaml');
    await fs.writeFile(file, 'mode: {choices: {old: {}}}');
    const initial = await instance.inspect(project);
    const saved = await instance.save(project, { ...initial.config, selections: { mode: 'old' } });
    expect(saved.selection).toEqual({ mode: 'old' });
    await fs.writeFile(file, 'mode: {choices: {new: {short: "\u65b0"}}}');
    // Only the draft reconciliation can rescue this save: neither the reader settings nor the variants selection
    // changed in the payload, yet the new file no longer contains the saved choice.
    const reconciled = await instance.save(project, { ...saved.config, jobs: 4 });
    expect(reconciled.config.selections).toEqual({});
    expect(reconciled.selection).toEqual({ mode: 'new' });
    expect(reconciled.invalidSelections).toEqual(['mode=old']);
  });
  it('invalidates an earlier successful tool report as soon as a new check starts', async () => {
    let block = false;
    const instance = await service(async (request) => {
      if (block)
        return new Promise((_resolve, reject) => {
          const abort = () => reject(new Error('cmake.cancelled'));
          request.signal.addEventListener('abort', abort, { once: true });
          if (request.signal.aborted) abort();
        });
      return normalRunner(request);
    });
    await finish(instance, (await instance.start(project, 'check')).id);
    expect((await instance.inspect(project)).toolChecks?.every((tool) => tool.status === 'found')).toBe(true);
    block = true;
    const job = await instance.start(project, 'check');
    await instance.cancel(job.id);
    expect((await instance.inspect(project)).toolChecks).toBeUndefined();
  });
  it('does not reveal variants through a directory junction outside the workspace', async () => {
    const outside = path.join(root, 'outside');
    await fs.mkdir(outside);
    const file = path.join(outside, 'cmake-variants.yaml');
    await fs.writeFile(file, 'mode: {choices: {normal: {}}}');
    await fs.symlink(outside, path.join(project, '.vscode'), 'junction');
    await expect((await service()).configurationPath(project)).rejects.toThrow();
  });
  it('uses workspace variants for actual configure arguments after selecting a nested source', async () => {
    const calls: ProcessRequest[] = [];
    const instance = await service(async (request) => {
      calls.push(request);
      return normalRunner(request);
    });
    await fs.writeFile(
      path.join(root, 'cmake-variants.json'),
      JSON.stringify({
        meter: { choices: { unit: { settings: { UNIT_TEST: true, METER: '3P4W_CT' } } } },
      })
    );
    await instance.discover(root);
    const job = await instance.start(project, 'build');
    expect((await finish(instance, job.id)).job.status).toBe('succeeded');
    const configure = calls.find((call) => call.args.includes('-G'))!;
    expect(configure.args).toContain('-DUNIT_TEST=ON');
    expect(configure.args).toContain('-DMETER=3P4W_CT');
  });
  it('configures and builds the source root discovered inside a workspace', async () => {
    const calls: ProcessRequest[] = [];
    const instance = await service(async (request) => {
      calls.push(request);
      return normalRunner(request);
    });
    const found = await instance.inspect(root, true);
    const job = await instance.start(found.projectPath, 'build');
    expect((await finish(instance, job.id)).job.status).toBe('succeeded');
    expect(calls.find((call) => call.args.includes('-G'))?.args.at(-1)).toBe(await fs.realpath(project));
    expect(job.buildDirectory.startsWith(path.join(found.projectPath, 'build'))).toBe(true);
  });
  it('leases the configured executable for debugging and excludes GDB settings from build identity', async () => {
    const instance = await service();
    const initial = await instance.inspect(project);
    const debuggerDir = path.join(root, 'debugger bin');
    await fs.mkdir(debuggerDir);
    const gdbPath = path.join(debuggerDir, 'gdb.exe');
    await fs.writeFile(gdbPath, 'fake');
    const saved = await instance.save(project, { ...initial.config, gdbPath, runExecutable: 'meter.exe' });
    expect(saved.buildDirectory).toBe(initial.buildDirectory);
    await finish(instance, (await instance.start(project, 'configure')).id);
    await pe(path.join(saved.buildDirectory, 'meter.exe'));
    const target = await instance.acquireDebugTarget(project);
    await expect(instance.start(project, 'build')).rejects.toThrow('cmake.busy');
    await expect(instance.save(project, saved.config)).rejects.toThrow('cmake.busy');
    expect(target.gdbPath).toBe(await fs.realpath(gdbPath));
    expect(target.env.AIONUI_BACKEND_TOKEN).toBeUndefined();
    expect(target.env.PATH?.split(path.delimiter)[0]).toBe(await fs.realpath(toolsDir));
    target.release();
    target.release();
    await expect(instance.save(project, saved.config)).resolves.toBeDefined();
  });
  it('releases a failed debug acquisition and refuses unconfigured variants', async () => {
    const instance = await service();
    await expect(instance.acquireDebugTarget(project)).rejects.toThrow('cmake.notConfigured');
    await expect(instance.save(project, (await instance.inspect(project)).config)).resolves.toBeDefined();
  });

  it('allows reopening the same workspace during a running build but rejects rebinding it', async () => {
    const instance = await service(
      async (request) =>
        new Promise((_resolve, reject) => {
          request.signal.addEventListener('abort', () => reject(new Error('cmake.cancelled')), { once: true });
          if (request.signal.aborted) reject(new Error('cmake.cancelled'));
        })
    );
    await instance.discover(root);
    const job = await instance.start(project, 'check');
    try {
      expect((await instance.discover(root)).selectedProjectPath).toBe(await fs.realpath(project));
      expect((await instance.inspect(project)).latestJob?.id).toBe(job.id);
      await expect(instance.discover(project)).rejects.toThrow('cmake.busy');
    } finally {
      await instance.cancel(job.id);
    }
  });
  it('persists configuration outside the project and restores it in a new service', async () => {
    const first = await service();
    const inspected = await first.inspect(project);
    await first.save(project, { ...inspected.config, jobs: 7, selections: { buildType: 'Release' } });
    const restored = await (await service()).inspect(project);
    expect(restored.config.jobs).toBe(7);
    expect(restored.selection).toEqual({ buildType: 'Release' });
    expect(await fs.readdir(project)).toEqual(['CMakeLists.txt']);
  });
  it('records one-off job selections while preserving saved defaults', async () => {
    const instance = await service();
    const job = await instance.start(project, 'configure', { buildType: 'Release' });
    expect(job.selection).toEqual({ buildType: 'Release' });
    expect((await finish(instance, job.id)).job.selection).toEqual({ buildType: 'Release' });
    expect((await instance.inspect(project)).selection).toEqual({ buildType: 'Debug' });
  });
  it('recovers obsolete saved selections for inspection without persisting or hiding the latest job', async () => {
    const file = path.join(project, 'cmake-variants.yaml');
    await fs.writeFile(file, 'mode: {choices: {old: {short: Old}}}\nremoved: {choices: {x: {short: X}}}');
    const instance = await service();
    const initial = await instance.inspect(project);
    await instance.save(project, { ...initial.config, selections: { mode: 'old', removed: 'x' } });
    const previous = await finish(instance, (await instance.start(project, 'check')).id);
    await fs.writeFile(file, 'mode: {choices: {current: {short: Current}}}');
    const recovered = await instance.inspect(project);
    expect(recovered.invalidSelections).toEqual(['mode=old', 'removed=x']);
    expect(recovered.config.selections).toEqual({});
    expect(recovered.selection).toEqual({ mode: 'current' });
    expect(recovered.latestJob?.id).toBe(previous.job.id);
    await expect(instance.start(project, 'build')).rejects.toThrow(/selection/);
    await instance.save(project, recovered.config);
    expect((await finish(instance, (await instance.start(project, 'check')).id)).job.status).toBe('succeeded');
  });
  it('continues rejecting explicit invalid AI selections after inspection recovery', async () => {
    const instance = await service();
    const initial = await instance.inspect(project);
    await instance.save(project, { ...initial.config, selections: { buildType: 'Release' } });
    await fs.writeFile(path.join(project, 'cmake-variants.yaml'), 'buildType: {choices: {Debug: {buildType: Debug}}}');
    const recovered = await instance.inspect(project);
    await instance.save(project, recovered.config);
    await expect(instance.start(project, 'build', { buildType: 'Release' })).rejects.toThrow(/selection/);
    await expect(instance.start(project, 'build', { obsolete: 'x' })).rejects.toThrow(/selection/);
  });
  it('preserves flags while configuring and building in a managed isolated directory', async () => {
    const calls: ProcessRequest[] = [];
    await fs.writeFile(
      path.join(project, 'cmake-variants.yaml'),
      'buildType: {choices: {Debug: {buildType: Debug, settings: {CMAKE_C_FLAGS: "-m32 -Wall", METER: A}}}}'
    );
    const instance = await service(async (request) => {
      calls.push(request);
      return normalRunner(request);
    });
    const job = await instance.start(project, 'build');
    expect((await finish(instance, job.id)).job.status).toBe('succeeded');
    const configure = calls.find((call) => call.args.includes('-G'))!;
    expect(configure.args).toContain('-DCMAKE_C_FLAGS=-m32 -Wall');
    expect(configure.cwd).toBe(job.buildDirectory);
    expect(calls.some((call) => call.args.join(' ') === `--build . -- -j${cpuThreads()}`)).toBe(true);
  });
  it('rejects concurrent operations and releases its project lock after child exit', async () => {
    let release: (() => void) | undefined;
    let entered: (() => void) | undefined;
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const instance = await service(async (request) => {
      entered?.();
      await new Promise<void>((resolve) => {
        release = resolve;
        request.signal.addEventListener('abort', () => {}, { once: true });
      });
      if (request.signal.aborted) throw new Error('cmake.cancelled');
      return normalRunner(request);
    });
    const job = await instance.start(project, 'check');
    await waiting;
    await expect(instance.reload(project)).rejects.toThrow('cmake.busy');
    const cancelled = instance.cancel(job.id);
    await expect(instance.start(project, 'check')).rejects.toThrow(/busy/);
    release?.();
    await cancelled;
    expect(instance.read(job.id).job.status).toBe('cancelled');
  });
  it('fails a test operation before running CTest when no configured build exists', async () => {
    const instance = await service();
    const job = await instance.start(project, 'test');
    expect((await finish(instance, job.id)).job.error).toMatch(/notConfigured/);
  });
  it('fails rather than claiming success when CTest discovers no tests', async () => {
    const calls: ProcessRequest[] = [];
    const instance = await service(async (request) => {
      calls.push(request);
      if (request.args.includes('-N')) return { code: 0, output: 'Total Tests: 0' };
      return normalRunner(request);
    });
    await finish(instance, (await instance.start(project, 'configure')).id);
    const test = await finish(instance, (await instance.start(project, 'test')).id);
    expect(test.job.error).toMatch(/noTests/);
    expect(calls.some((call) => call.args.includes('--output-on-failure'))).toBe(false);
  });
  it('reports an unavailable compiler or failed 32-bit link probe', async () => {
    const instance = await service(async (request) =>
      request.args.includes('-m32') ? { code: 1, output: 'cannot find -lstdc++' } : normalRunner(request)
    );
    expect((await finish(instance, (await instance.start(project, 'configure')).id)).job.error).toMatch(/exit|probe/i);
    await fs.rm(path.join(toolsDir, 'gcc.exe'));
    expect((await finish(instance, (await instance.start(project, 'configure')).id)).job.error).toMatch(/toolNotFound/);
  });
  it('rejects a successful compiler that actually produced an x64 executable', async () => {
    const instance = await service(async (request) => {
      const result = await normalRunner(request);
      if (request.args.includes('-o')) await pe(request.args[request.args.indexOf('-o') + 1], 0x8664);
      return result;
    });
    expect((await finish(instance, (await instance.start(project, 'configure')).id)).job.error).toMatch(/architecture/);
  });
  it('does not run an executable outside the managed build tree', async () => {
    const instance = await service();
    const initial = await instance.inspect(project);
    await instance.save(project, { ...initial.config, runExecutable: path.join(root, 'outside.exe') });
    await pe(path.join(root, 'outside.exe'));
    await finish(instance, (await instance.start(project, 'configure')).id);
    expect((await finish(instance, (await instance.start(project, 'run')).id)).job.error).toMatch(/executablePath/);
  });
  it('runs only an explicitly selected existing PE executable inside the build tree', async () => {
    const calls: ProcessRequest[] = [];
    const instance = await service(async (request) => {
      calls.push(request);
      return normalRunner(request);
    });
    const initial = await instance.inspect(project);
    await instance.save(project, { ...initial.config, runExecutable: 'app.exe', runArguments: ['literal & argument'] });
    const configured = await finish(instance, (await instance.start(project, 'configure')).id);
    await pe(path.join(configured.job.buildDirectory, 'app.exe'));
    expect((await finish(instance, (await instance.start(project, 'run')).id)).job.status).toBe('succeeded');
    expect(calls.at(-1)?.args).toEqual(['literal & argument']);
    expect(calls.at(-1)?.env.AIONUI_BACKEND_TOKEN).toBeUndefined();
  });
  it('bounds logs with absolute cursors and retains the latest job in inspect', async () => {
    const instance = await service(
      async (request) => {
        request.onOutput('x'.repeat(3000));
        return normalRunner(request);
      },
      { maxLogChars: 1024 }
    );
    const job = await instance.start(project, 'check');
    await finish(instance, job.id);
    const read = instance.read(job.id, 0);
    expect(read.output.length).toBeLessThanOrEqual(1024);
    expect(read.truncated).toBe(true);
    expect((await instance.inspect(project)).latestJob?.id).toBe(job.id);
    expect(instance.read(job.id, read.cursor).output).toBe('');
  });
  it('exposes at most the log limit while the job is still writing', async () => {
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    let writing = true;
    const instance = await service(
      async (request) => {
        if (writing) {
          for (let index = 0; index < 150; index++) request.onOutput(`line ${index}\n`);
          writing = false;
          await blocked;
        }
        return normalRunner(request);
      },
      { maxLogChars: 1024 }
    );
    const job = await instance.start(project, 'check');
    await expect.poll(() => writing).toBe(false);
    const read = instance.read(job.id, 0);
    release();
    expect([read.output.length, read.output.endsWith('line 149\n'), read.truncated]).toEqual([1024, true, true]);
  });
  it('keeps cursors exact after the log is trimmed in batches', async () => {
    const instance = await service(
      async (request) => {
        for (let index = 0; index < 400; index++) request.onOutput(`line ${index}\n`);
        return normalRunner(request);
      },
      { maxLogChars: 1024 }
    );
    const job = await instance.start(project, 'check');
    const all = await finish(instance, job.id);
    const tail = instance.read(job.id, all.cursor - 10);
    expect([tail.output, tail.truncated]).toEqual([all.output.slice(-10), false]);
  });
  it('limits completed job retention without evicting running operations', async () => {
    const instance = await service(normalRunner, { maxCompletedJobs: 2 });
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const job = await instance.start(project, 'check');
      ids.push(job.id);
      await finish(instance, job.id);
    }
    expect(() => instance.read(ids[0])).toThrow(/jobNotFound/);
    expect(instance.read(ids[2]).job.status).toBe('succeeded');
  });
  it('rejects build-directory junctions escaping the project root', async () => {
    await fs.mkdir(path.join(root, 'outside'));
    await fs.symlink(path.join(root, 'outside'), path.join(project, 'build'), 'junction');
    await expect((await service()).inspect(project)).rejects.toThrow(/buildPath/);
    expect(await fs.readdir(path.join(root, 'outside'))).toEqual([]);
  });
  it('rejects older CMake versions before configuring', async () => {
    const instance = await service(async (request) =>
      request.executable.includes('cmake') && request.args.includes('--version')
        ? { code: 0, output: 'cmake version 3.4.3' }
        : normalRunner(request)
    );
    expect((await finish(instance, (await instance.start(project, 'configure')).id)).job.error).toMatch(/version/);
  });
  it('uses a new build directory when a tool is replaced at the same path', async () => {
    const instance = await service();
    const before = await instance.inspect(project);
    await fs.writeFile(path.join(toolsDir, 'gcc.exe'), 'updated compiler binary');
    expect((await instance.inspect(project)).buildDirectory).not.toBe(before.buildDirectory);
  });
  it('does not require C++ for a C-only project but does for project named C', async () => {
    const instance = await service();
    await fs.rm(path.join(toolsDir, 'g++.exe'));
    await fs.writeFile(path.join(project, 'CMakeLists.txt'), 'project(test LANGUAGES C)');
    expect((await finish(instance, (await instance.start(project, 'configure')).id)).job.status).toBe('succeeded');
    await fs.writeFile(path.join(project, 'CMakeLists.txt'), 'project(C)');
    expect((await finish(instance, (await instance.start(project, 'configure')).id)).job.error).toMatch(/cxxCompiler/);
  });
  it('reads the project languages from a CMakeLists.txt with GBK comments', async () => {
    const instance = await service();
    await fs.rm(path.join(toolsDir, 'g++.exe'));
    // "# 电表固件" in GBK is not valid UTF-8; only the ASCII declaration matters.
    const comment = Buffer.from([0x23, 0x20, 0xb5, 0xe7, 0xb1, 0xed, 0xb9, 0xcc, 0xbc, 0xfe, 0x0a]);
    await fs.writeFile(
      path.join(project, 'CMakeLists.txt'),
      Buffer.concat([comment, Buffer.from('project(meter LANGUAGES C)\n')])
    );
    expect((await finish(instance, (await instance.start(project, 'configure')).id)).job.status).toBe('succeeded');
  });
  it('does not launch a job racing service shutdown', async () => {
    let calls = 0;
    const instance = await service(async (request) => {
      calls++;
      return normalRunner(request);
    });
    const starting = instance.start(project, 'check');
    await instance.dispose();
    await expect(starting).rejects.toThrow(/disposed/);
    expect(calls).toBe(0);
  });
  it('shares a lock for project aliases resolved to the same canonical root', async () => {
    const alias = path.join(root, 'alias');
    await fs.symlink(project, alias, 'junction');
    const instance = await service(
      async (request) =>
        new Promise((_resolve, reject) => {
          request.signal.addEventListener('abort', () => reject(new Error('cmake.cancelled')), { once: true });
          if (request.signal.aborted) reject(new Error('cmake.cancelled'));
        })
    );
    const job = await instance.start(project, 'check');
    await expect(instance.start(alias, 'check')).rejects.toThrow(/busy/);
    await instance.cancel(job.id);
  });
});

describe('CMake tool check history', () => {
  const historyFile = () => path.join(project, '.woody', 'cmake', 'history.json');
  const recording = async (): Promise<{ instance: CmakeService; calls: ProcessRequest[] }> => {
    const calls: ProcessRequest[] = [];
    const instance = await service(async (request) => {
      calls.push(request);
      return normalRunner(request);
    });
    return { instance, calls };
  };
  const run = async (instance: CmakeService, action: 'build' | 'configure'): Promise<CmakeJobRead> => {
    const read = await finish(instance, (await instance.start(project, action)).id);
    expect(read.job.status).toBe('succeeded');
    return read;
  };
  const checked = (calls: ProcessRequest[]) => ({
    versions: calls.filter((call) => call.args.includes('--version')).length,
    probes: calls
      .filter((call) => call.args.includes('-o'))
      .map((call) => path.extname(call.args[call.args.indexOf('-o') - 1])),
    configured: calls.some((call) => call.args.includes('-G')),
    built: calls.some((call) => call.args[0] === '--build'),
  });

  it('checks the tools once, then builds straight away until Configure checks again', async () => {
    const { instance, calls } = await recording();
    await run(instance, 'build');
    expect(checked(calls)).toEqual({ versions: 5, probes: ['.c', '.cpp'], configured: true, built: true });
    const history = JSON.parse(await fs.readFile(historyFile(), 'utf8'));
    expect(history.version).toBe(1);
    expect(history.checks).toHaveLength(1);
    expect(history.checks[0]).toMatchObject({
      compilers: ['cCompiler', 'cxxCompiler'],
      versions: { cmake: 'cmake version 3.5.0' },
    });
    expect(Object.keys(history.checks[0].versions).toSorted()).toEqual([
      'cCompiler',
      'cmake',
      'ctest',
      'cxxCompiler',
      'make',
    ]);
    expect(await fs.readFile(path.join(project, '.woody', 'cmake', '.gitignore'), 'utf8')).toContain('\n*\n');

    calls.length = 0;
    const second = await run(instance, 'build');
    expect(checked(calls)).toEqual({ versions: 0, probes: [], configured: false, built: true });
    expect(second.output).toContain('reusing the check passed at');

    calls.length = 0;
    await run(instance, 'configure');
    expect(checked(calls)).toEqual({ versions: 5, probes: ['.c', '.cpp'], configured: true, built: false });
    expect(JSON.parse(await fs.readFile(historyFile(), 'utf8')).checks).toHaveLength(1);
  });

  it('checks again when a tool changes or the project starts using another compiler', async () => {
    await fs.writeFile(path.join(project, 'CMakeLists.txt'), 'project(test LANGUAGES C)');
    const { instance, calls } = await recording();
    await run(instance, 'build');
    expect(checked(calls).probes).toEqual(['.c']);

    calls.length = 0;
    await fs.writeFile(path.join(project, 'CMakeLists.txt'), 'project(test LANGUAGES C CXX)');
    await run(instance, 'build');
    expect(checked(calls).probes).toEqual(['.c', '.cpp']);

    calls.length = 0;
    await fs.writeFile(path.join(toolsDir, 'gcc.exe'), 'updated compiler binary');
    await run(instance, 'build');
    expect(checked(calls)).toMatchObject({ versions: 5, configured: true });
    expect(JSON.parse(await fs.readFile(historyFile(), 'utf8')).checks).toHaveLength(2);
  });

  it('configures again when the build directory lost its cache but the check is still valid', async () => {
    const { instance, calls } = await recording();
    const first = await run(instance, 'build');
    await fs.rm(path.join(first.job.buildDirectory, 'CMakeCache.txt'));
    calls.length = 0;
    await run(instance, 'build');
    expect(checked(calls)).toEqual({ versions: 0, probes: [], configured: true, built: true });
  });

  it('checks again over an unreadable history and still builds when the result cannot be saved', async () => {
    await fs.mkdir(path.dirname(historyFile()), { recursive: true });
    await fs.writeFile(historyFile(), 'not json');
    const { instance, calls } = await recording();
    await run(instance, 'build');
    expect(checked(calls).versions).toBe(5);
    expect(JSON.parse(await fs.readFile(historyFile(), 'utf8')).checks).toHaveLength(1);

    await fs.rm(path.join(project, '.woody'), { recursive: true });
    await fs.writeFile(path.join(project, '.woody'), 'a file, not a folder');
    calls.length = 0;
    const read = await run(instance, 'build');
    expect(checked(calls).versions).toBe(5);
    expect(read.output).toContain('Tool check not saved to .woody/cmake/history.json');
  });
});

describe('CMake parallel jobs', () => {
  const settingsFile = async (): Promise<string> => {
    const [name] = (await fs.readdir(storage)).filter((file) => file.endsWith('.json'));
    return path.join(storage, name);
  };

  it('builds and tests with one job per CPU thread by default and with the chosen number otherwise', async () => {
    const calls: ProcessRequest[] = [];
    const instance = await service(async (request) => {
      calls.push(request);
      return normalRunner(request);
    });
    const inspected = await instance.inspect(project);
    expect(inspected.config.jobs).toBe(0);
    expect(inspected.cpuThreads).toBe(cpuThreads());
    expect((await finish(instance, (await instance.start(project, 'build')).id)).job.status).toBe('succeeded');
    expect(calls.at(-1)!.args).toEqual(['--build', '.', '--', `-j${cpuThreads()}`]);

    await instance.save(project, { ...inspected.config, jobs: 3 });
    calls.length = 0;
    expect((await finish(instance, (await instance.start(project, 'build')).id)).job.status).toBe('succeeded');
    expect(calls.at(-1)!.args).toEqual(['--build', '.', '--', '-j3']);
    expect((await finish(instance, (await instance.start(project, 'test')).id)).job.status).toBe('succeeded');
    expect(calls.at(-1)!.args).toEqual(['--output-on-failure', '-j', '3']);
  });

  it('reads the old default of two jobs as automatic once, and keeps a two chosen later', async () => {
    await storeConfiguration(storage, project, { ...defaultConfiguration(), jobs: 2 });
    const file = await settingsFile();
    const { format: _format, ...legacy } = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify(legacy));
    const instance = await service();
    const migrated = await instance.inspect(project);
    expect(migrated.config.jobs).toBe(0);

    await instance.save(project, { ...migrated.config, jobs: 2 });
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toMatchObject({ jobs: 2, format: 2 });
    expect((await (await service()).inspect(project)).config.jobs).toBe(2);
  });

  it('keeps other job counts from old settings files', async () => {
    await storeConfiguration(storage, project, { ...defaultConfiguration(), jobs: 6 });
    const file = await settingsFile();
    const { format: _format, ...legacy } = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify(legacy));
    expect((await (await service()).inspect(project)).config.jobs).toBe(6);
  });
});
