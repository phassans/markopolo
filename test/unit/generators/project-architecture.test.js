import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateProjectArchitecture } from '../../../src/generators/project-architecture.js';

function makeMod(overrides = {}) {
  return {
    name: 'my-module',
    path: 'src/my-module',
    files: [],
    allExports: [],
    allImports: [],
    internalDeps: [],
    externalDeps: [],
    languages: { javascript: 1 },
    totalLoc: 0,
    complexity: 'low',
    ...overrides,
  };
}

describe('generateProjectArchitecture', () => {
  it('title is "Architecture"', () => {
    const result = generateProjectArchitecture([]);
    assert.ok(result.includes('# Architecture'));
  });

  it('renders mermaid module dependency graph', () => {
    const modules = [
      makeMod({
        name: 'api',
        path: 'src/api',
        totalLoc: 300,
        // Relative import from src/api/server.js to ../db/index.js resolves to src/db/index.js
        allImports: [{ source: '../db/index.js', file: 'src/api/server.js' }],
      }),
      makeMod({
        name: 'db',
        path: 'src/db',
        totalLoc: 200,
        allImports: [],
      }),
    ];
    const result = generateProjectArchitecture(modules);
    assert.ok(result.includes('```mermaid'));
    assert.ok(result.includes('graph TD'));
    assert.ok(result.includes('src_api'));
    assert.ok(result.includes('src_db'));
  });

  it('resolves relative imports across modules (e.g., ../analyze.js)', () => {
    const modules = [
      makeMod({
        name: '_root',
        path: '_root',
        totalLoc: 200,
        allImports: [{ source: './languages/javascript.js', file: 'analyze.js' }],
      }),
      makeMod({
        name: 'generators',
        path: 'generators',
        totalLoc: 150,
        allImports: [{ source: '../analyze.js', file: 'generators/api-reference.js' }],
      }),
      makeMod({
        name: 'languages',
        path: 'languages',
        totalLoc: 100,
        allImports: [],
      }),
    ];
    const result = generateProjectArchitecture(modules);
    assert.ok(result.includes('```mermaid'), 'should have mermaid graph');
    // generators should depend on _root (via ../analyze.js)
    assert.ok(result.includes('**Depends on:** src'), 'generators should depend on src (was _root)');
    // _root should depend on languages (via ./languages/javascript.js)
    assert.ok(result.includes('**Depends on:** languages'), '_root should depend on languages');
  });

  it('deduplicates key exports', () => {
    const modules = [
      makeMod({
        name: 'utils',
        path: 'src/utils',
        allExports: [
          { name: 'analyze', kind: 'function', file: 'utils.js' },
          { name: 'extensions', kind: 'const', file: 'utils.js' },
          { name: 'analyze', kind: 'function', file: 'utils.js' },
          { name: 'extensions', kind: 'const', file: 'utils.js' },
        ],
        allImports: [],
      }),
    ];
    const result = generateProjectArchitecture(modules);
    // Should show each export name only once
    const keyExportsLine = result.split('\n').find((l) => l.includes('Key exports'));
    const analyzeCount = (keyExportsLine.match(/`analyze`/g) || []).length;
    assert.equal(analyzeCount, 1, 'analyze should appear only once');
  });

  it('renders module profiles with roles', () => {
    const modules = [
      makeMod({
        name: 'utils',
        path: 'src/utils',
        allExports: Array.from({ length: 15 }, (_, i) => ({ name: `fn${i}`, kind: 'function', file: 'utils.js' })),
        allImports: [],
      }),
    ];
    const result = generateProjectArchitecture(modules);
    assert.ok(result.includes('### utils'));
    assert.ok(result.includes('**Role:** Utility'));
  });

  it('shows "None detected." for circular deps when no cycles', () => {
    const modules = [
      makeMod({ name: 'a', path: 'a', allImports: [] }),
      makeMod({ name: 'b', path: 'b', allImports: [] }),
    ];
    const result = generateProjectArchitecture(modules);
    assert.ok(result.includes('## Circular Dependencies'));
    assert.ok(result.includes('None detected.'));
  });

  it('renders language breakdown table', () => {
    const modules = [
      makeMod({
        name: 'web',
        path: 'src/web',
        files: [
          { path: 'src/web/app.js', language: 'javascript', loc: 200 },
          { path: 'src/web/style.ts', language: 'javascript', loc: 100 },
        ],
      }),
      makeMod({
        name: 'scripts',
        path: 'scripts',
        files: [
          { path: 'scripts/deploy.py', language: 'python', loc: 50 },
        ],
      }),
    ];
    const result = generateProjectArchitecture(modules);
    assert.ok(result.includes('## Language Breakdown'));
    assert.ok(result.includes('| Language | Files | LOC |'));
    assert.ok(result.includes('| javascript | 2 | 300 |'));
    assert.ok(result.includes('| python | 1 | 50 |'));
  });

  it('shows "No inter-module dependencies" when no edges', () => {
    const modules = [
      makeMod({ name: 'a', path: 'a', allImports: [] }),
    ];
    const result = generateProjectArchitecture(modules);
    assert.ok(result.includes('No inter-module dependencies detected.'));
  });
});
