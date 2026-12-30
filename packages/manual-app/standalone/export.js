/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Puts the manual program into a repository of its own, with the files of Woody it uses and no others.
 *
 * Woody and the program share one core, which is worked on here: run this again after a change, and commit there.
 *
 *   node packages/manual-app/standalone/export.js <folder of the other repository>
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '../../..');
const APP = 'packages/manual-app';
const ALIASES = {
  '@/': 'packages/desktop/src/',
  '@process/': 'packages/desktop/src/process/',
  '@renderer/': 'packages/desktop/src/renderer/',
  '@worker/': 'packages/desktop/src/process/worker/',
};
const WORKSPACES = { '@aionui/web-host': 'packages/web-host/src/index.ts' };
/** Taken over as they are, beside what the program imports. */
const FILES = [
  '.gitattributes',
  '.oxfmtrc.json',
  '.oxlintrc.json',
  'LICENSE',
  'docs/prds/workspaces/manual-app.md',
  'docs/prds/workspaces/user-manual.md',
  'packages/desktop/src/renderer/types.d.ts',
  'packages/shared-scripts/package.json',
  'packages/web-host/package.json',
  'resources/bundled-mcp/todo-mcp/index.js',
  'scripts/prepareAioncore.js',
  'scripts/resolveAioncoreVersion.js',
  'tests/vitest.dom.setup.ts',
  'tests/vitest.setup.ts',
  'tsconfig.json',
  'uno.config.ts',
  'vitest.config.ts',
];
const FOLDERS = [APP, 'packages/shared-scripts/src', 'resources/manual-app'];
/** Of these, the tests that need nothing the program does not have. */
const TESTS = ['tests/unit/manualApp', 'tests/unit/todo/manual', 'tests/unit/todo/docStandards', 'tests/unit/process'];
const TOOLS = [
  '@testing-library/jest-dom',
  '@testing-library/react',
  '@types/node',
  '@types/react',
  '@types/react-dom',
  'electron',
  'electron-builder',
  'electron-vite',
  'jsdom',
  'oxfmt',
  'oxlint',
  'typescript',
  'unocss',
  'unocss-preset-extra',
  'vite',
  'vitest',
];
const GITIGNORE = ['node_modules/', 'out-manual/', 'resources/bundled-aioncore*/', 'coverage/', '*.log', ''].join('\n');

/** The user guide: written next to this script, read in `docs/guide` over there. */
const GUIDE = path.join(__dirname, 'guide');

