import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEmbeddedCode } from '@process/services/cmake/workspace/compiled';
import { compileStatus } from '@process/services/cmake/workspace/compiled/describe';
import { embeddedTargets, readTarget } from '@process/services/cmake/workspace/compiled/projects';

let root: string;
const at = (name: string) => path.join(root, ...name.split('/'));
const write = async (name: string, text: string) => {
  await fs.mkdir(path.dirname(at(name)), { recursive: true });
  await fs.writeFile(at(name), text);
};

const controls = (level: string, define: string, include = '', misc = '') =>
  `<${level}ArmAds><Cads><VariousControls><MiscControls>${misc}</MiscControls><Define>${define}</Define><Undefine></Undefine><IncludePath>${include}</IncludePath></VariousControls></Cads></${level}ArmAds>`;
const keilTarget = (
  name: string,
  define: string
) => `<Target><TargetName>${name}</TargetName><ToolsetName>ARM-ADS</ToolsetName><uAC6>0</uAC6>
<TargetOption><TargetCommonOption><OutputDirectory>.\\Objects\\</OutputDirectory><OutputName>demo</OutputName></TargetCommonOption>${controls('Target', define, '..\\inc;..\\drv', '--c99 -DFROM_MISC=3')}</TargetOption>
<Groups><Group><GroupName>App</GroupName><Files>
<File><FileName>log.c</FileName><FileType>1</FileType><FilePath>..\\src\\log.c</FilePath><FileOption><CommonProperty><IncludeInBuild>2</IncludeInBuild></CommonProperty>${controls('File', 'ONLY_LOG')}</FileOption></File>
<File><FileName>old.c</FileName><FileType>1</FileType><FilePath>..\\src\\old.c</FilePath><FileOption><CommonProperty><IncludeInBuild>0</IncludeInBuild></CommonProperty></FileOption></File>
<File><FileName>start.s</FileName><FileType>2</FileType><FilePath>..\\src\\start.s</FilePath></File>
</Files></Group><Group><GroupName>Off</GroupName><GroupOption><CommonProperty><IncludeInBuild>0</IncludeInBuild></CommonProperty></GroupOption><Files>
<File><FileName>off.c</FileName><FileType>1</FileType><FilePath>..\\src\\off.c</FilePath></File></Files></Group></Groups></Target>`;
const KEIL = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?><Project><Targets>${keilTarget('Single phase', 'PHASES=1, NAME=&quot;a b&quot;')}${keilTarget('Three phase', 'PHASES=3')}</Targets></Project>`;

const icc = (defines: string[], include: string) =>
  `<settings><name>ICCARM</name><data>${'<option><name>CCDefines</name>'}${defines.map((entry) => `<state>${entry}</state>`).join('')}</option><option><name>CCIncludePath2</name><state>${include}</state></option></data></settings>`;
const IAR = `<?xml version="1.0" encoding="UTF-8"?><project><configuration><name>Debug</name><settings><name>General</name><data><option><name>ExePath</name><state>Debug\\Exe</state></option></data></settings>${icc(['PHASES=3', ''], '$PROJ_DIR$\\..\\inc')}</configuration>
<configuration><name>Release</name>${icc(['PHASES=1'], '$PROJ_DIR$\\..\\inc')}</configuration>
<group><name>App</name><group><name>Inner</name>
<file><name>$PROJ_DIR$\\..\\src\\log.c</name><configuration><name>Debug</name>${icc(['PHASES=9'], '$PROJ_DIR$\\..\\drv')}</configuration></file></group>
<file><name>$PROJ_DIR$\\..\\src\\old.c</name><excluded><configuration>Debug</configuration></excluded></file></group>
<file><name>$PROJ_DIR$\\..\\src\\off.c</name></file></project>`;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'embedded-'));
  await write('inc/config.h', '#if PHASES == 3\n#define L2 1\n#endif\n');
  await write('src/log.c', '#include "config.h"\n#ifdef L2\nint l2;\n#endif\n#ifdef ONLY_LOG\nint only;\n#endif\n');
  await write('src/old.c', 'int old;\n');
});
afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const names = (units: { file: string }[]) => units.map(({ file }) => path.basename(file));

describe('Keil projects', () => {
  beforeEach(() => write('mdk/demo.uvprojx', KEIL));

  it('lists the targets and the files each one compiles', async () => {
    const targets = await embeddedTargets(root);
    expect(targets.map(({ label }) => label)).toEqual([
      'Keil mdk/demo.uvprojx: Single phase',
      'Keil mdk/demo.uvprojx: Three phase',
    ]);
    const { units, output } = await readTarget(targets[0]);
    expect(names(units)).toEqual(['log.c']);
    expect(output).toBe(at('mdk/Objects/demo.axf'));
    expect(units[0]).toMatchObject({ compiler: 'keil-armcc', directory: at('mdk') });
    expect(units[0].args).toEqual([
      '-DPHASES=1',
      '-DNAME="a b"',
      '-DFROM_MISC=3',
      '-D__UVISION_VERSION=538',
      '-DONLY_LOG',
      `-I${path.join('..', 'inc')}`,
      `-I${path.join('..', 'drv')}`,
    ]);
  });

  it('adds what the last build passed for its device pack', async () => {
    await write(
      'mdk/Objects/demo_Three phase.dep',
      "Dependencies for Project 'demo', Target 'Three phase': (DO NOT MODIFY !)\r\nF (..\\src\\log.c)(0x5CB8A2E8)(--c99 -c --cpu Cortex-M4\r\n\r\n-I.\\RTE\\_Three_phase\r\n\r\n-DDEVICE_X -o .\\objects\\log.o)\r\nI (..\\inc\\config.h)(0x5CB8A2E8)\r\n"
    );
    const [single, three] = await embeddedTargets(root);
    expect((await readTarget(three)).units[0].args).toContain('-DDEVICE_X');
    expect((await readTarget(single)).units[0].args).not.toContain('-DDEVICE_X');
  });

  describe('with a last build that knows more than the project', () => {
    const lastBuild = async (age: number) => {
      await write(
        'mdk/demo.uvprojx',
        KEIL.replaceAll('<OutputDirectory>', '<Device>STM32F407VG</Device><OutputDirectory>')
      );
      await write(
        'mdk/Objects/demo_Three phase.dep',
        "Dependencies for Project 'demo', Target 'Three phase': (DO NOT MODIFY !)\r\nF (..\\src\\log.c)(0x5CB8A2E8)(--c99 -c -DPHASES=1 -DOLD_OPTION -D__PACK -DSTM32F40_41xxx -I..\\inc -I..\\pack -o .\\objects\\log.o)\r\n"
      );
      const time = new Date(Date.now() - age);
      await fs.utimes(at('mdk/Objects/demo_Three phase.dep'), time, time);
      const { units } = await readTarget((await embeddedTargets(root))[1]);
      return units[0].args.slice(units[0].args.indexOf('-DONLY_LOG') + 1);
    };
    const folders = ['inc', 'drv', 'pack'].map((name) => `-I${path.join('..', name)}`);

    it('holds on to the settings of the project', async () => {
      expect(await lastBuild(-60_000)).toEqual(['-DOLD_OPTION', '-D__PACK', '-DSTM32F40_41xxx', ...folders]);
    });

    it('is not sure of a macro that may have been taken out since', async () => {
      expect(await lastBuild(3_600_000)).toEqual(['-?OLD_OPTION', '-D__PACK', '-DSTM32F40_41xxx', ...folders]);
    });
  });

  it('keeps the order of definitions, and the compiler the project was made with', async () => {
    const target = keilTarget('Only', 'PHASES=3')
      .replace('-DFROM_MISC=3', '-UPHASES')
      .replace('ONLY_LOG', 'PHASES=1')
      .replace('<uAC6>', '<pCCUsed>5060061::V5.06 update 1 (build 61)::ARMCC</pCCUsed><uAC6>');
    await write('mdk/demo.uvprojx', `<Project><Targets>${target}</Targets></Project>`);
    const { units } = await readTarget((await embeddedTargets(root))[0]);
    expect(units[0].args.filter((arg) => /^-[DU]/.test(arg))).toEqual([
      '-DPHASES=3',
      '-UPHASES',
      '-D__UVISION_VERSION=538',
      '-D__ARMCC_VERSION=5060061',
      '-DPHASES=1',
    ]);
  });

  it('tells the targets apart line by line', async () => {
    const states = await Promise.all(
      (await embeddedTargets(root)).map((target) =>
        createEmbeddedCode(target, root).lines(
          [
            { file: at('src/log.c'), line: 3 },
            { file: at('src/log.c'), line: 6 },
            { file: at('src/old.c'), line: 1 },
          ],
          5000
        )
      )
    );
    expect(states.map((lines) => lines.map(({ state }) => state))).toEqual([
      ['skipped', 'compiled', 'unused'],
      ['compiled', 'compiled', 'unused'],
    ]);
  });
});

describe('IAR projects', () => {
  it('reads nested groups, files left out of a configuration, and settings of a file', async () => {
    await write('iar/demo.ewp', IAR);
    const [debug, release] = await embeddedTargets(root);
    expect(debug.label).toBe('IAR iar/demo.ewp: Debug');
    const { units, output } = await readTarget(debug);
    expect(units.map(({ file, args }) => [path.basename(file), ...args])).toEqual([
      ['off.c', '-DPHASES=3', `-I${at('inc')}`],
      ['log.c', '-DPHASES=9', `-I${at('drv')}`],
    ]);
    expect(output).toBe(at('iar/Debug/Exe'));
    expect(names((await readTarget(release)).units)).toEqual(['off.c', 'old.c', 'log.c']);
  });

  it('does not call code left out when another file that reads it cannot be told', async () => {
    await write('iar/demo.ewp', IAR);
    await write('src/shared.h', '#ifdef EXTRA\nint extra;\n#else\nint plain;\n#endif\n');
    await write('src/off.c', '#include "gone.h"\n#include "shared.h"\n');
    await write('src/log.c', '#include "shared.h"\n');
    const code = createEmbeddedCode((await embeddedTargets(root))[0], root);
    const places = [2, 4].map((line) => ({ file: at('src/shared.h'), line }));
    expect((await code.lines(places, 5000)).map(({ state }) => state)).toEqual(['unknown', 'compiled']);
    expect((await compileStatus(code, { projectPath: root, macro: 'EXTRA' })).text).toMatch(
      /EXTRA: whether it is defined, or as what, cannot be told/
    );
  });

  it('passes over a project file that cannot be read', async () => {
    await write('iar/broken.ewp', 'not a project');
    expect(await embeddedTargets(root)).toEqual([]);
  });
});
