/**
 * Generates architecture.md — project-level architecture overview.
 * Merges the old architecture.md and how-it-works.md into a single document:
 * - Module dependency graph (Mermaid)
 * - Module profiles with roles, exports, and dependency relationships
 * - Critical paths with call chain tracing (from how-it-works)
 * - Circular dependency detection
 * - Language breakdown
 */

import { detectCircularDeps } from '../analyze.js';
import {
  collectAllFunctions,
  findEntryPoints,
  traceCallChain,
  escapeRegex,
  camelCaseToDescription,
} from './call-graph.js';

export function generateProjectArchitecture(modules) {
  const lines = [];
  lines.push('---');
  lines.push('title: "Architecture"');
  lines.push('description: "Module dependency graph, critical paths, and system structure"');
  lines.push('pin: true');
  lines.push('---\n');
  lines.push('# Architecture\n');

  // Module Dependency Graph
  lines.push('## Module Dependency Graph\n');
  const graph = buildModuleGraph(modules);
  if (graph.edges.length > 0) {
    lines.push('```mermaid');
    lines.push('graph TD');
    for (const mod of modules) {
      const id = sanitizeId(mod.path === '_root' ? 'src_root' : mod.path);
      const displayName = moduleDisplayName(mod);
      lines.push(`  ${id}["${displayName} (${mod.totalLoc || 0} LOC)"]`);
    }
    for (const edge of graph.edges) {
      const fromId = sanitizeId(edge.from === '_root' ? 'src_root' : edge.from);
      const toId = sanitizeId(edge.to === '_root' ? 'src_root' : edge.to);
      lines.push(`  ${fromId} --> ${toId}`);
    }
    lines.push('```');
  } else {
    lines.push('No inter-module dependencies detected.');
  }
  lines.push('');

  // Module Profiles (with role and responsibility — merged from how-it-works)
  lines.push('## Module Profiles\n');
  for (const mod of modules) {
    const exportCount = (mod.allExports || []).length;
    const role = inferModuleRole(mod);
    const responsibility = inferResponsibility(mod);
    const profileName = mod.name === '_root' ? (mod.dirBasename || 'src') : mod.name;
    lines.push(`### ${profileName}\n`);
    lines.push(`- **Role:** ${role}`);
    lines.push(`- **Responsibility:** ${responsibility}`);

    // Key exports (top 5, deduplicated)
    const seenExportNames = new Set();
    const keyExports = (mod.allExports || []).filter((e) => {
      if (seenExportNames.has(e.name)) return false;
      seenExportNames.add(e.name);
      return true;
    }).slice(0, 5);
    if (keyExports.length > 0) {
      lines.push(`- **Key exports:** ${keyExports.map((e) => '`' + e.name + '`').join(', ')}`);
    }

    // Depends on
    const depsOn = (graph.outgoing[mod.path] || []).map(moduleDisplayName);
    if (depsOn.length > 0) {
      lines.push(`- **Depends on:** ${depsOn.join(', ')}`);
    }

    // Depended on by
    const depBy = (graph.incoming[mod.path] || []).map(moduleDisplayName);
    if (depBy.length > 0) {
      lines.push(`- **Depended on by:** ${depBy.join(', ')}`);
    }
    lines.push('');
  }

  // Critical Paths (merged from how-it-works)
  const allFunctions = collectAllFunctions(modules);
  const functionNames = new Set(allFunctions.map((f) => f.name));
  const entryPoints = findEntryPoints(allFunctions);

  if (entryPoints.length > 0) {
    lines.push('## Critical Paths\n');
    for (const ep of entryPoints) {
      lines.push(`### ${ep.name} (${ep.file})\n`);
      const desc = ep.docstring || camelCaseToDescription(ep.name);
      lines.push(`${desc}\n`);

      const chain = traceCallChain(ep, allFunctions, functionNames);
      if (chain.length > 0) {
        lines.push('**Call chain:**');
        for (let i = 0; i < chain.length; i++) {
          const step = chain[i];
          const prefix = i === 0 ? `${i + 1}.` : `${i + 1}. ->`;
          const oneLiner = step.docstring
            ? step.docstring.split(/[.!?\n]/)[0].trim()
            : camelCaseToDescription(step.name);
          lines.push(`${prefix} \`${step.name}()\` in \`${step.file}\` — ${oneLiner}`);
        }
        lines.push('');

        if (chain.length > 1) {
          lines.push('```mermaid');
          lines.push('graph LR');
          const ids = chain.map((s) => sanitizeId(s.name));
          for (let i = 0; i < chain.length; i++) {
            lines.push(`  ${ids[i]}["${chain[i].name}"]`);
          }
          for (let i = 0; i < chain.length - 1; i++) {
            lines.push(`  ${ids[i]} --> ${ids[i + 1]}`);
          }
          lines.push('```');
        }
        lines.push('');
      }
    }
  }

  // Circular Dependencies
  lines.push('## Circular Dependencies\n');
  const circular = detectCircularDeps(modules);
  if (circular.length > 0) {
    for (const cycle of circular) {
      lines.push(`- ${cycle.join(' -> ')}`);
    }
  } else {
    lines.push('None detected.');
  }
  lines.push('');

  // Language Breakdown
  lines.push('## Language Breakdown\n');
  const langStats = buildLanguageBreakdown(modules);
  if (langStats.length > 0) {
    lines.push('| Language | Files | LOC |');
    lines.push('|----------|-------|-----|');
    for (const ls of langStats) {
      lines.push(`| ${ls.language} | ${ls.files} | ${ls.loc} |`);
    }
  } else {
    lines.push('No language data available.');
  }
  lines.push('');

  return lines.join('\n');
}