const slashes = (file) => file.replace(/\\/g, '/');
const absolute = (file) => path.join(root, file);
const isFile = (file) => fs.statSync(absolute(file), { throwIfNoEntry: false })?.isFile() ?? false;
const filesIn = (folder) =>
  fs
    .readdirSync(absolute(folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => slashes(path.relative(root, path.join(entry.parentPath, entry.name))))
    .filter((file) => !file.includes('node_modules/') && !file.startsWith(`${APP}/standalone/`));

/** The names in the imports of a file. */
function importsOf(file) {
  const text = fs.readFileSync(absolute(file), 'utf8');
  if (/\.[cm]?[jt]sx?$/.test(file)) return ts.preProcessFile(text, true, true).importedFiles.map((one) => one.fileName);
  if (!file.endsWith('.css')) return [];
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  const named = [...css.matchAll(/@import\s+['"]([^'"]+)|url\(\s*['"]?([^'")]+)|\bfrom\s+['"]([^'"]+)/g)].map(
    ([, imported, linked, composed]) => imported ?? linked ?? composed
  );
  return named
    .filter((name) => !/^(?:data:|https?:|#)/.test(name))
    .map((name) => (/^[.@/]/.test(name) ? name : `./${name}`));
}

/** The file of the repo an import means; null for a package. */
function resolved(name, from) {
  const [plain] = name.split('?');
  if (WORKSPACES[plain]) return WORKSPACES[plain];
  const alias = Object.keys(ALIASES).find((start) => plain.startsWith(start));
  if (!alias && !plain.startsWith('.')) return null;
  const base = alias ? ALIASES[alias] + plain.slice(alias.length) : slashes(path.join(path.dirname(from), plain));
  const endings = ['', '.ts', '.tsx', '.d.ts', '.js', '.json', '/index.ts', '/index.tsx', '/index.js'];
  const found = endings.map((ending) => base + ending).find(isFile) ?? [base.replace(/\.js$/, '.ts')].find(isFile);
  return found ?? undefined;
}

/** Everything reached from `starts`, with the packages used on the way. */
function reach(starts) {
  const files = new Set();
  const packages = new Set();
  const missing = [];
  const open = [...starts];
  while (open.length > 0) {
    const file = open.pop();
    if (files.has(file)) continue;
    files.add(file);
    for (const name of importsOf(file)) {
      const target = resolved(name, file);
      if (target) open.push(target);
      else if (target === undefined) missing.push(`${file}: ${name}`);
      else if (!/^(?:node:|virtual:)/.test(name)) packages.add(/^(?:@[^/]+\/)?[^/]+/.exec(name)[0]);
    }
  }
  return { files, packages, missing };
}

const isTest = (file) => /\.test\.tsx?$/.test(file);
const isNeeded = (file) => file.startsWith('tests/') || FILES.includes(file);

function collect() {
  const starts = [...FILES, ...FOLDERS.flatMap(filesIn)].filter((file) => file !== 'vitest.config.ts');
  const program = reach(starts);
  if (program.missing.length > 0) throw new Error(`Imports that lead nowhere:\n${program.missing.join('\n')}`);
  const tests = TESTS.flatMap(filesIn)
    .filter(isTest)
    .map((file) => reach([file]))
    .filter(
      ({ files, missing }) => missing.length === 0 && [...files].every((one) => program.files.has(one) || isNeeded(one))
    );
  const files = new Set([...program.files, 'vitest.config.ts', ...tests.flatMap((test) => [...test.files])]);
  const packages = new Set([...program.packages, ...tests.flatMap((test) => [...test.packages])]);
  return { files: [...files].toSorted(), packages };
}

/** The very versions Woody is built with. */
const versionOf = (name) => {
  const file = path.join(root, 'node_modules', name, 'package.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).version : null;
};

function manifest(packages) {
  const woody = JSON.parse(fs.readFileSync(absolute('package.json'), 'utf8'));
  const app = JSON.parse(fs.readFileSync(absolute(`${APP}/package.json`), 'utf8'));
  const known = { ...woody.dependencies, ...woody.devDependencies };
  const wanted = (names) =>
    Object.fromEntries(
      [...names]
        .filter((name) => known[name] && versionOf(name))
        .toSorted()
        .map((name) => [name, versionOf(name)])
    );
  const tools = new Set([...TOOLS, ...[...packages].map((name) => `@types/${name}`)]);
  return {
    name: 'woody-manual',
    version: app.version,
    private: true,
    description: app.description,
    license: 'Apache-2.0',
    type: 'commonjs',
    workspaces: ['packages/manual-app', 'packages/shared-scripts', 'packages/web-host'],
    scripts: {
      'start-manual': woody.scripts['start-manual'],
      'build-manual': woody.scripts['build-manual'],
      test: 'vitest run',
      typecheck: 'tsc --noEmit',
      lint: 'oxlint',
      format: 'oxfmt',
    },
    dependencies: wanted([...packages].filter((name) => !tools.has(name))),
    devDependencies: wanted(tools),
    resolutions: woody.resolutions,
    engines: woody.engines,
    aioncoreRepo: woody.aioncoreRepo,
    aioncoreVersion: woody.aioncoreVersion,
  };
}

function main() {
  const target = process.argv[2] && path.resolve(process.argv[2]);
  if (!target || !fs.existsSync(path.join(target, '.git'))) throw new Error('Name the folder of a Git repository.');
  if (path.relative(target, root) === '') throw new Error('This is the folder of Woody itself.');
  const { files, packages } = collect();
  const written = {
    '.gitignore': GITIGNORE,
    'README.md': fs.readFileSync(path.join(__dirname, 'README.md')),
    'package.json': `${JSON.stringify(manifest(packages), null, 2)}\n`,
    ...Object.fromEntries(
      fs
        .readdirSync(GUIDE, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(entry.parentPath, entry.name))
        .map((file) => [`docs/guide/${slashes(path.relative(GUIDE, file))}`, fs.readFileSync(file)])
    ),
  };
  const kept = new Set([...files, ...Object.keys(written), 'bun.lock']);
  const git = (...args) => execFileSync('git', ['-C', target, ...args], { encoding: 'utf8' });
  // Only what Git has there, so that nothing is lost for good.
  for (const file of git('ls-files', '-z').split('\0').filter(Boolean))
    if (!kept.has(file)) fs.rmSync(path.join(target, file), { force: true });
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
    fs.copyFileSync(absolute(file), path.join(target, file));
  }
  for (const [file, content] of Object.entries(written)) {
    fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
    fs.writeFileSync(path.join(target, file), content);
  }
  execFileSync(process.execPath, [absolute('node_modules/oxfmt/bin/oxfmt'), 'package.json'], { cwd: target });
  // bun drops from it what is not used, and keeps the versions of the rest.
  if (!fs.existsSync(path.join(target, 'bun.lock')))
    fs.copyFileSync(absolute('bun.lock'), path.join(target, 'bun.lock'));
  console.log(`${files.length} files, ${files.filter(isTest).length} of them tests, ${packages.size} packages`);
}

main();
