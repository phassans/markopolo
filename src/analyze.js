import { readFileSync } from 'fs';
import { extname } from 'path';
import * as javascript from './languages/javascript.js';
import * as python from './languages/python.js';
import * as go from './languages/go.js';

const analyzers = [javascript, python, go];

function getAnalyzer(ext) {
  for (const a of analyzers) {
    if (a.extensions.includes(ext)) return a;
  }
  return null;
}

export function analyzeFile(file) {
  const analyzer = getAnalyzer(file.extension);
  if (!analyzer) {
    return {
      path: file.relativePath,
      extension: file.extension,
      language: 'unknown',
      exports: [], imports: [], functions: [], classes: [], errors: [], envVars: [],
      loc: 0, complexity: 'low',
      source: '',
    };
  }

  let source;
  try {
    source = readFileSync(file.absolutePath, 'utf8');
  } catch {
    return {
      path: file.relativePath, extension: file.extension, language: 'unknown',
      exports: [], imports: [], functions: [], classes: [], errors: [], envVars: [],
      loc: 0, complexity: 'low', source: '',
    };
  }

  const analysis = analyzer.analyze(source, file.relativePath);
  return {
    path: file.relativePath,
    extension: file.extension,
    ...analysis,
    source, // full source; downstream consumers use extractSourceSummary() for AI prompts
  };
}

export function analyzeModule(mod, allModules) {
  const fileAnalyses = mod.files.map(analyzeFile);

  const allExports = [];
  const allImports = [];
  const internalDeps = new Set();
  const externalDeps = new Set();
  let totalLoc = 0;

  for (const fa of fileAnalyses) {
    totalLoc += fa.loc;
    for (const exp of fa.exports) {
      allExports.push({ ...exp, file: fa.path });
    }
    for (const imp of fa.imports) {
      allImports.push({ ...imp, file: fa.path });
      // Classify as internal or external
      if (imp.source.startsWith('.') || imp.source.startsWith('/')) {
        internalDeps.add(imp.source);
      } else {
        externalDeps.add(imp.source);
      }
    }
  }

  // Detect languages
  const langCount = {};
  for (const fa of fileAnalyses) {
    langCount[fa.language] = (langCount[fa.language] || 0) + 1;
  }

  // Complexity
  const highCount = fileAnalyses.filter((f) => f.complexity === 'high').length;
  const moduleComplexity = highCount > 2 ? 'high' : highCount > 0 ? 'medium' : 'low';

  return {
    name: mod.name,
    path: mod.path,
    files: fileAnalyses,
    allExports,
    allImports,
    internalDeps: [...internalDeps],
    externalDeps: [...externalDeps],
    languages: langCount,
    totalLoc,
    complexity: moduleComplexity,
  };
}

/** Detects circular dependency cycles across module import graphs using depth-first search. */
export function detectCircularDeps(moduleAnalyses) {
  // Build a simple module dependency graph
  const graph = {};
  const modulePaths = new Set(moduleAnalyses.map((m) => m.path));

  for (const mod of moduleAnalyses) {
    graph[mod.path] = new Set();
    for (const imp of mod.allImports) {
      // Try to resolve import to a module
      for (const mp of modulePaths) {
        if (mp !== mod.path && imp.source.includes(mp)) {
          graph[mod.path].add(mp);
        }
      }
    }
  }

  // DFS for cycles
  const circular = [];
  const visited = new Set();
  const inStack = new Set();

  function dfs(node, path) {
    if (inStack.has(node)) {
      circular.push([...path, node]);
      return;
    }
    if (visited.has(node)) return;
    visited.add(node);
    inStack.add(node);
    for (const dep of graph[node] || []) {
      dfs(dep, [...path, node]);
    }
    inStack.delete(node);
  }

  for (const mod of Object.keys(graph)) {
    dfs(mod, []);
  }

  return circular;
}