function buildModuleGraph(modules) {
  const edges = [];
  const outgoing = {};
  const incoming = {};

  // Build a lookup: for each module, collect the directory prefix used to match resolved paths.
  // _root module covers files at the top level (no directory prefix).
  // Other modules cover files under their path (e.g., "generators", "languages").
  const modulesByPath = new Map(modules.map((m) => [m.path, m]));

  for (const mod of modules) {
    outgoing[mod.path] = [];
    if (!incoming[mod.path]) incoming[mod.path] = [];

    for (const imp of (mod.allImports || [])) {
      // Only resolve relative imports (start with . or /)
      if (!imp.source.startsWith('.') && !imp.source.startsWith('/')) continue;

      // Resolve the import source relative to the importing file's directory
      const importingFile = imp.file || '';
      const importingDir = importingFile.includes('/')
        ? importingFile.slice(0, importingFile.lastIndexOf('/'))
        : '';
      const resolved = resolveRelativePath(importingDir, imp.source);

      // Determine which module the resolved path belongs to
      const targetModule = findOwningModule(resolved, modules, mod);
      if (targetModule && targetModule.path !== mod.path) {
        if (!outgoing[mod.path].includes(targetModule.path)) {
          outgoing[mod.path].push(targetModule.path);
        }
        if (!incoming[targetModule.path]) incoming[targetModule.path] = [];
        if (!incoming[targetModule.path].includes(mod.path)) {
          incoming[targetModule.path].push(mod.path);
        }
        edges.push({ from: mod.path, to: targetModule.path });
      }
    }
  }

  // Deduplicate edges
  const seen = new Set();
  const uniqueEdges = edges.filter((e) => {
    const key = `${e.from}->${e.to}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return { edges: uniqueEdges, outgoing, incoming };
}

/**
 * Resolve a relative import path against a directory.
 * e.g., resolveRelativePath('generators', '../analyze.js') => 'analyze.js'
 *       resolveRelativePath('', './languages/javascript.js') => 'languages/javascript.js'
 */
function resolveRelativePath(fromDir, importSource) {
  // Remove file extension variations for matching
  const parts = fromDir ? fromDir.split('/') : [];
  const importParts = importSource.split('/');

  for (const seg of importParts) {
    if (seg === '.' || seg === '') continue;
    if (seg === '..') {
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

/**
 * Find which module owns a resolved file path.
 * Picks the most specific (longest path) module whose path is a prefix of the resolved path.
 * Files at the root level (no directory) belong to _root.
 */
function findOwningModule(resolvedPath, modules, excludeMod) {
  // The directory of the resolved path
  const resolvedDir = resolvedPath.includes('/')
    ? resolvedPath.slice(0, resolvedPath.lastIndexOf('/'))
    : '';

  let best = null;
  let bestLen = -1;

  for (const mod of modules) {
    if (mod.path === '_root') {
      // _root owns files with no directory prefix
      if (resolvedDir === '' && bestLen < 0) {
        best = mod;
        bestLen = 0;
      }
    } else {
      // Module owns files whose directory starts with its path
      if ((resolvedDir === mod.path || resolvedDir.startsWith(mod.path + '/')) && mod.path.length > bestLen) {
        best = mod;
        bestLen = mod.path.length;
      }
    }
  }
  return best;
}

function buildLanguageBreakdown(modules) {
  const langMap = {};
  for (const mod of modules) {
    for (const file of (mod.files || [])) {
      const fa = file.analysis || file;
      const lang = fa.language || 'unknown';
      if (!langMap[lang]) langMap[lang] = { files: 0, loc: 0 };
      langMap[lang].files++;
      langMap[lang].loc += fa.loc || 0;
    }
  }
  return Object.entries(langMap)
    .map(([language, stats]) => ({ language, ...stats }))
    .sort((a, b) => b.loc - a.loc);
}

function sanitizeId(path) {
  return path.replace(/[^a-zA-Z0-9_]/g, '_');
}

function moduleDisplayName(mod) {
  if (!mod) return '';
  if (typeof mod === 'string') return mod === '_root' ? 'src' : mod;
  return mod.name === '_root' ? (mod.dirBasename || 'src') : mod.name;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Infer a role label for a module based on its name and exports.
 */
function inferModuleRole(mod) {
  const name = mod.name.toLowerCase();
  if (name === '_root') return 'Core';
  if (name.includes('generator') || name.includes('render') || name.includes('template')) return 'Output';
  if (name.includes('lang') || name.includes('parser') || name.includes('analyz')) return 'Analysis';
  if (name.includes('ui') || name.includes('view') || name.includes('component') || name.includes('frontend')) return 'Frontend';
  if (name.includes('test') || name.includes('spec')) return 'Testing';
  if (name.includes('util') || name.includes('helper') || name.includes('lib')) return 'Utility';
  if (name.includes('config') || name.includes('setting')) return 'Configuration';
  if (name.includes('api') || name.includes('route') || name.includes('server')) return 'API';
  if (name.includes('bin') || name.includes('cli') || name.includes('cmd')) return 'CLI';
  const exportCount = (mod.allExports || []).length;
  return exportCount > 10 ? 'Library' : exportCount > 0 ? 'Module' : 'Internal';
}

/**
 * Infer a short responsibility description from a module's exports.
 */
function inferResponsibility(mod) {
  const exports = (mod.allExports || []);
  if (exports.length === 0) return 'Internal implementation';
  const names = [...new Set(exports.map((e) => e.name))].slice(0, 6);
  const summary = names.map((n) => camelCaseToWords(n)).join(', ');
  return summary || 'Various utilities';
}

function camelCaseToWords(name) {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase();
}

