// What the configured build compiles, asked from Woody's CMake service. The index holds every
// #if branch it can parse, compiled or not, so results are marked with what is really in use.
'use strict';

const TIMEOUT_MS = 45_000;
const PLACES_MAX = 80;
const SOURCE = '[^\\s:]+\\.(?:c|cc|cpp|cxx|h|hh|hpp|hxx|inc|inl)';

const TOOL = {
  name: 'compile_status',
  description:
    "What the project's configured build really compiles (CMake, or a Keil or IAR project): whether a C/C++ file is part of the build and which #if branches are left out (file_path), whether one line is compiled (file_path with line), or a macro's effective value and where it is defined (macro, with file_path for the value that file sees). Ask before stating that a feature is present, or what a default is, in code with #if or macros. For a line it also tells when the linker left its function out of the program. Compiled does not mean that it is called.",
  inputSchema: {
    type: 'object',
    properties: {
      file_path: { type: 'string', description: 'Repository-relative source or header file' },
      line: { type: 'integer', minimum: 1, description: 'A line of file_path' },
      macro: { type: 'string', description: 'Exact macro name' },
      build: {
        type: 'string',
        description:
          'Only for Keil and IAR projects with several targets: the target, as this tool or manual_run names it',
      },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
};

const REASONS = {
  'compiled.notConfigured':
    'Unknown: this project has no build configured in Woody for the chosen variant. Ask the user to choose the variant and press Configure in the CMake panel. Until then do not state that code is or is not compiled.',
  'compiled.otherCompiler':
    'Unknown: the build was configured with another compiler than the one chosen in the CMake panel. Ask the user to press Configure again.',
  'compiled.projectUnreadable': 'Unknown: the Keil or IAR project file cannot be read.',
  'compiled.sourceMissing': 'Unknown: this source file is named in the project but is not on this computer.',
  'compiled.outside': 'Give a path inside the project.',
  'compiled.question': 'Give file_path, file_path with line, or macro.',
};

const explain = (message) => {
  const known = Object.keys(REASONS).find((key) => message.startsWith(key));
  if (known) return REASONS[known];
  if (message.startsWith('compiled.chooseBuild'))
    return `Unknown until one is chosen: this project has several targets. Ask the user which one is meant, unless the task says so, and give it as build: ${message.slice(message.indexOf(':') + 1).trim()}`;
  if (/^cmake\.(?:projectMissing|invalidProject)/.test(message))
    return 'Unknown: this project has no CMakeLists.txt and no Keil or IAR project file, so Woody cannot tell what its build compiles.';
  if (message.startsWith('cmake.ambiguousProject'))
    return `Unknown: this folder has several CMake projects (${message.slice(message.indexOf(':') + 1).trim()}). Ask the user to choose one in the CMake panel and press Configure.`;
  return `Unknown: ${message}`;
};

async function ask(body, env = process.env, request = fetch) {
  const port = Number(env.AIONUI_CMAKE_PORT);
  if (!Number.isInteger(port) || port < 1 || !env.AIONUI_CMAKE_TOKEN) throw new Error('Woody is not reachable');
  const response = await request(`http://127.0.0.1:${port}/cmake`, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.AIONUI_CMAKE_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const reply = await response.json();
  if (!response.ok) throw new Error(reply.error || `HTTP ${response.status}`);
  return reply.result;
}

/** Answers a compile_status call. */
async function compileStatus(repo, args, send = ask) {
  try {
    const reply = await send({
      action: 'compileStatus',
      projectPath: repo,
      ...(args.file_path === undefined ? {} : { file: args.file_path }),
      ...(args.line === undefined ? {} : { line: args.line }),
      ...(args.macro === undefined ? {} : { macro: args.macro }),
      ...(args.build === undefined ? {} : { build: args.build }),
    });
    return { content: [{ type: 'text', text: reply.text }] };
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: explain(error.message) }] };
  }
}

/**
 * The places a tool's answer lists: the matching lines of a text search (an #if is often inside a
 * function), the first line of each `name label file start-end` row, or an outline of one file.
 */
function placesIn(tool, text) {
  const places = [];
  const add = (name, file, line) => {
    if (places.length < PLACES_MAX && !places.some((place) => place.file === file && place.line === line))
      places.push({ name, file, line });
  };
  if (tool === 'get_file_outline') {
    const file = new RegExp(`^file_path: (${SOURCE})$`, 'mi').exec(text)?.[1];
    if (file) for (const [, name, line] of text.matchAll(/^ {2}(\S+) \S+ (\d+)-\d+ /gm)) add(name, file, Number(line));
  } else if (tool === 'search_code') {
    const row = new RegExp(`^ {2}(\\S+) \\S+ (${SOURCE}) (\\d+)-\\d+ "?([\\d;]*)`, 'gmi');
    for (const [, name, file, start, matches] of text.matchAll(row))
      for (const line of matches
        .split(';')
        .filter(Boolean)
        .concat(matches ? [] : start))
        add(name.split('.').at(-1), file, Number(line));
  } else {
    const row = new RegExp(`^ {2}(\\S+) (?!Module |File )\\S+ (${SOURCE}) (\\d+)-\\d+`, 'gmi');
    for (const [, name, file, line] of text.matchAll(row)) add(name.split('.').at(-1), file, Number(line));
  }
  return places;
}

const MARKED = new Set(['search_code', 'search_graph', 'get_file_outline']);

/** Adds which listed places are not compiled. Without a configured build the answer stays as it is. */
async function markCompiled(repo, tool, result, send = ask) {
  if (!MARKED.has(tool) || !result || result.isError) return result;
  const places = placesIn(tool, (result.content || []).map((part) => part.text || '').join('\n'));
  if (places.length === 0) return result;
  let reply;
  try {
    reply = await send({
      action: 'compiledLines',
      projectPath: repo,
      places: places.map(({ file, line }) => ({ file, line })),
    });
  } catch {
    return result;
  }
  const at = ({ name, file, line }) => `${name} ${file}:${line}`;
  const having = (state) =>
    places.map((place, index) => ({ place, line: reply.lines[index] })).filter((entry) => entry.line?.state === state);
  const leftOut = having('compiled')
    .filter(({ line }) => line.leftOut)
    .map(({ place }) => `- ${at(place)}`);
  const skipped = having('skipped').map(({ place, line }) => `- ${at(place)} (#if ${line.condition})`);
  const unused = having('unused').map(({ place }) => `- ${at(place)}`);
  const unknown = having('unknown').map(({ place }) => at(place));
  const text = [
    `compile status (configured build: ${reply.label || 'default'}): ${having('compiled').length} of ${places.length} ${tool === 'search_code' ? 'matching lines' : 'listed places'} are compiled.`,
    ...(skipped.length
      ? ['NOT compiled, left out by #if (look for the branch that is compiled in the same file):', ...skipped]
      : []),
    ...(unused.length ? ['In files that are not part of this build:', ...unused] : []),
    ...(leftOut.length ? ['Compiled, but not in the built program, as nothing uses them:', ...leftOut] : []),
    ...(unknown.length ? [`Not known yet, ask compile_status: ${unknown.join(', ')}`] : []),
  ].join('\n');
  return { ...result, content: [...result.content, { type: 'text', text }] };
}

module.exports = { TOOL, compileStatus, markCompiled, placesIn, ask };
