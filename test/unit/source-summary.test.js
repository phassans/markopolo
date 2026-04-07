import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractSourceSummary } from '../../src/source-summary.js';

describe('extractSourceSummary', () => {
  it('returns empty string for empty source', () => {
    assert.equal(extractSourceSummary('', {}, 2000), '');
    assert.equal(extractSourceSummary(null, {}, 2000), '');
  });

  it('returns full source when within budget', () => {
    const source = 'const x = 1;\nconst y = 2;';
    assert.equal(extractSourceSummary(source, {}, 2000), source);
  });

  it('falls back to slice when no analysis data', () => {
    const source = 'x'.repeat(5000);
    const result = extractSourceSummary(source, {}, 2000);
    assert.equal(result.length, 2000);
  });

  it('falls back to slice when analysis has empty arrays', () => {
    const source = 'x'.repeat(5000);
    const analysis = { functions: [], classes: [], exports: [] };
    const result = extractSourceSummary(source, analysis, 2000);
    assert.equal(result.length, 2000);
  });

  it('extracts imports and exported function signatures', () => {
    const fillerLines = Array(200).fill('  // filler line').join('\n');
    const source = `import express from 'express';
import { readFile } from 'fs/promises';

/**
 * Start the HTTP server.
 * @param {number} port - Port number
 * @returns {Promise<void>}
 */
export async function startServer(port) {
  const app = express();
  app.get('/', (req, res) => res.send('ok'));
${fillerLines}
  app.listen(port);
}

function internalHelper() {
  return 42;
}

/**
 * Stop the server gracefully.
 */
export function stopServer() {
  process.exit(0);
}`;

    const analysis = {
      functions: [
        { name: 'startServer', line: 9, isExported: true, docstring: 'Start the HTTP server.', params: 'port', docParams: [], docReturns: null, paramTypes: [] },
        { name: 'internalHelper', line: 215, isExported: false, docstring: null, params: '', docParams: [], docReturns: null, paramTypes: [] },
        { name: 'stopServer', line: 222, isExported: true, docstring: 'Stop the server gracefully.', params: '', docParams: [], docReturns: null, paramTypes: [] },
      ],
      exports: [
        { name: 'startServer', kind: 'function', line: 9 },
        { name: 'stopServer', kind: 'function', line: 222 },
      ],
      classes: [],
      imports: [
        { source: 'express', specifiers: ['express'], line: 1 },
        { source: 'fs/promises', specifiers: ['readFile'], line: 2 },
      ],
    };

    const result = extractSourceSummary(source, analysis, 2000);

    // Should include imports
    assert.ok(result.includes("import express from 'express'"), 'should include import');
    // Should include exported function signatures
    assert.ok(result.includes('export async function startServer'), 'should include startServer signature');
    assert.ok(result.includes('export function stopServer'), 'should include stopServer signature');
    // Should include JSDoc
    assert.ok(result.includes('Start the HTTP server'), 'should include JSDoc');
    // Should NOT include the internal helper (no docstring, not exported)
    assert.ok(!result.includes('internalHelper'), 'should not include non-exported undocumented function');
    // Should be within budget
    assert.ok(result.length <= 2000, `result length ${result.length} should be <= 2000`);
  });

  it('includes route definitions when present', () => {
    const source = `import express from 'express';

const app = express();

// Health check
app.get('/health', (req, res) => res.json({ ok: true }));

// Create user
app.post('/api/users', async (req, res) => {
  const user = await createUser(req.body);
  res.json(user);
});

${'// lots of middleware\n'.repeat(200)}
`;

    const analysis = {
      functions: [],
      exports: [],
      classes: [],
      imports: [{ source: 'express', specifiers: ['express'], line: 1 }],
    };

    const result = extractSourceSummary(source, analysis, 2000);
    // Should include route patterns
    assert.ok(result.includes("app.get('/health'"), 'should include GET route');
    assert.ok(result.includes("app.post('/api/users'"), 'should include POST route');
  });

  it('includes documented non-exported functions when budget allows', () => {
    const source = `import { something } from './util.js';

/**
 * Public entry point.
 */
export function main() {
  return doWork();
}

/**
 * Internal worker with important docs.
 */
function doWork() {
  return 42;
}

${'// padding\n'.repeat(200)}
`;

    const analysis = {
      functions: [
        { name: 'main', line: 6, isExported: true, docstring: 'Public entry point.', params: '', docParams: [], docReturns: null, paramTypes: [] },
        { name: 'doWork', line: 13, isExported: false, docstring: 'Internal worker with important docs.', params: '', docParams: [], docReturns: null, paramTypes: [] },
      ],
      exports: [{ name: 'main', kind: 'function', line: 6 }],
      classes: [],
      imports: [{ source: './util.js', specifiers: ['something'], line: 1 }],
    };

    const result = extractSourceSummary(source, analysis, 2000);
    assert.ok(result.includes('export function main'), 'should include exported function');
    assert.ok(result.includes('function doWork'), 'should include documented non-exported function');
  });

  it('respects maxChars budget', () => {
    const source = `import a from 'a';
import b from 'b';
import c from 'c';

/** Doc for fn1 */
export function fn1() { return 1; }

/** Doc for fn2 */
export function fn2() { return 2; }

/** Doc for fn3 */
export function fn3() { return 3; }

${'// padding\n'.repeat(200)}
`;

    const analysis = {
      functions: [
        { name: 'fn1', line: 6, isExported: true, docstring: 'Doc for fn1', params: '', docParams: [], docReturns: null, paramTypes: [] },
        { name: 'fn2', line: 9, isExported: true, docstring: 'Doc for fn2', params: '', docParams: [], docReturns: null, paramTypes: [] },
        { name: 'fn3', line: 12, isExported: true, docstring: 'Doc for fn3', params: '', docParams: [], docReturns: null, paramTypes: [] },
      ],
      exports: [
        { name: 'fn1', kind: 'function', line: 6 },
        { name: 'fn2', kind: 'function', line: 9 },
        { name: 'fn3', kind: 'function', line: 12 },
      ],
      classes: [],
      imports: [],
    };

    const result = extractSourceSummary(source, analysis, 300);
    assert.ok(result.length <= 300, `result length ${result.length} should be <= 300`);
  });

  it('handles analysis with null/undefined fields gracefully', () => {
    const source = 'x'.repeat(5000);
    const analysis = { functions: null, classes: undefined, exports: [] };
    const result = extractSourceSummary(source, analysis, 2000);
    assert.equal(result.length, 2000);
  });
});
