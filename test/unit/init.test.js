import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { existsSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'fs';
import { buildOverviewFromAnalysis, runInit } from '../../src/init.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SCAN_FIXTURES = join(__dirname, '..', 'fixtures', 'scan-fixtures');

describe('buildOverviewFromAnalysis', () => {
  it('generates markdown with a title', () => {
    const mod = {
      name: 'my-module',
      path: 'src/my-module',
      files: [
        { path: 'src/my-module/index.js', loc: 100, exports: [{ name: 'foo', kind: 'function' }], complexity: 'low' },
      ],
      allExports: [{ name: 'foo', kind: 'function', file: 'src/my-module/index.js' }],
      externalDeps: ['express'],
      internalDeps: ['./utils'],
      totalLoc: 100,
      complexity: 'low',
    };
    const md = buildOverviewFromAnalysis(mod);
    assert.ok(md.includes('# My-module'));
  });

  it('includes a files table with functions and classes columns', () => {
    const mod = {
      name: 'test-mod',
      path: 'test-mod',
      files: [
        { path: 'test-mod/a.js', loc: 50, exports: [{ name: 'a', kind: 'function' }], functions: [{ name: 'a' }], classes: [], complexity: 'low' },
        { path: 'test-mod/b.js', loc: 30, exports: [], functions: [], classes: [], complexity: 'medium' },
      ],
      allExports: [{ name: 'a', kind: 'function', file: 'test-mod/a.js' }],
      externalDeps: [],
      internalDeps: [],
      totalLoc: 80,
      complexity: 'low',
    };
    const md = buildOverviewFromAnalysis(mod);
    assert.ok(md.includes('## Files'));
    assert.ok(md.includes('| File | LOC | Exports | Functions | Classes | Complexity |'));
    assert.ok(md.includes('| a.js | 50 | 1 | 1 | 0 | low |'));
    assert.ok(md.includes('| b.js | 30 | 0 | 0 | 0 | medium |'));
  });

  it('includes key exports section when exports exist', () => {
    const mod = {
      name: 'exp-mod',
      path: 'exp-mod',
      files: [{ path: 'exp-mod/index.js', loc: 10, exports: [{ name: 'run', kind: 'function' }], functions: [{ name: 'run', isExported: true }], classes: [], complexity: 'low' }],
      allExports: [{ name: 'run', kind: 'function', file: 'exp-mod/index.js' }],
      externalDeps: [],
      internalDeps: [],
      totalLoc: 10,
      complexity: 'low',
    };
    const md = buildOverviewFromAnalysis(mod);
    assert.ok(md.includes('## Key Exports'));
    assert.ok(md.includes('`run` (function)'));
  });

  it('omits key exports section when no exports', () => {
    const mod = {
      name: 'no-exp',
      path: 'no-exp',
      files: [{ path: 'no-exp/x.js', loc: 5, exports: [], functions: [], classes: [], complexity: 'low' }],
      allExports: [],
      externalDeps: [],
      internalDeps: [],
      totalLoc: 5,
      complexity: 'low',
    };
    const md = buildOverviewFromAnalysis(mod);
    assert.ok(!md.includes('## Key Exports'));
  });

  it('includes dependencies section when deps exist', () => {
    const mod = {
      name: 'dep-mod',
      path: 'dep-mod',
      files: [{ path: 'dep-mod/index.js', loc: 20, exports: [], functions: [], classes: [], complexity: 'low', imports: [{ source: 'express', specifiers: [] }, { source: 'chalk', specifiers: [] }, { source: './utils', specifiers: [] }] }],
      allExports: [],
      externalDeps: ['express', 'chalk'],
      internalDeps: ['./utils'],
      totalLoc: 20,
      complexity: 'low',
    };
    const md = buildOverviewFromAnalysis(mod);
    assert.ok(md.includes('## Dependencies'));
    assert.ok(md.includes('**External packages:**'));
    assert.ok(md.includes('**Internal modules:**'));
  });

  it('omits dependencies section when no deps', () => {
    const mod = {
      name: 'no-dep',
      path: 'no-dep',
      files: [{ path: 'no-dep/x.js', loc: 5, exports: [], functions: [], classes: [], complexity: 'low' }],
      allExports: [],
      externalDeps: [],
      internalDeps: [],
      totalLoc: 5,
      complexity: 'low',
    };
    const md = buildOverviewFromAnalysis(mod);
    assert.ok(!md.includes('## Dependencies'));
  });

  it('includes stats footer', () => {
    const mod = {
      name: 'stats-mod',
      path: 'stats-mod',
      files: [
        { path: 'stats-mod/a.js', loc: 50, exports: [], complexity: 'low' },
        { path: 'stats-mod/b.js', loc: 30, exports: [], complexity: 'low' },
      ],
      allExports: [],
      externalDeps: [],
      internalDeps: [],
      totalLoc: 80,
      complexity: 'medium',
    };
    const md = buildOverviewFromAnalysis(mod);
    assert.ok(md.includes('2 files'));
    assert.ok(md.includes('80 LOC'));
    assert.ok(md.includes('medium complexity'));
  });
});

describe('runInit', () => {
  const outDir = join(__dirname, '..', 'fixtures', '.test-docs-output');
  const testMarkopoloDir = join(outDir, '.markopolo-test');

  beforeEach(() => {
    if (existsSync(outDir)) rmSync(outDir, { recursive: true });
    if (existsSync(testMarkopoloDir)) rmSync(testMarkopoloDir, { recursive: true });
  });

  afterEach(() => {
    if (existsSync(outDir)) rmSync(outDir, { recursive: true });
    if (existsSync(testMarkopoloDir)) rmSync(testMarkopoloDir, { recursive: true });
  });

  it('creates markdown output from scan-fixtures', async () => {
    await runInit({
      dir: SCAN_FIXTURES,
      outDir,
      apiKey: '',
      model: '',
      includeTests: false,
      only: null,
      force: false,
      markopoloDir: testMarkopoloDir,
    });
    // The _root module should produce scan-fixtures/reference.md (named after source dir)
    const rootDoc = join(outDir, 'test', 'fixtures', 'scan-fixtures', 'reference.md');
    assert.ok(existsSync(rootDoc), 'core/reference.md should be created for root-level files');
    const content = readFileSync(rootDoc, 'utf8');
    assert.ok(content.includes('## Quick Reference'));
    assert.ok(content.includes('## Files'));
  });

  it('skips existing files without --force', async () => {
    // First run
    await runInit({
      dir: SCAN_FIXTURES,
      outDir,
      apiKey: '',
      model: '',
      includeTests: false,
      only: null,
      force: false,
      markopoloDir: testMarkopoloDir,
    });
    const rootDoc = join(outDir, 'test', 'fixtures', 'scan-fixtures', 'reference.md');
    const firstContent = readFileSync(rootDoc, 'utf8');

    // Second run without force — should skip
    await runInit({
      dir: SCAN_FIXTURES,
      outDir,
      apiKey: '',
      model: '',
      includeTests: false,
      only: null,
      force: false,
      markopoloDir: testMarkopoloDir,
    });
    const secondContent = readFileSync(rootDoc, 'utf8');
    assert.equal(firstContent, secondContent);
  });

  it('regenerates files with --force', async () => {
    // First run
    await runInit({
      dir: SCAN_FIXTURES,
      outDir,
      apiKey: '',
      model: '',
      includeTests: false,
      only: null,
      force: false,
      markopoloDir: testMarkopoloDir,
    });
    const rootDoc = join(outDir, 'test', 'fixtures', 'scan-fixtures', 'reference.md');
    assert.ok(existsSync(rootDoc));

    // Mutate the file to prove --force actually regenerates it
    writeFileSync(rootDoc, 'JUNK CONTENT THAT SHOULD BE REPLACED', 'utf8');

    // Second run with force — should overwrite the junk
    await runInit({
      dir: SCAN_FIXTURES,
      outDir,
      apiKey: '',
      model: '',
      includeTests: false,
      only: null,
      force: true,
      markopoloDir: testMarkopoloDir,
    });
    const content = readFileSync(rootDoc, 'utf8');
    assert.ok(!content.includes('JUNK'), 'file should have been regenerated, not left as junk');
    assert.ok(content.includes('## Quick Reference'));
  });

  it('regenerates docs when source hash changes', async () => {
    // Create a temporary source directory with a file
    const tempSrcDir = join(__dirname, '..', 'fixtures', '.test-src-hash');
    mkdirSync(tempSrcDir, { recursive: true });
    writeFileSync(join(tempSrcDir, 'thing.js'), 'export function hello() { return 1; }\n', 'utf8');

    // First run
    await runInit({
      dir: tempSrcDir,
      outDir,
      apiKey: '',
      model: '',
      includeTests: false,
      only: null,
      force: false,
      markopoloDir: testMarkopoloDir,
    });

    const docDir = join(outDir, 'test', 'fixtures', '.test-src-hash');
    const overviewPath = join(docDir, 'reference.md');
    assert.ok(existsSync(overviewPath), 'reference.md should exist after first run');
    const firstContent = readFileSync(overviewPath, 'utf8');
    assert.ok(firstContent.includes('thing.js'));

    // Add a new file — hash changes, should regenerate
    writeFileSync(join(tempSrcDir, 'extra.js'), 'export function extra() { return 2; }\n', 'utf8');

    await runInit({
      dir: tempSrcDir,
      outDir,
      apiKey: '',
      model: '',
      includeTests: false,
      only: null,
      force: false,
      markopoloDir: testMarkopoloDir,
    });

    const secondContent = readFileSync(overviewPath, 'utf8');
    assert.ok(secondContent.includes('extra.js'), 'docs should include the new file after hash change');

    // Cleanup
    rmSync(tempSrcDir, { recursive: true });
  });

  it('removes stale doc directories for deleted modules', async () => {
    // Create a temp source dir with two subdirectories (two modules)
    const tempSrcDir = join(__dirname, '..', 'fixtures', '.test-src-stale');
    mkdirSync(join(tempSrcDir, 'alpha'), { recursive: true });
    mkdirSync(join(tempSrcDir, 'beta'), { recursive: true });
    writeFileSync(join(tempSrcDir, 'alpha', 'a.js'), 'export function a() {}\n', 'utf8');
    writeFileSync(join(tempSrcDir, 'beta', 'b.js'), 'export function b() {}\n', 'utf8');

    // First run — generates docs for both modules
    await runInit({
      dir: tempSrcDir,
      outDir,
      apiKey: '',
      model: '',
      includeTests: false,
      only: null,
      force: false,
      markopoloDir: testMarkopoloDir,
    });

    const rootDir = join(outDir, 'test', 'fixtures', '.test-src-stale');
    const alphaDocDir = join(rootDir, 'alpha');
    const betaDocDir = join(rootDir, 'beta');
    assert.ok(existsSync(join(alphaDocDir, 'reference.md')), 'alpha docs should exist');
    assert.ok(existsSync(join(betaDocDir, 'reference.md')), 'beta docs should exist');

    // Delete the beta source directory
    rmSync(join(tempSrcDir, 'beta'), { recursive: true });

    // Second run — should clean up beta docs
    await runInit({
      dir: tempSrcDir,
      outDir,
      apiKey: '',
      model: '',
      includeTests: false,
      only: null,
      force: true,
      markopoloDir: testMarkopoloDir,
    });

    assert.ok(existsSync(join(alphaDocDir, 'reference.md')), 'alpha docs should still exist');
    assert.ok(!existsSync(join(betaDocDir, 'reference.md')), 'beta docs should be removed after source deletion');

    // Cleanup
    rmSync(tempSrcDir, { recursive: true });
  });

  it('filters modules with --only', async () => {
    // Use a path that won't match any module in scan-fixtures
    await runInit({
      dir: SCAN_FIXTURES,
      outDir,
      apiKey: '',
      model: '',
      includeTests: false,
      only: ['nonexistent/path'],
      force: false,
      markopoloDir: testMarkopoloDir,
    });
    // No output should be created for non-matching filter
    const rootDoc = join(outDir, 'reference.md');
    assert.ok(!existsSync(rootDoc), 'reference.md should not be created when --only filters it out');
  });
});
