/**
 * Generates reference.md for a module — a merged document combining the
 * module overview (big-picture stats, files, dependencies) with the detailed
 * API reference (exported functions, classes, constants with signatures and
 * parameter tables).
 *
 * Structure:
 *   1. Frontmatter + title
 *   2. Quick Reference stats table
 *   3. Key Exports summary
 *   4. Files table (LOC, exports, functions, classes, complexity)
 *   5. Dependencies (external, internal, Node built-ins)
 *   6. Detected Capabilities (for zero-export modules)
 *   7. API Reference — per-file sections with signatures, params, descriptions
 *   8. Footer
 */

const NODE_BUILTINS = new Set([
  'fs', 'path', 'http', 'https', 'url', 'crypto', 'stream', 'util', 'os',
  'child_process', 'events', 'buffer', 'querystring', 'net', 'tls', 'dns',
  'assert', 'zlib', 'cluster', 'worker_threads', 'readline', 'module', 'vm',
  'v8', 'perf_hooks', 'async_hooks', 'inspector', 'diagnostics_channel',
]);

function isNodeBuiltin(source) {
  const s = source.startsWith('node:') ? source.slice(5) : source;
  return NODE_BUILTINS.has(s);
}

export function generateReference(mod) {
  const lines = [];
  const displayName = mod.name === '_root'
    ? (mod.dirBasename || 'Core')
    : mod.name.charAt(0).toUpperCase() + mod.name.slice(1);
  lines.push('---');
  lines.push('title: "Reference"');
  lines.push('description: "Module overview, entry points, and API reference"');
  lines.push('---\n');
  lines.push(`# ${displayName}\n`);

  // ── Overview Section ────────────────────────────────────────────────────────

  // Quick Reference stats table
  const totalExports = (mod.allExports || []).length;
  const langList = Object.keys(mod.languages || {}).join(', ') || 'unknown';
  lines.push('## Quick Reference\n');
  lines.push('| Stat | Value |');
  lines.push('|------|-------|');
  lines.push(`| Files | ${(mod.files || []).length} |`);
  lines.push(`| LOC | ${mod.totalLoc || 0} |`);
  lines.push(`| Languages | ${langList} |`);
  lines.push(`| Complexity | ${mod.complexity || 'low'} |`);
  lines.push(`| Exports | ${totalExports} |`);
  lines.push('');

  // Key Exports — top 10 exported functions/classes with one-liner
  const keyExports = getKeyExports(mod);
  if (keyExports.length > 0) {
    lines.push('## Key Exports\n');
    for (const ke of keyExports) {
      const desc = ke.docstring ? ` — ${ke.docstring}` : '';
      lines.push(`- \`${ke.name}\` (${ke.kind})${desc}`);
    }
    lines.push('');
  }

  // Files table — detailed, with functions and classes columns
  const files = mod.files || [];
  const sortedFiles = [...files].sort((a, b) => {
    const aExports = ((a.analysis || a).exports || []).length;
    const bExports = ((b.analysis || b).exports || []).length;
    return bExports - aExports;
  });

  lines.push('## Files\n');
  lines.push('| File | LOC | Exports | Functions | Classes | Complexity |');
  lines.push('|------|-----|---------|-----------|---------|------------|');
  for (const f of sortedFiles) {
    const fa = f.analysis || f;
    const fileName = (fa.path || f.path || '').split('/').pop();
    const loc = fa.loc || f.loc || 0;
    const exportCount = (fa.exports || f.exports || []).length;
    const funcCount = (fa.functions || f.functions || []).length;
    const classCount = (fa.classes || f.classes || []).length;
    const complexity = fa.complexity || f.complexity || 'low';
    lines.push(`| ${fileName} | ${loc} | ${exportCount} | ${funcCount} | ${classCount} | ${complexity} |`);
  }
  lines.push('');

  // Dependencies — detailed tables
  const hasDeps = (mod.externalDeps && mod.externalDeps.length > 0) ||
    (mod.internalDeps && mod.internalDeps.length > 0);
  if (hasDeps) {
    lines.push('## Dependencies\n');

    // External (non-builtin) deps with "used in" column
    const externalDeps = (mod.externalDeps || []).filter((d) => !isNodeBuiltin(d));
    if (externalDeps.length > 0) {
      const extMap = buildDepMap(mod, (imp) =>
        !imp.source.startsWith('.') && !imp.source.startsWith('/') && !isNodeBuiltin(imp.source)
      );
      lines.push('**External packages:**\n');
      lines.push('| Package | Used In |');
      lines.push('|---------|---------|');
      for (const [pkg, usedFiles] of Object.entries(extMap).sort((a, b) => a[0].localeCompare(b[0]))) {
        lines.push(`| ${pkg} | ${usedFiles.join(', ')} |`);
      }
      lines.push('');
    }

    // Internal deps with "used in" column
    if (mod.internalDeps && mod.internalDeps.length > 0) {
      const intMap = buildDepMap(mod, (imp) => imp.source.startsWith('.') || imp.source.startsWith('/'));
      lines.push('**Internal modules:**\n');
      lines.push('| Module | Used In |');
      lines.push('|--------|---------|');
      for (const [dep, usedFiles] of Object.entries(intMap).sort((a, b) => a[0].localeCompare(b[0]))) {
        lines.push(`| ${dep} | ${usedFiles.join(', ')} |`);
      }
      lines.push('');
    }

    // Node builtins — compact inline list
    const builtinDeps = (mod.externalDeps || []).filter((d) => isNodeBuiltin(d));
    if (builtinDeps.length > 0) {
      const normalized = builtinDeps.map((d) => d.startsWith('node:') ? d.slice(5) : d).sort();
      lines.push(`**Node built-ins:** ${normalized.join(', ')}\n`);
    }
  }

  // Detected Capabilities — for zero-export or self-contained modules
  const totalLoc = mod.totalLoc || 0;
  if (totalExports === 0 && totalLoc > 100) {
    const allSource = files.map((f) => (f.analysis || f).source || f.source || '').join('\n');
    const capabilities = detectSourceCapabilities(allSource);
    if (capabilities.length > 0) {
      lines.push('## Detected Capabilities\n');
      for (const cap of capabilities) {
        lines.push(`- ${cap}`);
      }
      lines.push('');
    }
  }

  // ── API Reference Section ───────────────────────────────────────────────────

  const apiLines = generateApiSection(mod, sortedFiles);
  if (apiLines.length > 0) {
    lines.push(...apiLines);
  }

  // Footer
  lines.push(`---\n*${files.length} files · ${mod.totalLoc || 0} LOC · ${mod.complexity || 'low'} complexity*\n`);
  lines.push('*Generated by markopolo*\n');

  return lines.join('\n');
}

