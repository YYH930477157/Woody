import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCodebaseMemoryService } from '@/process/services/codebaseMemory/service';

const bundle = path.resolve('resources/bundled-mcp/codebase-memory');
const binaryPath = path.join(bundle, 'bin/win32-x64/codebase-memory-mcp.exe');
const { identity } = createRequire(import.meta.url)(path.join(bundle, 'runtime.cjs'));

/**
 * The unit tests stand in for the indexer; these run the bundled one, so a query it refuses or a
 * rule it reads differently fails here. The binary is not in Git: without it they are skipped.
 */
describe.skipIf(process.platform !== 'win32' || !fs.existsSync(binaryPath))('the bundled indexer', () => {
  let root: string;
  let repo: string;
  let service: ReturnType<typeof createCodebaseMemoryService>;
  const opened: string[] = [];
  const write = (name: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), text);
  };
  const processes = () =>
    fs.readdirSync(identity(repo, path.join(root, 'cache')).cache).filter((name) => name.startsWith('kept-'));
  async function index() {
    await service.start(repo);
    let status = await service.get(repo);
    // expect.poll is not available while the suite is being prepared.
    /* eslint-disable no-await-in-loop */
    while (status.phase === 'running') {
      await new Promise((resolve) => setTimeout(resolve, 100));
      status = await service.get(repo);
    }
    /* eslint-enable no-await-in-loop */
    expect(status.phase, status.error).toBe('succeeded');
  }

  beforeAll(async () => {
    // The indexer refuses a cache in the temporary folder.
    const home = path.join(process.env.LOCALAPPDATA as string, 'Woody');
    fs.mkdirSync(home, { recursive: true });
    root = fs.mkdtempSync(path.join(home, 'cbm-integration-'));
    repo = fs.realpathSync.native(fs.mkdirSync(path.join(root, '示例 firmware'), { recursive: true }) as string);
    write('app/tick.c', 'int g_tickCount;\nint TICK_Get(void)\n{\n    return g_tickCount;\n}\n');
    write(
      'app/sensor.c',
      'int TICK_Get(void);\nstatic int scale(int v)\n{\n    return v * 2;\n}\nint SENSOR_Read(void)\n{\n    return scale(TICK_Get());\n}\n'
    );
    write('上位机/pc_tool.c', 'int PC_Tool(void)\n{\n    return 1;\n}\n');
    write(
      '.woody/experts.json',
      JSON.stringify({
        version: 1,
        experts: [
          { id: 'sensor', name: 'Sensor', summary: 'Reads the sensor.', paths: ['app/sensor.c'] },
          { id: 'tick', name: 'Tick', summary: 'Counts ticks.', paths: ['app/tick.c'] },
        ],
        shared: [],
      })
    );
    service = createCodebaseMemoryService({
      binaryPath,
      adapterPath: path.join(bundle, 'index.cjs'),
      cacheRoot: path.join(root, 'cache'),
      skillPath: 'skill',
      keepIndexer: true,
      openExternal: async (url: string) => void opened.push(url),
    });
    await service.save(repo, { version: 1, enabled: true, mode: 'full', excludePaths: ['上位机'] });
    await index();
  }, 90000);
  afterAll(async () => {
    await service?.dispose();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 });
  }, 30000);

  it('lists the calls between modules for the dependency graph', async () => {
    const { graph } = await service.inspect(repo);
    expect(graph.callsError).toBeUndefined();
    expect(graph.edges).toEqual([
      expect.objectContaining({ from: 'expert:sensor', to: 'expert:tick', kind: 'call', count: 1 }),
    ]);
  }, 30000);

  it('leaves out an excluded folder with a Chinese name', async () => {
    const { files } = await service.inspect(repo);
    expect(files.map((file) => file.path).toSorted()).toEqual(['app/sensor.c', 'app/tick.c']);
  }, 30000);

  it('shows the visualization beside the kept indexer, whichever of them came first', async () => {
    await service.inspectSymbol(repo, 'TICK_Get');
    expect(processes()).toHaveLength(1);
    await service.openLens(repo);
    const page = async () => (await fetch(opened.at(-1) as string)).status;
    expect(await page()).toBe(200);
    // The next kept indexer stores its settings again while the page is still open.
    await service.inspectSymbol(repo, 'TICK_Get');
    expect(await page()).toBe(200);
  }, 60000);

  it('answers from the new index after a rebuild', async () => {
    write('app/added.c', 'int ADDED_Later(void)\n{\n    return 3;\n}\n');
    await index();
    const { matches } = await service.inspectSymbol(repo, 'ADDED_Later');
    expect(matches).toEqual([expect.objectContaining({ name: 'ADDED_Later', file: 'app/added.c' })]);
  }, 90000);
});
