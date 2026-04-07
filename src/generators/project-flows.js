/**
 * Generates flows.md — cross-cutting narrative docs that trace features
 * across module boundaries with Mermaid sequence diagrams.
 */

import {
  collectAllFunctions,
  findEntryPoints,
  escapeRegex,
  camelCaseToDescription,
  ENTRY_POINT_PATTERNS,
} from './call-graph.js';

const MAX_DEPTH = 8;
const MAX_FLOWS = 8;
const MAX_INTERACTIONS = 15;

const ROUTE_PATTERN = /^(app|router)\.(get|post|put|patch|delete|use|all|handle)/i;

/**
 * Build a global function-call adjacency list.
 * Uses file:functionName as keys to handle name collisions.
 * Returns { adjacency: Map<key, Set<key>>, fnByKey: Map<key, fnObj> }
 */
function buildCallGraph(allFunctions) {
  const fnByKey = new Map();
  const fnByName = new Map(); // name -> [keys] for lookup

  for (const fn of allFunctions) {
    const key = `${fn.file}:${fn.name}`;
    fnByKey.set(key, fn);
    if (!fnByName.has(fn.name)) fnByName.set(fn.name, []);
    fnByName.get(fn.name).push(key);
  }

  const adjacency = new Map();
  for (const [key, fn] of fnByKey) {
    const calls = new Set();
    const body = fn.body || '';
    if (!body) {
      adjacency.set(key, calls);
      continue;
    }

    for (const [name, keys] of fnByName) {
      if (keys.length === 0) continue;
      // Skip self-references
      if (keys.length === 1 && keys[0] === key) continue;
      const pattern = new RegExp('\\b' + escapeRegex(name) + '\\s*\\(');
      if (pattern.test(body)) {
        for (const targetKey of keys) {
          if (targetKey !== key) {
            calls.add(targetKey);
          }
        }
      }
    }
    adjacency.set(key, calls);
  }

  return { adjacency, fnByKey, fnByName };
}

/**
 * Identify additional entry points beyond the standard heuristic —
 * functions whose names match route-handler patterns.
 */
function findRouteEntryPoints(allFunctions) {
  return allFunctions.filter((fn) => ROUTE_PATTERN.test(fn.name));
}

/**
 * BFS from an entry point, collecting all reachable function keys
 * up to MAX_DEPTH. Returns an ordered array of { key, depth }.
 */
function bfsFromEntry(entryKey, adjacency) {
  const visited = new Set([entryKey]);
  const result = [{ key: entryKey, depth: 0 }];
  const queue = [{ key: entryKey, depth: 0 }];

  while (queue.length > 0) {
    const { key, depth } = queue.shift();
    if (depth >= MAX_DEPTH) continue;

    const neighbors = adjacency.get(key);
    if (!neighbors) continue;

    for (const neighbor of neighbors) {
      if (visited.has(neighbor)) continue;
      visited.add(neighbor);
      result.push({ key: neighbor, depth: depth + 1 });
      queue.push({ key: neighbor, depth: depth + 1 });
    }
  }

  return result;
}

/**
 * Check if a chain involves at least 2 distinct modules.
 */
function isCrossModule(chain, fnByKey) {
  const modules = new Set();
  for (const { key } of chain) {
    const fn = fnByKey.get(key);
    if (fn) modules.add(fn.module);
  }
  return modules.size >= 2;
}

/**
 * Cluster entry points into flows by shared downstream functions (>50% overlap).
 */