/**
 * Generate the API Reference section lines (everything under the "## API Reference" heading).
 * Returns an array of lines, or an empty array if there are no exports.
 */
function generateApiSection(mod, sortedFiles) {
  const lines = [];

  // Detect dominant language for code fence hints
  const langHint = detectLangHint(mod);

  let hasAnyExport = false;

  for (const file of sortedFiles) {
    const fa = file.analysis || file;
    const exports = fa.exports || [];
    const functions = fa.functions || [];
    const classes = fa.classes || [];
    const fileName = (fa.path || file.path || '').split('/').pop();
    const filePath = fa.path || file.path || fileName;

    // Only exported items
    const exportNames = new Set(exports.map((e) => e.name));
    const exportedFunctions = functions.filter((f) => f.isExported || exportNames.has(f.name));
    const exportedClasses = classes.filter((c) => c.isExported || exportNames.has(c.name));
    const exportedConstants = exports.filter((e) =>
      (e.kind === 'const' || e.kind === 'let') &&
      !exportedFunctions.some((f) => f.name === e.name) &&
      !exportedClasses.some((c) => c.name === e.name)
    );

    if (exportedFunctions.length === 0 && exportedClasses.length === 0 && exportedConstants.length === 0) {
      continue;
    }

    if (!hasAnyExport) {
      // First file with exports — add the section heading
      const displayName = mod.name === '_root' ? (mod.dirBasename || 'Core') : mod.name;
      lines.push(`## API Reference\n`);
      hasAnyExport = true;
    }

    lines.push(`### ${fileName}\n`);

    // Functions
    if (exportedFunctions.length > 0) {
      lines.push('#### Functions\n');
      for (const fn of exportedFunctions) {
        lines.push(`##### ${fn.name}\n`);

        // Build signature
        const sig = buildSignature(fn);
        lines.push('```' + langHint);
        lines.push(sig);
        lines.push('```\n');

        // Description — use docstring or file-level doc as-is; only quality-check inferred ones
        const docDesc = fn.docstring
          || extractFileLevelDoc(fa, exportedFunctions.length + exportedClasses.length);
        if (docDesc) {
          lines.push(docDesc + '\n');
        } else {
          const inferred = inferDescriptionFromBody(fn, fileName);
          const paramNames = (fn.paramTypes || []).map((p) => p.name);
          if (inferred && !isLowQualityDescription(inferred, fn.name, paramNames)) {
            lines.push(inferred + '\n');
          }
        }

        // Parameters table
        const params = fn.paramTypes && fn.paramTypes.length > 0 ? fn.paramTypes : null;
        const hasDestructuredParam = fn.params && /\{[^}]*[a-zA-Z_]\w*[^}]*\}/.test(fn.params);
        const wouldGarble = params && params.some((p) =>
          /[{}]/.test(p.name) || /[{}]/.test(p.type || '') ||
          (/[{}]/.test(p.defaultValue || '') && (p.defaultValue || '').trim() !== '{}')
        );
        if (wouldGarble || hasDestructuredParam) {
          const destructuredKeys = extractDestructuredKeys(fn.params);
          if (destructuredKeys.length > 0) {
            lines.push('**Parameters:** ' + destructuredKeys.map((k) => '`' + k + '`').join(', ') + '\n');
          } else {
            lines.push('*Parameters: see source*\n');
          }
        } else if (params) {
          const hasAnyDetail = params.some((p) =>
            p.type || findParamDescription(fn.docParams, p.name)
          );
          if (hasAnyDetail) {
            lines.push('| Parameter | Type | Default | Description |');
            lines.push('|-----------|------|---------|-------------|');
            for (const p of params) {
              const type = p.type || '';
              const defaultVal = p.defaultValue || '';
              const desc = findParamDescription(fn.docParams, p.name);
              lines.push(`| ${p.name} | ${type} | ${defaultVal} | ${desc} |`);
            }
            lines.push('');
          } else {
            lines.push('**Parameters:** ' + params.map((p) => '`' + p.name + '`').join(', ') + '\n');
          }
        }

        // Returns
        const rawReturnInfo = fn.docReturns || fn.returnType || null;
        if (rawReturnInfo) {
          lines.push(`**Returns:** ${balanceBrackets(rawReturnInfo)}\n`);
        }

        lines.push(`*Defined in: ${filePath}:${fn.line}*\n`);
      }
    }

    // Classes
    if (exportedClasses.length > 0) {
      lines.push('#### Classes\n');
      for (const cls of exportedClasses) {
        lines.push(`##### ${cls.name}\n`);
        if (cls.extends) {
          lines.push(`extends \`${cls.extends}\`\n`);
        }
        if (cls.docstring) {
          lines.push(cls.docstring + '\n');
        }
        lines.push(`*Defined in: ${filePath}:${cls.line}*\n`);
      }
    }

    // Constants
    if (exportedConstants.length > 0) {
      lines.push('#### Constants\n');
      for (const c of exportedConstants) {
        lines.push(`- **${c.name}** — Defined in ${filePath}:${c.line}`);
      }
      lines.push('');
    }
  }

  return lines;
}

