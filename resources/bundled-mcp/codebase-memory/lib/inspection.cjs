'use strict';

/**
 * Pure structured-inspection builders for the native Architecture Workbench.
 * Turns raw index queries, coverage, architecture analysis, and module experts into
 * compact, verification-ready payloads without spawning processes or reading disks.
 */

const MAX_GRAPH_UNOWNED_NODES = 4;
const MAX_EDGE_SAMPLES = 12;
const MAX_SNIPPET_LINES = 140;

function normalizeRel(file) {
  return String(file || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '');
}

function dirOf(file) {
  const idx = file.lastIndexOf('/');
  return idx > 0 ? file.slice(0, idx) : '';
}

function matchPattern(file, pattern) {
  const normFile = normalizeRel(file);
  const normPat = normalizeRel(pattern);
  if (!normPat) return false;
  if (normPat.endsWith('/')) return normFile.startsWith(normPat);
  if (!normPat.includes('*')) return normFile === normPat;
  const fSegs = normFile.split('/');
  const pSegs = normPat.split('/');
  if (fSegs.length !== pSegs.length) return false;
  for (let i = 0; i < pSegs.length; i++) {
    const seg = pSegs[i];
    if (!seg.includes('*')) {
      if (fSegs[i] !== seg) return false;
    } else {
      const rx = new RegExp(`^${seg.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`);
      if (!rx.test(fSegs[i])) return false;
    }
  }
  return true;
}

function ownerIdsForFile(file, experts) {
  const owners = [];
  for (const expert of experts || []) {
    if ((expert.paths || []).some((pattern) => matchPattern(file, pattern))) {
      owners.push(expert.id);
    }
  }
  return owners;
}

function isSharedFile(file, shared) {
  return (shared || []).some((pattern) => matchPattern(file, pattern));
}

function sliceSourceSnippet(text, highlightRanges = [], centerLine = null, maxLines = MAX_SNIPPET_LINES) {
  if (typeof text !== 'string') return { totalLines: 0, lines: [] };
  const rawLines = text.replace(/\r\n/g, '\n').split('\n');
  const totalLines = rawLines.length;
  const ranges = (highlightRanges || [])
    .filter((r) => r && Number.isFinite(r.start) && Number.isFinite(r.end))
    .map((r) => ({ start: Math.max(1, Number(r.start)), end: Math.max(1, Number(r.end)) }));

  const isHighlighted = (ln) => ranges.some((r) => ln >= r.start && ln <= r.end);

  let startIdx = 0;
  let endIdx = Math.min(totalLines, maxLines);
  const anchor = centerLine ?? (ranges.length ? ranges[0].start : null);
  if (anchor && totalLines > maxLines) {
    const half = Math.floor(maxLines / 2);
    startIdx = Math.max(0, anchor - 1 - half);
    endIdx = Math.min(totalLines, startIdx + maxLines);
    startIdx = Math.max(0, endIdx - maxLines);
  }

  const lines = [];
  for (let i = startIdx; i < endIdx; i++) {
    const ln = i + 1;
    lines.push({
      ln,
      text: rawLines[i],
      ...(isHighlighted(ln) ? { hl: true } : {}),
    });
  }
  return { totalLines, lines };
}

