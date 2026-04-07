import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateProjectFlows } from '../../../src/generators/project-flows.js';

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

function makeFunction(name, { file, module, body, docstring, isExported, params } = {}) {
  return {
    name,
    params: params || '',
    body: body || '',
    docstring: docstring || null,
    isExported: isExported !== undefined ? isExported : true,
  };
}

describe('generateProjectFlows', () => {
  it('returns null when fewer than 2 modules', () => {
    const result = generateProjectFlows([makeMod()]);
    assert.equal(result, null);
  });

  it('returns null for empty input', () => {
    assert.equal(generateProjectFlows(null), null);
    assert.equal(generateProjectFlows([]), null);
  });

  it('returns null when no cross-module calls exist', () => {
    const modules = [
      makeMod({
        name: 'alpha',
        path: 'alpha',
        files: [{
          path: 'alpha/a.js',
          functions: [makeFunction('startAlpha', { body: 'doLocalThing()' })],
        }],
        allExports: [{ name: 'startAlpha', kind: 'function', file: 'alpha/a.js' }],
      }),
      makeMod({
        name: 'beta',
        path: 'beta',
        files: [{
          path: 'beta/b.js',
          functions: [makeFunction('startBeta', { body: 'doOtherLocalThing()' })],
        }],
        allExports: [{ name: 'startBeta', kind: 'function', file: 'beta/b.js' }],
      }),
    ];
    const result = generateProjectFlows(modules);
    assert.equal(result, null);
  });

  it('generates flows for cross-module calls', () => {
    const modules = [
      makeMod({
        name: 'server',
        path: 'server',
        files: [{
          path: 'server/app.js',
          functions: [
            makeFunction('startServer', {
              body: 'const results = searchIndex(query); renderPage(results);',
              docstring: 'Start the HTTP server',
            }),
          ],
        }],
        allExports: [{ name: 'startServer', kind: 'function', file: 'server/app.js' }],
      }),
      makeMod({
        name: 'search',
        path: 'search',
        files: [{
          path: 'search/index.js',
          functions: [
            makeFunction('searchIndex', {
              body: 'return fuse.search(query);',
              docstring: 'Search the Fuse.js index',
            }),
          ],
        }],
        allExports: [{ name: 'searchIndex', kind: 'function', file: 'search/index.js' }],
      }),
      makeMod({
        name: 'renderer',
        path: 'renderer',
        files: [{
          path: 'renderer/page.js',
          functions: [
            makeFunction('renderPage', {
              body: 'return html;',
              docstring: 'Render HTML page',
            }),
          ],
        }],
        allExports: [{ name: 'renderPage', kind: 'function', file: 'renderer/page.js' }],
      }),
    ];

    const result = generateProjectFlows(modules);
    assert.ok(result !== null, 'should produce output');
    assert.ok(result.includes('# Flows'), 'should have title');
    assert.ok(result.includes('title: "Flows"'), 'should have frontmatter');
    assert.ok(result.includes('`startServer()`'), 'should reference entry point');
    assert.ok(result.includes('sequenceDiagram'), 'should have sequence diagram');
    assert.ok(result.includes('**Steps:**'), 'should have steps section');
    assert.ok(result.includes('**Modules involved:**'), 'should list modules');
  });

  it('includes docstring descriptions in steps', () => {
    const modules = [
      makeMod({
        name: 'api',
        path: 'api',
        files: [{
          path: 'api/handler.js',
          functions: [
            makeFunction('initApi', {
              body: 'connectDb();',
              docstring: 'Initialize the API layer.',
            }),
          ],
        }],
        allExports: [{ name: 'initApi', kind: 'function', file: 'api/handler.js' }],
      }),
      makeMod({
        name: 'db',
        path: 'db',
        files: [{
          path: 'db/connect.js',
          functions: [
            makeFunction('connectDb', {
              body: 'return pool.connect();',
              docstring: 'Connect to the database pool.',
            }),
          ],
        }],
        allExports: [{ name: 'connectDb', kind: 'function', file: 'db/connect.js' }],
      }),
    ];

    const result = generateProjectFlows(modules);
    assert.ok(result !== null);
    assert.ok(result.includes('Initialize the API layer'), 'should use docstring');
    assert.ok(result.includes('Connect to the database pool'), 'should use docstring for downstream');
  });

  it('uses camelCase expansion when no docstring', () => {
    const modules = [
      makeMod({
        name: 'core',
        path: 'core',
        files: [{
          path: 'core/main.js',
          functions: [
            makeFunction('runServer', { body: 'buildSearchIndex();' }),
          ],
        }],
        allExports: [{ name: 'runServer', kind: 'function', file: 'core/main.js' }],
      }),
      makeMod({
        name: 'indexer',
        path: 'indexer',
        files: [{
          path: 'indexer/build.js',
          functions: [
            makeFunction('buildSearchIndex', { body: 'return index;' }),
          ],
        }],
        allExports: [{ name: 'buildSearchIndex', kind: 'function', file: 'indexer/build.js' }],
      }),
    ];

    const result = generateProjectFlows(modules);
    assert.ok(result !== null);
    // camelCaseToDescription('buildSearchIndex') => 'Build search index'
    assert.ok(result.includes('Build search index'), 'should use camelCase expansion');
  });

  it('respects max 15 interactions per diagram', () => {
    // Create a long chain across many modules
    const modules = [];
    const fnNames = [];
    for (let i = 0; i < 20; i++) {
      const modName = `mod${i}`;
      const fnName = i === 0 ? 'startChain' : `step${i}`;
      const nextFn = i < 19 ? (i === 0 ? 'step1' : `step${i + 1}`) : '';
      const body = nextFn ? `${nextFn}();` : 'done();';
      fnNames.push(fnName);
      modules.push(makeMod({
        name: modName,
        path: modName,
        files: [{
          path: `${modName}/file.js`,
          functions: [makeFunction(fnName, { body })],
        }],
        allExports: [{ name: fnName, kind: 'function', file: `${modName}/file.js` }],
      }));
    }

    const result = generateProjectFlows(modules);
    assert.ok(result !== null);
    // Count the number of ->>+ interactions in the sequence diagram
    const interactions = (result.match(/->>[\+]/g) || []);
    assert.ok(interactions.length <= 15, `should have at most 15 interactions, got ${interactions.length}`);
  });

  it('caps at 8 flows max', () => {
    // Create many independent cross-module flows
    const modules = [];
    for (let i = 0; i < 12; i++) {
      const entryMod = `entry${i}`;
      const targetMod = `target${i}`;
      const entryFn = `startFlow${i}`;
      const targetFn = `handleFlow${i}`;

      modules.push(makeMod({
        name: entryMod,
        path: entryMod,
        files: [{
          path: `${entryMod}/main.js`,
          functions: [makeFunction(entryFn, { body: `${targetFn}();` })],
        }],
        allExports: [{ name: entryFn, kind: 'function', file: `${entryMod}/main.js` }],
      }));
      modules.push(makeMod({
        name: targetMod,
        path: targetMod,
        files: [{
          path: `${targetMod}/handler.js`,
          functions: [makeFunction(targetFn, { body: 'return result;' })],
        }],
        allExports: [{ name: targetFn, kind: 'function', file: `${targetMod}/handler.js` }],
      }));
    }

    const result = generateProjectFlows(modules);
    assert.ok(result !== null);
    const flowHeaders = (result.match(/^## .+ Flow$/gm) || []);
    assert.ok(flowHeaders.length <= 8, `should have at most 8 flows, got ${flowHeaders.length}`);
  });

  it('clusters entry points with overlapping call graphs', () => {
    // Two entry points that call the same downstream functions
    const modules = [
      makeMod({
        name: 'api',
        path: 'api',
        files: [{
          path: 'api/routes.js',
          functions: [
            makeFunction('initGetRoute', { body: 'validateInput(); queryDatabase();' }),
            makeFunction('initPostRoute', { body: 'validateInput(); queryDatabase();' }),
          ],
        }],
        allExports: [
          { name: 'initGetRoute', kind: 'function', file: 'api/routes.js' },
          { name: 'initPostRoute', kind: 'function', file: 'api/routes.js' },
        ],
      }),
      makeMod({
        name: 'validation',
        path: 'validation',
        files: [{
          path: 'validation/check.js',
          functions: [
            makeFunction('validateInput', { body: 'return true;' }),
          ],
        }],
        allExports: [{ name: 'validateInput', kind: 'function', file: 'validation/check.js' }],
      }),
      makeMod({
        name: 'database',
        path: 'database',
        files: [{
          path: 'database/query.js',
          functions: [
            makeFunction('queryDatabase', { body: 'return rows;' }),
          ],
        }],
        allExports: [{ name: 'queryDatabase', kind: 'function', file: 'database/query.js' }],
      }),
    ];

    const result = generateProjectFlows(modules);
    assert.ok(result !== null);
    // Both entry points should be clustered into the same flow (>50% overlap)
    const flowHeaders = (result.match(/^## .+ Flow$/gm) || []);
    // With high overlap, they should be in 1 flow
    assert.equal(flowHeaders.length, 1, 'overlapping entry points should be clustered into one flow');
    // Both entry points should be listed
    assert.ok(result.includes('`initGetRoute()`'), 'should list first entry point');
    assert.ok(result.includes('`initPostRoute()`'), 'should list second entry point');
  });

  it('generates valid mermaid syntax with participant declarations', () => {
    const modules = [
      makeMod({
        name: 'server',
        path: 'server',
        files: [{
          path: 'server/main.js',
          functions: [
            makeFunction('setupServer', { body: 'buildIndex();' }),
          ],
        }],
        allExports: [{ name: 'setupServer', kind: 'function', file: 'server/main.js' }],
      }),
      makeMod({
        name: 'search',
        path: 'search',
        files: [{
          path: 'search/build.js',
          functions: [
            makeFunction('buildIndex', { body: 'return idx;' }),
          ],
        }],
        allExports: [{ name: 'buildIndex', kind: 'function', file: 'search/build.js' }],
      }),
    ];

    const result = generateProjectFlows(modules);
    assert.ok(result !== null);
    assert.ok(result.includes('participant server as server'), 'should declare participant');
    assert.ok(result.includes('participant search as search'), 'should declare participant');
    assert.ok(result.includes('server->>+search: buildIndex()'), 'should show cross-module call');
  });
});