// ── Helpers from overview.js ──────────────────────────────────────────────────

/**
 * Build a map of dependency source -> [files that import it].
 */
function buildDepMap(mod, filter) {
  const map = {};
  for (const file of (mod.files || [])) {
    const fa = file.analysis || file;
    const imports = fa.imports || [];
    const fileName = (fa.path || file.path || '').split('/').pop();
    for (const imp of imports) {
      if (filter(imp)) {
        if (!map[imp.source]) map[imp.source] = [];
        if (!map[imp.source].includes(fileName)) {
          map[imp.source].push(fileName);
        }
      }
    }
  }
  return map;
}

/**
 * Detect capabilities from source code for zero-export modules.
 */
function detectSourceCapabilities(source) {
  const capabilities = [];
  if (/document\.querySelector|document\.getElementById|document\.createElement|\.innerHTML/.test(source)) {
    capabilities.push('**DOM manipulation** — querySelector, createElement, innerHTML');
  }
  if (/addEventListener|\.on\(/.test(source)) {
    capabilities.push('**Event handling** — addEventListener, event bindings');
  }
  if (/\bWebSocket\b|ws\.on|onmessage|\.send\(/.test(source)) {
    capabilities.push('**WebSocket communication** — real-time bidirectional messaging');
  }
  if (/\bfetch\s*\(|XMLHttpRequest/.test(source)) {
    capabilities.push('**HTTP requests** — fetch API or XMLHttpRequest');
  }
  if (/localStorage|sessionStorage/.test(source)) {
    capabilities.push('**Client-side storage** — localStorage/sessionStorage');
  }
  if (/window\.location|pushState|hashchange|popstate/.test(source)) {
    capabilities.push('**Routing/navigation** — URL manipulation, history API');
  }
  if (/\.classList\.|\.style\.|\.setAttribute/.test(source)) {
    capabilities.push('**Style/attribute manipulation** — classList, style, setAttribute');
  }
  if (/setInterval|setTimeout|requestAnimationFrame/.test(source)) {
    capabilities.push('**Timers/animation** — setInterval, setTimeout, requestAnimationFrame');
  }
  return capabilities;
}

/**
 * Get top 10 exported functions/classes with their docstrings.
 */
function getKeyExports(mod) {
  const result = [];
  const seen = new Set();

  for (const file of (mod.files || [])) {
    const fa = file.analysis || file;
    const exportNames = new Set((fa.exports || []).map((e) => e.name));

    for (const fn of (fa.functions || [])) {
      if ((fn.isExported || exportNames.has(fn.name)) && !seen.has(fn.name)) {
        seen.add(fn.name);
        result.push({ name: fn.name, kind: 'function', docstring: fn.docstring || null });
      }
    }
    for (const cls of (fa.classes || [])) {
      if ((cls.isExported || exportNames.has(cls.name)) && !seen.has(cls.name)) {
        seen.add(cls.name);
        result.push({ name: cls.name, kind: 'class', docstring: cls.docstring || null });
      }
    }
  }

  return result.slice(0, 10);
}

// ── Helpers from api-reference.js ─────────────────────────────────────────────

function buildSignature(fn) {
  const asyncPrefix = fn.isAsync ? 'async ' : '';
  const isDestructured = fn.params && /\{[^}]*[a-zA-Z_]\w*[^}]*\}/.test(fn.params);
  const params = isDestructured
    ? fn.params
    : (fn.paramTypes && fn.paramTypes.length > 0)
      ? fn.paramTypes.map((p) => {
        let part = p.name;
        if (p.type) part += ': ' + p.type;
        if (p.defaultValue) part += ' = ' + p.defaultValue;
        return part;
      }).join(', ')
      : fn.params || '';
  const returnType = fn.returnType ? balanceBrackets(fn.returnType) : null;
  const returnPart = returnType ? ': ' + returnType : '';
  return `${asyncPrefix}function ${fn.name}(${params})${returnPart}`;
}

function balanceBrackets(typeStr) {
  let result = typeStr;
  const openAngles = (result.match(/</g) || []).length;
  const closeAngles = (result.match(/>/g) || []).length;
  const openCurly = (result.match(/\{/g) || []).length;
  const closeCurly = (result.match(/\}/g) || []).length;

  for (let i = 0; i < openCurly - closeCurly; i++) result += ' }';
  for (let i = 0; i < openAngles - closeAngles; i++) result += '>';

  return result;
}

function extractDestructuredKeys(paramsStr) {
  if (!paramsStr) return [];
  const keys = [];
  const braceMatch = paramsStr.match(/\{([^}]+)\}/);
  if (!braceMatch) return [];
  const inner = braceMatch[1];
  for (const part of inner.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(':');
    const eqIdx = trimmed.indexOf('=');
    let name;
    if (colonIdx !== -1) {
      name = trimmed.slice(0, colonIdx).trim();
    } else if (eqIdx !== -1) {
      name = trimmed.slice(0, eqIdx).trim();
    } else {
      name = trimmed;
    }
    if (name && !name.startsWith('.') && !name.includes('{') && !name.includes('[')) {
      keys.push(name);
    }
  }
  return keys;
}