function clusterIntoFlows(entryChains, fnByKey) {
  // entryChains: Array<{ entryKey, chain: [{key, depth}], downstreamKeys: Set<key> }>
  if (entryChains.length === 0) return [];

  const flows = [];
  const assigned = new Set();

  for (let i = 0; i < entryChains.length; i++) {
    if (assigned.has(i)) continue;

    const flow = { entries: [entryChains[i]], allKeys: new Set(entryChains[i].downstreamKeys) };

    for (let j = i + 1; j < entryChains.length; j++) {
      if (assigned.has(j)) continue;

      // Check overlap
      const a = entryChains[i].downstreamKeys;
      const b = entryChains[j].downstreamKeys;
      if (a.size === 0 || b.size === 0) continue;

      let shared = 0;
      for (const k of a) {
        if (b.has(k)) shared++;
      }

      const overlapA = shared / a.size;
      const overlapB = shared / b.size;

      if (overlapA > 0.5 || overlapB > 0.5) {
        flow.entries.push(entryChains[j]);
        for (const k of b) flow.allKeys.add(k);
        assigned.add(j);
      }
    }

    assigned.add(i);
    flows.push(flow);
  }

  return flows;
}

/**
 * Name a flow based on the dominant module or shared downstream function.
 */
function nameFlow(flow, fnByKey) {
  // Count modules across all entry chains
  const moduleCounts = {};
  for (const entry of flow.entries) {
    for (const { key } of entry.chain) {
      const fn = fnByKey.get(key);
      if (!fn) continue;
      moduleCounts[fn.module] = (moduleCounts[fn.module] || 0) + 1;
    }
  }

  // Pick the module with most appearances (excluding entry point modules for variety)
  const entryModules = new Set(flow.entries.map((e) => fnByKey.get(e.entryKey)?.module));
  let bestModule = null;
  let bestCount = 0;

  for (const [mod, count] of Object.entries(moduleCounts)) {
    if (count > bestCount) {
      bestCount = count;
      bestModule = mod;
    }
  }

  // Use dominant module name, formatted nicely
  const name = bestModule || 'Unknown';
  const capitalized = name === '_root' ? 'Core' : name.charAt(0).toUpperCase() + name.slice(1);
  return `${capitalized} Flow`;
}

/**
 * Collect cross-module interactions for the sequence diagram.
 * Returns an ordered list of { from: {module, name}, to: {module, name} }.
 */
function collectCrossModuleInteractions(chain, adjacency, fnByKey) {
  const interactions = [];
  const seen = new Set();

  for (const { key } of chain) {
    const fn = fnByKey.get(key);
    if (!fn) continue;

    const neighbors = adjacency.get(key);
    if (!neighbors) continue;

    for (const neighborKey of neighbors) {
      const neighborFn = fnByKey.get(neighborKey);
      if (!neighborFn) continue;

      // Only cross-module calls
      if (fn.module === neighborFn.module) continue;

      // Must be in the chain
      if (!chain.some((c) => c.key === neighborKey)) continue;

      const interactionKey = `${key}->${neighborKey}`;
      if (seen.has(interactionKey)) continue;
      seen.add(interactionKey);

      interactions.push({
        from: { module: fn.module, name: fn.name },
        to: { module: neighborFn.module, name: neighborFn.name },
      });

      if (interactions.length >= MAX_INTERACTIONS) break;
    }

    if (interactions.length >= MAX_INTERACTIONS) break;
  }

  return interactions;
}

/**
 * Sanitize a module name for use as a Mermaid participant alias.
 */
function sanitizeParticipant(name) {
  if (name === '_root') return 'Core';
  return name.replace(/[^a-zA-Z0-9_]/g, '_');
}

/**
 * Generate flows.md content from all module analyses.
 * Returns null if fewer than 2 modules or no cross-module calls.
 */
