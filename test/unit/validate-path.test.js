import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { join, relative } from 'path';
import { tmpdir } from 'os';
import {
  findProjectRoot,
  getMarkopoloDir,
  readConfig,
  writeConfig,
  findMatchingModules,
} from '../../src/project.js';

let tmpDirs = [];

function makeTmpDir() {
  const dir = mkdtempSync(join(tmpdir(), 'markopolo-vp-'));
  tmpDirs.push(dir);
  return dir;
}

/**
 * Create a project structure with .git marker and .markopolo/config.json
 * with the given module keys.
 */
function createProject(moduleKeys) {
  const root = makeTmpDir();
  mkdirSync(join(root, '.git'));
  const mpDir = getMarkopoloDir(root);
  mkdirSync(join(mpDir, 'docs'), { recursive: true });
  const config = {
    version: 1,
    modules: {},
    settings: {},
  };
  for (const key of moduleKeys) {
    config.modules[key] = {
      sourcePath: key,
      docsPath: `docs/${key}`,
      generatedAt: new Date().toISOString(),
    };
  }
  writeConfig(mpDir, config);
  return root;
}

afterEach(() => {
  for (const dir of tmpDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  tmpDirs = [];
});

describe('validate-path matching logic', () => {
  it('detects exact module match', () => {
    const root = createProject(['src', 'src/ui', 'lib']);
    const config = readConfig(getMarkopoloDir(root));
    const matches = findMatchingModules(config, 'src/ui');
    assert.ok(matches.includes('src/ui'));
  });

  it('detects parent match (src contains src/ui)', () => {
    const root = createProject(['src/ui', 'src/api']);
    const config = readConfig(getMarkopoloDir(root));
    const matches = findMatchingModules(config, 'src');
    assert.ok(matches.length >= 2);
    assert.ok(matches.includes('src/ui'));
    assert.ok(matches.includes('src/api'));
  });

  it('detects child match (src/ui/components inside src/ui)', () => {
    const root = createProject(['src/ui']);
    const config = readConfig(getMarkopoloDir(root));
    const matches = findMatchingModules(config, 'src/ui/components');
    assert.ok(matches.includes('src/ui'));
  });

  it('returns no matches for unrelated path', () => {
    const root = createProject(['src', 'src/ui']);
    const config = readConfig(getMarkopoloDir(root));
    const matches = findMatchingModules(config, 'vendor');
    assert.deepEqual(matches, []);
  });

  it('does not falsely match test-markopolo against test module', () => {
    const root = createProject(['test']);
    const config = readConfig(getMarkopoloDir(root));
    const matches = findMatchingModules(config, 'test-markopolo');
    assert.deepEqual(matches, []);
  });

  it('does not falsely match src-old against src module', () => {
    const root = createProject(['src']);
    const config = readConfig(getMarkopoloDir(root));
    const matches = findMatchingModules(config, 'src-old');
    assert.deepEqual(matches, []);
  });

  it('project root detection: any modules documented means match', () => {
    const root = createProject(['src', 'lib']);
    const config = readConfig(getMarkopoloDir(root));
    // At project root, relPath would be '_root' (empty relative path mapped to _root)
    // The _root path does not match any module key, but the server has special
    // handling for resolved === vpRoot. We verify findMatchingModules returns
    // empty for _root, and the server would use the fallback check.
    const matches = findMatchingModules(config, '_root');
    assert.deepEqual(matches, []);
    // But moduleKeys exist, so the server's fallback would set hasGeneratedDocs = true
    const moduleKeys = Object.keys(config.modules);
    assert.ok(moduleKeys.length > 0);
  });

  it('works end-to-end: findProjectRoot + readConfig + findMatchingModules', () => {
    const root = createProject(['src/core', 'src/ui']);
    // Create a subdirectory to start from
    const sub = join(root, 'src', 'ui', 'dialogs');
    mkdirSync(sub, { recursive: true });
    // Walk up to find project root
    const foundRoot = findProjectRoot(sub);
    assert.equal(foundRoot, root);
    // Read config and check matches
    const config = readConfig(getMarkopoloDir(foundRoot));
    // relative path from root to sub
    const relPath = relative(foundRoot, sub);
    const matches = findMatchingModules(config, relPath);
    assert.ok(matches.includes('src/ui'));
  });

  it('handles config with no modules gracefully', () => {
    const root = createProject([]);
    const config = readConfig(getMarkopoloDir(root));
    const matches = findMatchingModules(config, 'src');
    assert.deepEqual(matches, []);
  });

  it('handles deeply nested module keys', () => {
    const root = createProject(['packages/frontend/src/components']);
    const config = readConfig(getMarkopoloDir(root));
    // Parent path should find the nested module
    const matches = findMatchingModules(config, 'packages');
    assert.ok(matches.includes('packages/frontend/src/components'));
    // Sibling should not match
    const noMatch = findMatchingModules(config, 'packages/backend');
    assert.deepEqual(noMatch, []);
  });
});