function detectLangHint(mod) {
  const langCount = {};
  for (const file of (mod.files || [])) {
    const fa = file.analysis || file;
    const lang = fa.language || 'unknown';
    langCount[lang] = (langCount[lang] || 0) + 1;
  }
  let best = '';
  let bestCount = 0;
  for (const [lang, count] of Object.entries(langCount)) {
    if (count > bestCount && lang !== 'unknown') {
      best = lang;
      bestCount = count;
    }
  }
  return best;
}

function findParamDescription(docParams, name) {
  if (!docParams || !Array.isArray(docParams)) return '';
  const match = docParams.find((p) => p.name === name);
  return match?.description || '';
}

function extractFileLevelDoc(fa, totalExportCount) {
  if (totalExportCount > 3) return null;
  const source = fa.source || '';
  if (!source) return null;

  const match = source.match(/^\s*\/\*\*\s*([\s\S]*?)\s*\*\//);
  if (!match) return null;

  const raw = match[1];
  const lines = raw.split('\n').map((l) => l.replace(/^\s*\*\s?/, '').trim()).filter(Boolean);
  const descParts = [];
  for (const line of lines) {
    if (line.startsWith('@')) break;
    descParts.push(line);
  }
  const desc = descParts.join(' ').trim();
  if (!desc || desc.length < 5 || desc.includes('*/') || desc.startsWith("'")) return null;
  return desc;
}

function splitName(name) {
  if (!name) return [];
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/\s+/);
}

