import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { analyzeFile, analyzeModule, detectCircularDeps } from '../../src/analyze.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SCAN_FIXTURES = join(__dirname, '..', 'fixtures', 'scan-fixtures');

describe('analyzeFile', () => {
  it('analyzes a JavaScript file', () => {
    const file = {
      absolutePath: join(SCAN_FIXTURES, 'sample.js'),
      relativePath: 'sample.js',
      extension: '.js',
    };
    const result = analyzeFile(file);
    assert.equal(result.language, 'javascript');
    assert.ok(result.loc > 0);
    assert.ok(result.exports.length > 0);
    assert.ok(result.imports.length > 0);
    assert.ok(result.functions.length > 0);
    assert.ok(result.classes.length > 0);
    assert.ok(result.source.length > 0);
  });

  it('analyzes a Python file', () => {
    const file = {
      absolutePath: join(SCAN_FIXTURES, 'sample.py'),
      relativePath: 'sample.py',
      extension: '.py',
    };
    const result = analyzeFile(file);
    assert.equal(result.language, 'python');
    assert.ok(result.loc > 0);
    assert.ok(result.exports.length > 0);
    assert.ok(result.imports.length > 0);
    assert.ok(result.functions.length > 0);
  });

  it('analyzes a Go file', () => {
    const file = {
      absolutePath: join(SCAN_FIXTURES, 'sample.go'),
      relativePath: 'sample.go',
      extension: '.go',
    };
    const result = analyzeFile(file);
    assert.equal(result.language, 'go');
    assert.ok(result.loc > 0);
    assert.ok(result.exports.length > 0);
    assert.ok(result.imports.length > 0);
    assert.ok(result.functions.length > 0);
  });

  it('returns empty analysis for unknown extensions', () => {
    const file = {
      absolutePath: join(SCAN_FIXTURES, 'sample.js'),
      relativePath: 'sample.xyz',
      extension: '.xyz',
    };
    const result = analyzeFile(file);
    assert.equal(result.language, 'unknown');
    assert.equal(result.exports.length, 0);
    assert.equal(result.loc, 0);
  });

  it('preserves full source for downstream extraction', () => {
    const file = {
      absolutePath: join(SCAN_FIXTURES, 'sample.js'),
      relativePath: 'sample.js',
      extension: '.js',
    };
    const result = analyzeFile(file);
    assert.ok(typeof result.source === 'string');
    assert.ok(result.source.length > 0);
  });
});

describe('analyzeModule', () => {
  it('aggregates file analyses into a module', () => {
    const mod = {
      name: 'test-module',
      path: 'test-module',
      files: [
        { absolutePath: join(SCAN_FIXTURES, 'sample.js'), relativePath: 'sample.js', extension: '.js' },
        { absolutePath: join(SCAN_FIXTURES, 'sample.py'), relativePath: 'sample.py', extension: '.py' },
      ],
    };
    const result = analyzeModule(mod, [mod]);
    assert.equal(result.name, 'test-module');
    assert.ok(result.totalLoc > 0);
    assert.ok(result.allExports.length > 0);
    assert.ok(result.allImports.length > 0);
    assert.ok(result.languages.javascript > 0);
    assert.ok(result.languages.python > 0);
    assert.ok(['low', 'medium', 'high'].includes(result.complexity));
  });

  it('classifies internal vs external dependencies', () => {
    const mod = {
      name: 'test-module',
      path: 'test-module',
      files: [
        { absolutePath: join(SCAN_FIXTURES, 'sample.js'), relativePath: 'sample.js', extension: '.js' },
      ],
    };
    const result = analyzeModule(mod, [mod]);
    // sample.js imports 'express' (external) and 'fs/promises' (external)
    assert.ok(result.externalDeps.length > 0);
  });
});

describe('detectCircularDeps', () => {
  it('returns empty array when no circular deps', () => {
    const modules = [
      { path: 'a', allImports: [{ source: './b' }] },
      { path: 'b', allImports: [] },
    ];
    const circular = detectCircularDeps(modules);
    assert.deepEqual(circular, []);
  });

  it('detects circular dependencies', () => {
    const modules = [
      { path: 'a', allImports: [{ source: 'something/b/file' }] },
      { path: 'b', allImports: [{ source: 'something/a/file' }] },
    ];
    const circular = detectCircularDeps(modules);
    assert.ok(circular.length > 0);
  });
});
