/**
 * Shared call-graph utilities used by project-architecture.js and project-flows.js.
 * Extracted to avoid duplication of function collection, entry point detection,
 * and call chain tracing logic.
 */

const ENTRY_POINT_PATTERNS = /^(start|init|run|main|serve|setup|build|launch|create|execute)/i;

/**
 * Collect all exported functions from all modules with their metadata.
 */
export function collectAllFunctions(modules) {
  const result = [];
  for (const mod of modules) {
    const exportNames = new Set((mod.allExports || []).map((e) => e.name));
    for (const file of (mod.files || [])) {
      const fa = file.analysis || file;
      const fileName = (fa.path || file.path || '').split('/').pop();
      const filePath = fa.path || file.path || fileName;
      for (const fn of (fa.functions || [])) {
        if (fn.isExported || exportNames.has(fn.name)) {
          result.push({
            name: fn.name,
            file: filePath,
            fileName,
            module: mod.name,
            params: fn.params || '',
            docstring: fn.docstring || null,
            body: fn.body || '',
            isDefault: (mod.allExports || []).some(
              (e) => e.name === fn.name && (e.kind === 'default' || e.name === 'default')
            ),
          });
        }
      }
    }
  }
  return result;
}

/**
 * Find true entry points — functions that match entry-point naming heuristics
 * or are default exports.
 */
export function findEntryPoints(allFunctions) {
  const fileFnCounts = {};
  for (const fn of allFunctions) {
    fileFnCounts[fn.file] = (fileFnCounts[fn.file] || 0) + 1;
  }

  const entries = allFunctions.filter((fn) => {
    const matchesName = ENTRY_POINT_PATTERNS.test(fn.name);
    return matchesName || fn.isDefault;
  });

  entries.sort((a, b) => {
    const aMatch = ENTRY_POINT_PATTERNS.test(a.name) ? 0 : 1;
    const bMatch = ENTRY_POINT_PATTERNS.test(b.name) ? 0 : 1;
    return aMatch - bMatch;
  });

  return entries.slice(0, 6);
}

/**
 * Trace a call chain from an entry point by scanning its body for calls to known functions.
 * Follows only the earliest call at each step (linear chain).
 */
export function traceCallChain(entryPoint, allFunctions, functionNames) {
  const chain = [entryPoint];
  const visited = new Set([entryPoint.name]);
  let current = entryPoint;

  for (let depth = 0; depth < 10; depth++) {
    const body = current.body || '';
    if (!body) break;

    const called = [];
    for (const fn of allFunctions) {
      if (visited.has(fn.name)) continue;
      const pattern = new RegExp('\\b' + escapeRegex(fn.name) + '\\s*\\(', 'g');
      if (pattern.test(body)) {
        called.push(fn);
      }
    }

    if (called.length === 0) break;

    let earliest = null;
    let earliestIdx = Infinity;
    for (const fn of called) {
      const idx = body.indexOf(fn.name + '(');
      if (idx !== -1 && idx < earliestIdx) {
        earliestIdx = idx;
        earliest = fn;
      }
    }

    if (!earliest) break;
    visited.add(earliest.name);
    chain.push(earliest);
    current = earliest;
  }

  return chain;
}

export function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Convert camelCase name to a readable description.
 */
export function camelCaseToDescription(name) {
  if (!name) return '';
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export { ENTRY_POINT_PATTERNS };