function describeFirstParam(fn) {
  const params = fn.params || '';
  const match = params.match(/^\s*([a-zA-Z_]\w*)/);
  if (!match) return 'the provided input';
  const name = match[1];
  const mapping = {
    text: 'the provided text',
    source: 'the provided source',
    code: 'the provided code',
    content: 'the provided content',
    file: 'the provided file',
    files: 'the provided files',
    dir: 'the directory',
    directory: 'the directory',
    path: 'the specified path',
    query: 'the given query',
    items: 'the provided items',
    data: 'the provided data',
    input: 'the provided input',
    config: 'the provided configuration',
    options: 'the provided options',
    mod: 'the module',
    analysis: 'the analysis data',
  };
  return mapping[name.toLowerCase()] || `the provided ${name}`;
}

function inferDescriptionFromBody(fn, fileName) {
  const body = fn.body || '';
  const params = fn.params || '';
  const name = fn.name || '';
  const words = splitName(name);
  const firstWord = words[0] || '';
  const restWords = words.slice(1).join(' ');
  const firstParam = describeFirstParam(fn);
  const fileContext = (fileName || '').replace(/\.\w+$/, '').toLowerCase();

  if (/slug/.test(name.toLowerCase())) {
    return 'Converts text to a URL-safe slug identifier.';
  }

  if (/^(is|has|can|should)/.test(firstWord)) {
    const subject = restWords || 'the condition is met';
    if (restWords && restWords.split(' ').length === 1 && fileContext) {
      return `Returns whether the ${fileContext} module is ${restWords}.`;
    }
    return `Returns whether ${subject}.`;
  }

  if (/^(get|fetch|load|read)$/.test(firstWord)) {
    return `Retrieves ${restWords || firstParam}.`;
  }

  if (/^(set|save|write|store)$/.test(firstWord)) {
    return `Saves ${restWords || firstParam}.`;
  }

  if (/^(build|create|make|generate)$/.test(firstWord)) {
    const article = /^[aeiou]/.test(restWords) ? 'an' : 'a';
    return `Creates ${article} ${restWords || 'result'} from ${firstParam}.`;
  }

  if (firstWord === 'update') {
    if (restWords && firstParam !== 'the provided input') {
      return `Updates the ${restWords} for ${firstParam}.`;
    }
    return `Updates ${restWords || firstParam}.`;
  }

  if (/^(parse|extract)$/.test(firstWord)) {
    const target = restWords || 'the result';
    const genericRest = new Set(['file', 'data', 'info', 'result', 'item', 'entry', 'object', 'value']);
    if (genericRest.has(target.toLowerCase())) {
      return `Parses a ${target} at the given path and extracts its structured metadata.`;
    }
    return `Parses ${firstParam} and extracts ${target}.`;
  }

  if (/^(walk|scan|find|search|discover)$/.test(firstWord)) {
    const paramLower = params.toLowerCase();
    const hasDirectoryParam = /\bdir\b|\bdirectory\b|\bpath\b/.test(paramLower);
    const hasQueryParam = /\bquery\b|\bq\b|\bterm\b|\bkeyword\b/.test(paramLower);
    const restLower = restWords.toLowerCase();
    const paramNamesList = params.split(/[,\s]+/).map((p) => p.toLowerCase().trim()).filter(Boolean);
    const restMatchesParam = paramNamesList.some((p) =>
      p === restLower || restLower.startsWith(p) || p.startsWith(restLower)
    );

    if (/^(search|find)$/.test(firstWord) && hasQueryParam) {
      const queryParam = paramLower.match(/\b(query|q|term|keyword)\b/)[0];
      return `Searches for results matching the provided ${queryParam}.`;
    }

    if (restMatchesParam && hasDirectoryParam) {
      return `Scans a directory for matching files, applying ignore patterns.`;
    }

    const target = restWords || 'matching items';
    const location = hasDirectoryParam ? 'the directory' : firstParam;
    return `Scans ${location} for ${target}.`;
  }

  if (/^(render|format|transform|convert)$/.test(firstWord)) {
    if (firstWord === 'render') {
      return `Renders ${restWords || firstParam} content as HTML.`;
    }
    return `Converts ${firstParam} to ${restWords || 'the desired format'}.`;
  }

  if (/^(chunk|split|partition)$/.test(firstWord)) {
    return `Splits a ${restWords || 'file'} into chunks for processing.`;
  }

  if (firstWord === 'embed') {
    return `Generates an embedding vector for ${firstParam}.`;
  }

  if (/^(detect|check|validate|verify)$/.test(firstWord)) {
    if (body && (/\bdfs\b/i.test(body) || /depth.first/i.test(body) || /\binStack\b/.test(body) || (/\bvisited\b/.test(body) && /\bStack\b|\brecurs/i.test(body)))) {
      return `Detects ${restWords || 'issues'} across module import graphs using depth-first search.`;
    }
    const verb = /^detect$/.test(firstWord) ? 'Detects' : /^validate$/.test(firstWord) ? 'Validates' : /^verify$/.test(firstWord) ? 'Verifies' : 'Checks';
    const target = restWords || firstParam;
    if (target && target.split(' ').length <= 2) {
      return `${verb} ${target} and reports any issues found.`;
    }
    return `${verb} ${target}.`;
  }

  if (/^(enhance|enrich|augment)$/.test(firstWord)) {
    return `Enhances ${restWords || firstParam} with additional data.`;
  }

  if (/^(merge|combine|join)$/.test(firstWord)) {
    return `Combines ${restWords || firstParam}.`;
  }

  if (/^(remove|delete|clear)$/.test(firstWord)) {
    return `Removes ${restWords || firstParam}.`;
  }

  if (firstWord === 'group') {
    const byIdx = words.indexOf('by');
    if (byIdx !== -1) {
      const groupKey = words.slice(byIdx + 1).join(' ') || 'key';
      return `Groups ${firstParam} by ${groupKey}.`;
    }
    return `Groups ${firstParam} by ${restWords || 'category'}.`;
  }

  if (firstWord === 'analyze') {
    return `Analyzes ${firstParam} and extracts structural information.`;
  }

  if (/^(run|start|init|launch)$/.test(firstWord)) {
    if (body) {
      const calledFns = extractCalledFunctions(body, name);
      if (calledFns.length >= 2) {
        const opList = calledFns.slice(0, 3).join(', ');
        if (firstWord === 'start' && /server/i.test(restWords)) {
          return `Starts the ${restWords} with ${opList} support.`;
        }
        if (firstWord === 'run' && restWords === 'init') {
          return `Orchestrates the documentation generation pipeline — ${opList}.`;
        }
        return `Orchestrates the ${restWords || 'pipeline'} — ${opList}.`;
      }
    }
    if (firstWord === 'start') {
      if (/server/i.test(restWords)) {
        return `Starts the ${restWords} and begins listening for requests.`;
      }
      return `Starts the ${restWords || 'operation'}.`;
    }
    if (firstWord === 'init' || (firstWord === 'run' && restWords === 'init')) {
      return `Initializes the ${restWords !== 'init' ? restWords : 'documentation generation pipeline'}.`;
    }
    return `Runs the ${restWords || 'operation'}.`;
  }

  if (body) {
    if (/return\s+.*await\s+fetch/.test(body) || /await\s+fetch\(/.test(body)) {
      return 'Makes an HTTP request and returns the response.';
    }
    if (/new\s+Map\b/.test(body) && /new\s+Set\b/.test(body)) {
      return 'Creates and populates Map and Set data structures.';
    }
    if (/new\s+Map\b/.test(body)) {
      return 'Creates and populates a Map data structure.';
    }
    if (/new\s+Set\b/.test(body)) {
      return 'Creates and populates a Set data structure.';
    }
    if (/readFileSync|readFile\b/.test(body) && /writeFileSync|writeFile\b/.test(body)) {
      return 'Reads and writes files on disk.';
    }
    if (/readFileSync|readFile\b/.test(body)) {
      return 'Reads file contents from disk.';
    }
    if (/writeFileSync|writeFile\b/.test(body)) {
      return 'Writes data to a file on disk.';
    }
    if (/express\(\)/.test(body) || /createServer\(/.test(body)) {
      return 'Creates and configures an HTTP server.';
    }
    if (/JSON\.parse\b/.test(body) && /JSON\.stringify\b/.test(body)) {
      return 'Processes JSON data (parse and serialize).';
    }
    if (/JSON\.parse\b/.test(body)) {
      return 'Parses JSON data and returns the result.';
    }
    if (/JSON\.stringify\b/.test(body)) {
      return 'Serializes data to a JSON string.';
    }
    if (/app\.get\(|app\.post\(|app\.put\(|app\.delete\(|router\./.test(body)) {
      return 'Registers HTTP route handlers.';
    }
    if (/\.addEventListener\(/.test(body) || /\.on\(/.test(body) && /emit/.test(body)) {
      return 'Sets up event listeners and handlers.';
    }
    if (/new\s+Promise\b/.test(body)) {
      return 'Performs an asynchronous operation and returns a Promise.';
    }
    if (/throw\s+new\s+\w*Error/.test(body) && /try\s*\{/.test(body)) {
      return 'Executes an operation with error handling and validation.';
    }
    if (/RegExp|\.match\(|\.replace\(|\.test\(/.test(body) && body.split('\n').length > 5) {
      return 'Processes text using pattern matching.';
    }
  }

  if (params) {
    const paramLower = params.toLowerCase();
    if (/\bcallback\b|\bcb\b|\bfn\b/.test(paramLower) && /\bitems?\b|\blist\b|\barray\b/.test(paramLower)) {
      return 'Processes a collection with the provided callback.';
    }
    if (/\burl\b|\bendpoint\b|\bpath\b/.test(paramLower) && /\boptions?\b|\bconfig\b/.test(paramLower)) {
      return 'Sends a request to the specified endpoint.';
    }
    if (/\bquery\b|\bsearch\b|\bterm\b/.test(paramLower)) {
      return 'Performs a search with the given query.';
    }
  }

  return camelCaseToWords(fn.name);
}

function extractCalledFunctions(body, selfName) {
  const calls = [];
  const callPattern = /(?:^|[;\s{(,=])(?:await\s+)?([a-zA-Z_]\w*)\s*\(/gm;
  let match;
  const seen = new Set();
  const selfLower = (selfName || '').toLowerCase();
  const noise = new Set([
    'if', 'for', 'while', 'switch', 'catch', 'require', 'import', 'console',
    'log', 'warn', 'error', 'push', 'map', 'filter', 'reduce', 'forEach',
    'join', 'split', 'replace', 'slice', 'trim', 'includes', 'indexOf',
    'toString', 'parseInt', 'parseFloat', 'setTimeout', 'setInterval',
    'clearTimeout', 'clearInterval', 'resolve', 'reject', 'then', 'catch',
    'finally', 'new', 'return', 'typeof', 'instanceof', 'delete', 'void',
    'throw', 'this', 'super', 'class', 'extends', 'Array', 'Object', 'String',
    'Number', 'Boolean', 'Date', 'Math', 'JSON', 'Promise', 'Set', 'Map',
    'Error', 'Buffer', 'process', 'path', 'dim', 'now', 'run', 'start',
    'init', 'get', 'set', 'has', 'add', 'keys', 'values', 'entries',
    'assign', 'create', 'from', 'isArray', 'stringify', 'parse',
    'existsSync', 'mkdirSync', 'readdirSync', 'statSync', 'readFileSync',
    'writeFileSync', 'resolve', 'relative', 'basename', 'dirname', 'extname',
  ]);
  while ((match = callPattern.exec(body)) !== null) {
    const fnName = match[1];
    if (noise.has(fnName)) continue;
    if (fnName.length < 4) continue;
    if (fnName.toLowerCase() === selfLower) continue;
    if (/^[A-Z]/.test(fnName) && !/[a-z]/.test(fnName)) continue;
    if (!seen.has(fnName)) {
      seen.add(fnName);
      const readable = fnName.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
      calls.push(readable);
    }
  }
  return calls;
}

function isLowQualityDescription(desc, funcName, paramNames) {
  if (!desc) return true;
  if (desc.length < 20) return true;

  const nameAsWords = splitName(funcName).join(' ');
  const descLower = desc.toLowerCase().replace(/[.!?]+$/, '').trim();
  if (descLower === nameAsWords) return true;

  const descWordsClean = descLower.replace(/[.!?]+$/, '').trim();
  const lastWord = descWordsClean.split(/\s+/).pop();
  if (lastWord && paramNames.some((p) => {
    const pLower = p.toLowerCase();
    return pLower === lastWord || lastWord.startsWith(pLower) || pLower.startsWith(lastWord);
  })) {
    if (desc.length < 60) return true;
  }

  const funcWords = splitName(funcName);
  const descWords = descLower.split(/\s+/).filter((w) => !['the', 'a', 'an', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'is', 'are', 'was', 'were'].includes(w));
  if (funcWords.length >= 2 && descWords.length <= funcWords.length + 1) {
    const allFuncWordsInDesc = funcWords.every((w) => descWords.includes(w));
    if (allFuncWordsInDesc) return true;
  }

  return false;
}

function camelCaseToWords(name) {
  if (!name) return 'No description.';
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