export function generateProjectFlows(allAnalyses) {
  if (!allAnalyses || allAnalyses.length < 2) return null;

  const allFunctions = collectAllFunctions(allAnalyses);
  if (allFunctions.length === 0) return null;

  const { adjacency, fnByKey, fnByName } = buildCallGraph(allFunctions);

  // Gather entry points: standard heuristic + route patterns
  const standardEntries = findEntryPoints(allFunctions);
  const routeEntries = findRouteEntryPoints(allFunctions);
  const seenKeys = new Set();
  const entryPoints = [];

  for (const fn of [...standardEntries, ...routeEntries]) {
    const key = `${fn.file}:${fn.name}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    entryPoints.push({ fn, key });
  }

  if (entryPoints.length === 0) return null;

  // BFS from each entry point, keep only cross-module chains
  const entryChains = [];
  for (const { fn, key } of entryPoints) {
    const chain = bfsFromEntry(key, adjacency);
    if (!isCrossModule(chain, fnByKey)) continue;

    const downstreamKeys = new Set(chain.filter((c) => c.key !== key).map((c) => c.key));
    entryChains.push({ entryKey: key, chain, downstreamKeys, fn });
  }

  if (entryChains.length === 0) return null;

  // Cluster into flows
  const flows = clusterIntoFlows(entryChains, fnByKey);

  // Sort by number of distinct modules involved (descending), cap at MAX_FLOWS
  const scoredFlows = flows.map((flow) => {
    const modules = new Set();
    for (const entry of flow.entries) {
      for (const { key } of entry.chain) {
        const fn = fnByKey.get(key);
        if (fn) modules.add(fn.module);
      }
    }
    return { ...flow, modules, moduleCount: modules.size };
  });

  scoredFlows.sort((a, b) => b.moduleCount - a.moduleCount);
  const topFlows = scoredFlows.slice(0, MAX_FLOWS);

  if (topFlows.length === 0) return null;

  // Generate markdown
  const lines = [];
  lines.push('---');
  lines.push('title: "Flows"');
  lines.push('description: "Cross-cutting feature flows traced across module boundaries"');
  lines.push('---\n');
  lines.push('# Flows\n');
  lines.push('Cross-module feature flows showing how data and control move through the system.\n');

  for (const flow of topFlows) {
    const flowName = nameFlow(flow, fnByKey);
    lines.push(`## ${flowName}\n`);

    // Entry points list
    lines.push('**Entry points:**\n');
    for (const entry of flow.entries) {
      const fn = fnByKey.get(entry.entryKey);
      if (!fn) continue;
      const modDisplay = fn.module === '_root' ? 'core' : fn.module;
      lines.push(`- \`${fn.name}()\` in \`${fn.file}\` (module: ${modDisplay})`);
    }
    lines.push('');

    // Pick the first entry's chain for the sequence diagram
    const primaryChain = flow.entries[0].chain;
    const interactions = collectCrossModuleInteractions(primaryChain, adjacency, fnByKey);

    if (interactions.length > 0) {
      // Collect unique participants in order of appearance
      const participantOrder = [];
      const participantSeen = new Set();
      for (const inter of interactions) {
        for (const side of [inter.from, inter.to]) {
          const p = sanitizeParticipant(side.module);
          if (!participantSeen.has(p)) {
            participantSeen.add(p);
            participantOrder.push({ alias: p, label: side.module === '_root' ? 'Core' : side.module });
          }
        }
      }

      lines.push('```mermaid');
      lines.push('sequenceDiagram');
      for (const p of participantOrder) {
        lines.push(`  participant ${p.alias} as ${p.label}`);
      }
      for (const inter of interactions) {
        const from = sanitizeParticipant(inter.from.module);
        const to = sanitizeParticipant(inter.to.module);
        lines.push(`  ${from}->>+${to}: ${inter.to.name}()`);
      }
      lines.push('```');
      lines.push('');
    }

    // Step-by-step list (from primary chain)
    lines.push('**Steps:**\n');
    let stepNum = 0;
    for (const { key } of primaryChain) {
      const fn = fnByKey.get(key);
      if (!fn) continue;
      stepNum++;
      const desc = fn.docstring
        ? fn.docstring.split(/[.!?\n]/)[0].trim()
        : camelCaseToDescription(fn.name);
      lines.push(`${stepNum}. \`${fn.name}()\` in \`${fn.file}\` — ${desc}`);
    }
    lines.push('');

    // Modules involved
    const modList = [...flow.modules].map((m) => m === '_root' ? 'core' : m);
    lines.push(`**Modules involved:** ${modList.join(', ')}\n`);
  }

  return lines.join('\n');
}
