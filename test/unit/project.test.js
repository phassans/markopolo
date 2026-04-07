import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import {
  findProjectRoot,
  getMarkopoloDir,
  readConfig,
  writeConfig,
  computeModuleHash,
  findMatchingModules,
} from '../../src/project.js';

let tmpDirs = [];

function makeTmpDir() {
  const dir = mkdtempSync(join(tmpdir(), 'markopolo-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  tmpDirs = [];
});

describe('findProjectRoot', () => {
  it('finds directory with .git', () => {
    const root = makeTmpDir();
    mkdirSync(join(root, '.git'));
    const sub = join(root, 'a', 'b');
    mkdirSync(sub, { recursive: true });
    assert.equal(findProjectRoot(sub), root);
  });

  it('finds directory with package.json', () => {
    const root = makeTmpDir();
    writeFileSync(join(root, 'package.json'), '{}');
    const sub = join(root, 'src');
    mkdirSync(sub, { recursive: true });
    assert.equal(findProjectRoot(sub), root);
  });

  it('returns startDir if no markers found', () => {
    const dir = makeTmpDir();
    const sub = join(dir, 'no', 'markers');
    mkdirSync(sub, { recursive: true });
    assert.equal(findProjectRoot(sub), sub);
  });

  it('finds nearest marker walking up', () => {
    const root = makeTmpDir();
    mkdirSync(join(root, '.git'));
    const nested = join(root, 'packages', 'app');
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(root, 'packages', 'package.json'), '{}');
    // From nested, should find packages/ first (has package.json)
    assert.equal(findProjectRoot(nested), join(root, 'packages'));
  });
});

describe('getMarkopoloDir', () => {
  it('returns path with .markopolo appended', () => {
    assert.equal(getMarkopoloDir('/foo/bar'), '/foo/bar/.markopolo');
  });

  it('works with trailing slash stripped by join', () => {
    const result = getMarkopoloDir('/project');
    assert.ok(result.endsWith('.markopolo'));
  });
});

describe('readConfig', () => {
  it('returns default config if no file exists', () => {
    const dir = makeTmpDir();
    const mpDir = join(dir, '.markopolo');
    const config = readConfig(mpDir);
    assert.equal(config.version, 1);
    assert.deepEqual(config.modules, {});
    assert.deepEqual(config.settings, {});
  });

  it('reads existing config.json', () => {
    const dir = makeTmpDir();
    const mpDir = join(dir, '.markopolo');
    mkdirSync(mpDir, { recursive: true });
    const data = { version: 1, modules: { src: { sourcePath: 'src' } }, settings: { theme: 'dark' } };
    writeFileSync(join(mpDir, 'config.json'), JSON.stringify(data));
    const config = readConfig(mpDir);
    assert.equal(config.version, 1);
    assert.equal(config.modules.src.sourcePath, 'src');
    assert.equal(config.settings.theme, 'dark');
  });

  it('returns default config if file is invalid JSON', () => {
    const dir = makeTmpDir();
    const mpDir = join(dir, '.markopolo');
    mkdirSync(mpDir, { recursive: true });
    writeFileSync(join(mpDir, 'config.json'), 'not json');
    const config = readConfig(mpDir);
    assert.equal(config.version, 1);
    assert.deepEqual(config.modules, {});
  });
});

describe('writeConfig', () => {
  it('creates directory and writes config.json', () => {
    const dir = makeTmpDir();
    const mpDir = join(dir, '.markopolo');
    const config = { version: 1, modules: { src: { sourcePath: 'src' } }, settings: {} };
    writeConfig(mpDir, config);
    const result = readConfig(mpDir);
    assert.equal(result.modules.src.sourcePath, 'src');
  });

  it('updates existing config', () => {
    const dir = makeTmpDir();
    const mpDir = join(dir, '.markopolo');
    writeConfig(mpDir, { version: 1, modules: {}, settings: {} });
    writeConfig(mpDir, { version: 1, modules: { lib: { sourcePath: 'lib' } }, settings: {} });
    const result = readConfig(mpDir);
    assert.equal(result.modules.lib.sourcePath, 'lib');
    assert.equal(Object.keys(result.modules).length, 1);
  });
});