function buildInspection({
  repoPath,
  indexedAt,
  functions = [],
  sourceFiles = [],
  coverage = new Map(),
  driftMap = new Map(),
  skippedFolders = [],
  model,
  callEdges = [],
  experts = [],
  shared = [],
  expertsError,
  moduleCardsStatus,
}) {
  const activeExperts = expertsError ? [] : experts;
  const activeShared = expertsError ? [] : shared;

  const symbolsByFile = new Map();
  for (const row of functions) {
    const [name, file, start] = row;
    if (typeof name !== 'string' || typeof file !== 'string' || !/^[^<:/\\][^:]*$/.test(file)) continue;
    const norm = normalizeRel(file);
    if (!symbolsByFile.has(norm)) symbolsByFile.set(norm, []);
    symbolsByFile.get(norm).push({ name, line: Number(start) || 1 });
  }
  for (const list of symbolsByFile.values()) {
    list.sort((a, b) => a.line - b.line || a.name.localeCompare(b.name));
  }

  const validIndexedFiles = [
    ...new Set(
      [...sourceFiles, ...symbolsByFile.keys()]
        .filter((f) => typeof f === 'string' && /^[^<:/\\][^:]*$/.test(f))
        .map(normalizeRel)
    ),
  ].sort();

  let okFiles = 0;
  let partialFiles = 0;
  let unreadableFiles = 0;
  let driftCount = 0;

  const files = validIndexedFiles.map((filePath) => {
    const cov = coverage.get(filePath);
    let status = 'ok';
    if (cov?.status === 'partial') status = 'partial';
    else if (cov?.status === 'unusable') status = 'unusable';

    if (status === 'ok') okFiles++;
    else if (status === 'partial') partialFiles++;
    else if (status === 'unusable') unreadableFiles++;

    let drift = driftMap.get(filePath);
    if (!drift && cov?.freshness === 'metadata_changed') drift = 'M';
    else if (!drift && cov?.freshness === 'missing') drift = 'D';
    if (drift) driftCount++;

    const symbols = symbolsByFile.get(filePath) || [];
    const partialRanges = (cov?.ranges || [])
      .filter((r) => r && Number.isFinite(r.start) && Number.isFinite(r.end))
      .map((r) => ({ start: Number(r.start), end: Number(r.end) }));

    return {
      path: filePath,
      dir: dirOf(filePath),
      status,
      ...(drift ? { drift } : {}),
      functionsCount: symbols.length,
      expertIds: ownerIdsForFile(filePath, activeExperts),
      shared: isSharedFile(filePath, activeShared),
      ...(partialRanges.length ? { partialRanges } : {}),
      symbols: symbols.slice(0, 80),
    };
  });

  // Append newly added (unindexed) drifted files if present in driftMap.
  const indexedSet = new Set(validIndexedFiles);
  for (const [relFile, kind] of driftMap.entries()) {
    if (kind !== 'A' || indexedSet.has(relFile)) continue;
    driftCount++;
    files.push({
      path: relFile,
      dir: dirOf(relFile),
      status: 'skipped',
      drift: 'A',
      functionsCount: 0,
      expertIds: ownerIdsForFile(relFile, activeExperts),
      shared: isSharedFile(relFile, activeShared),
      skipReason: 'ignored',
      symbols: [],
    });
  }

  let skippedFiles = 0;
  for (const folder of skippedFolders || []) {
    skippedFiles += Number(folder.files) || 0;
    const folderPath = normalizeRel(folder.path).replace(/\/+$/, '');
    files.push({
      path: `${folderPath}/`,
      dir: dirOf(folderPath),
      status: 'skipped',
      functionsCount: 0,
      expertIds: [],
      shared: false,
      skipReason: folder.manual ? 'manual' : folder.requested ? 'requested' : 'ignored',
      symbols: [],
    });
  }

  // Tasks & Dispatch Tables
  const tasks = [];
  const taskByEntryKey = new Map();
  for (const task of model?.tasks || []) {
    const id = `${task.entry.name}@${task.entry.file}:${task.entry.start}`;
    const item = {
      id,
      name: task.entry.name,
      file: normalizeRel(task.entry.file),
      line: Number(task.entry.start) || 1,
      site: task.site || `${task.entry.file}:${task.entry.start}`,
      waits: Array.isArray(task.waits) ? task.waits : [],
      ...(task.condition ? { condition: task.condition } : {}),
      tables: [],
    };
    tasks.push(item);
    taskByEntryKey.set(task.entry.key || `${task.entry.file}:${task.entry.start}`, item);
  }

  const allRawTables = [...(model?.tables || []), ...(model?.otherTables || [])];
  const tables = [];
  const syntheticRootTables = new Set();

  for (const rawTable of allRawTables) {
    const variant = rawTable.variants?.[0];
    if (!variant) continue;
    const tableTaskIds = [];
    for (const disp of rawTable.dispatchers || []) {
      for (const pathArr of disp.paths || []) {
        const root = pathArr?.[0];
        if (!root) continue;
        const rootKey = root.key || `${root.file}:${root.start}`;
        const matchedTask = taskByEntryKey.get(rootKey);
        if (matchedTask) {
          if (!matchedTask.tables.includes(rawTable.name)) matchedTask.tables.push(rawTable.name);
          if (!tableTaskIds.includes(matchedTask.id)) tableTaskIds.push(matchedTask.id);
        } else if (root.name === 'main') {
          syntheticRootTables.add(rawTable.name);
          if (!tableTaskIds.includes('main')) tableTaskIds.push('main');
        }
      }
    }

    const entries = (variant.entries || []).map((entry, idx) => {
      const targetFile = entry.def?.file ? normalizeRel(entry.def.file) : undefined;
      return {
        seq: idx + 1,
        fn: entry.name || entry.def?.name || 'unknown',
        ...(targetFile ? { file: targetFile } : {}),
        ...(entry.def?.start ? { line: Number(entry.def.start) } : {}),
        expertIds: targetFile ? ownerIdsForFile(targetFile, activeExperts) : [],
        ...(entry.condition ? { cond: entry.condition } : {}),
        ...(entry.orderNote ? { note: entry.orderNote } : {}),
      };
    });

    tables.push({
      name: rawTable.name,
      file: normalizeRel(variant.file || ''),
      line: Number(variant.line) || 1,
      taskIds: tableTaskIds,
      entries,
    });
  }

  if (syntheticRootTables.size > 0) {
    tasks.unshift({
      id: 'main',
      name: 'main (启动链)',
      file: '',
      line: 1,
      site: 'main',
      waits: ['Boot / Init'],
      tables: [...syntheticRootTables],
    });
  }

  // Clean Module-Level Dependency Graph (experts + shared + top unowned dirs)
  const unownedDirMap = new Map();
  for (const entry of files) {
    if (entry.status === 'skipped') continue;
    if (entry.expertIds.length > 0 || entry.shared) continue;
    const key = entry.dir ? `${entry.dir}/` : entry.path;
    if (!unownedDirMap.has(key)) unownedDirMap.set(key, { path: key, filesCount: 0, sampleFiles: [] });
    const rec = unownedDirMap.get(key);
    rec.filesCount++;
    if (rec.sampleFiles.length < 4) rec.sampleFiles.push(entry.path);
  }
  const unownedDirs = [...unownedDirMap.values()].sort(
    (a, b) => b.filesCount - a.filesCount || a.path.localeCompare(b.path)
  );

  const cardStates = {};
  const cardRecords = moduleCardsStatus?.experts || {};
  for (const [id, rec] of Object.entries(cardRecords)) {
    if (rec && typeof rec.state === 'string') cardStates[id] = rec.state;
  }

  const topUnowned = unownedDirs.slice(0, MAX_GRAPH_UNOWNED_NODES);
  const topUnownedKeys = new Set(topUnowned.map((d) => d.path));

  const groupIdForFile = (filePath) => {
    const owners = ownerIdsForFile(filePath, activeExperts);
    if (owners.length > 0) return `expert:${owners[0]}`;
    if (isSharedFile(filePath, activeShared)) return 'shared';
    const dirKey = dirOf(filePath) ? `${dirOf(filePath)}/` : filePath;
    if (topUnownedKeys.has(dirKey)) return `unowned:${dirKey}`;
    return 'unowned:other';
  };

  const nodeStats = new Map();
  const ensureNode = (id, label, kind, cardState) => {
    if (!nodeStats.has(id)) {
      nodeStats.set(id, { id, label, kind, filesCount: 0, functionsCount: 0, ...(cardState ? { cardState } : {}) });
    }
    return nodeStats.get(id);
  };

  for (const ex of activeExperts) {
    ensureNode(`expert:${ex.id}`, ex.name, 'expert', cardStates[ex.id]);
  }
  if (activeShared.length > 0) {
    ensureNode('shared', 'shared', 'shared');
  }
  for (const u of topUnowned) {
    ensureNode(`unowned:${u.path}`, u.path, 'unowned');
  }

  for (const entry of files) {
    if (entry.status === 'skipped') continue;
    const gid = groupIdForFile(entry.path);
    const node = nodeStats.get(gid) || ensureNode('unowned:other', 'other (unowned)', 'unowned');
    node.filesCount++;
    node.functionsCount += entry.functionsCount;
  }

  // Drop empty unowned:other if nothing landed there
  const nodes = [...nodeStats.values()].filter((n) => n.kind === 'expert' || n.filesCount > 0);
  const validNodeIds = new Set(nodes.map((n) => n.id));

  const edgeMap = new Map();
  const addEdge = (from, to, kind, sample) => {
    if (!from || !to || from === to || !validNodeIds.has(from) || !validNodeIds.has(to)) return;
    const key = `${from}|${to}|${kind}`;
    if (!edgeMap.has(key)) {
      edgeMap.set(key, { id: `edge-${edgeMap.size + 1}`, from, to, kind, count: 0, samples: [] });
    }
    const edge = edgeMap.get(key);
    edge.count++;
    if (sample && edge.samples.length < MAX_EDGE_SAMPLES && !edge.samples.includes(sample)) {
      edge.samples.push(sample);
    }
  };

  for (const row of callEdges || []) {
    const [caller, callerFile, callerLine, callee, calleeFile, calleeLine] = row;
    if (typeof callerFile !== 'string' || typeof calleeFile !== 'string') continue;
    const cFrom = normalizeRel(callerFile);
    const cTo = normalizeRel(calleeFile);
    const fromNode = groupIdForFile(cFrom);
    const toNode = groupIdForFile(cTo);
    addEdge(fromNode, toNode, 'call', `${caller} (${cFrom}:${callerLine}) → ${callee} (${cTo}:${calleeLine})`);
  }

  // Add cross-module global write edges from moduleCards digests when available
  for (const ex of activeExperts) {
    const rec = cardRecords[ex.id];
    const writesExt = rec?.digest?.writesExternal || [];
    for (const item of writesExt) {
      if (typeof item !== 'string') continue;
      // Match target expert by id/name mention or route to shared/other
      const targetEx = activeExperts.find(
        (other) => other.id !== ex.id && (item.includes(other.id) || item.includes(other.name))
      );
      if (targetEx) {
        addEdge(`expert:${ex.id}`, `expert:${targetEx.id}`, 'global', `${ex.name} writes external global: ${item}`);
      }
    }
  }

  const edges = [...edgeMap.values()].sort((a, b) => b.count - a.count);

  return {
    repoPath,
    ...(indexedAt ? { indexedAt } : {}),
    summary: {
      indexedFiles: validIndexedFiles.length,
      okFiles,
      partialFiles,
      unreadableFiles,
      skippedFiles,
      driftCount,
      tasksCount: tasks.length,
      tablesCount: tables.length,
    },
    files,
    skippedFolders,
    tasks,
    tables,
    graph: { nodes, edges },
    unownedDirs,
    ...(expertsError ? { expertsError } : {}),
    experts: activeExperts,
    shared: activeShared,
    cardStates,
  };
}

module.exports = {
  buildInspection,
  dirOf,
  isSharedFile,
  matchPattern,
  normalizeRel,
  ownerIdsForFile,
  sliceSourceSnippet,
};