describe('computeModuleHash', () => {
  it('produces consistent hash for same files', () => {
    const dir = makeTmpDir();
    const filePath = join(dir, 'a.js');
    writeFileSync(filePath, 'console.log("hello");');
    const files = [{ path: filePath, absolutePath: filePath }];
    const hash1 = computeModuleHash(files);
    const hash2 = computeModuleHash(files);
    assert.equal(hash1, hash2);
    assert.equal(hash1.length, 64); // sha256 hex
  });

  it('produces different hash when file content changes', () => {
    const dir = makeTmpDir();
    const filePath = join(dir, 'b.js');
    writeFileSync(filePath, 'v1');
    const files = [{ path: filePath, absolutePath: filePath }];
    const hash1 = computeModuleHash(files);
    // Change file content — mtime and size will differ
    // Need a small delay so mtime changes
    writeFileSync(filePath, 'version2-longer-content');
    const hash2 = computeModuleHash(files);
    assert.notEqual(hash1, hash2);
  });

  it('handles missing files gracefully', () => {
    const files = [{ path: '/nonexistent/file.js', absolutePath: '/nonexistent/file.js' }];
    const hash = computeModuleHash(files);
    assert.ok(typeof hash === 'string');
    assert.equal(hash.length, 64);
  });

  it('uses absolutePath when path is missing', () => {
    const dir = makeTmpDir();
    const filePath = join(dir, 'c.js');
    writeFileSync(filePath, 'test');
    const files = [{ absolutePath: filePath }];
    const hash = computeModuleHash(files);
    assert.ok(typeof hash === 'string');
    assert.equal(hash.length, 64);
  });
});

describe('findMatchingModules', () => {
  const config = {
    modules: {
      'src': { sourcePath: 'src' },
      'src/ui': { sourcePath: 'src/ui' },
      'src/api': { sourcePath: 'src/api' },
      'lib': { sourcePath: 'lib' },
    },
  };

  it('finds exact match', () => {
    const matches = findMatchingModules(config, 'src/ui');
    assert.ok(matches.includes('src/ui'));
  });

  it('finds parent match (path contains documented modules)', () => {
    // "src" contains "src/ui" and "src/api"
    const matches = findMatchingModules(config, 'src');
    assert.ok(matches.includes('src'));
    assert.ok(matches.includes('src/ui'));
    assert.ok(matches.includes('src/api'));
  });

  it('finds child match (path inside documented module)', () => {
    // "src/ui/components" is inside "src/ui"
    const matches = findMatchingModules(config, 'src/ui/components');
    assert.ok(matches.includes('src/ui'));
  });

  it('returns empty array for unrelated path', () => {
    const matches = findMatchingModules(config, 'test');
    assert.deepEqual(matches, []);
  });

  it('does not falsely match partial path segments', () => {
    // "test-markopolo" should NOT match a module called "test"
    const configWithTest = {
      modules: {
        'test': { sourcePath: 'test' },
      },
    };
    const matches = findMatchingModules(configWithTest, 'test-markopolo');
    assert.deepEqual(matches, []);
  });

  it('handles empty modules object', () => {
    const matches = findMatchingModules({ modules: {} }, 'src');
    assert.deepEqual(matches, []);
  });

  it('handles missing modules key', () => {
    const matches = findMatchingModules({}, 'src');
    assert.deepEqual(matches, []);
  });

  it('returns multiple matches when path overlaps several modules', () => {
    // "src/ui/dialogs" is a child of both "src" and "src/ui"
    const matches = findMatchingModules(config, 'src/ui/dialogs');
    assert.ok(matches.includes('src'));
    assert.ok(matches.includes('src/ui'));
    assert.ok(!matches.includes('lib'));
  });
});
