import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { walkSourceFiles, groupByModule } from '../../src/walk.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SCAN_FIXTURES = join(__dirname, '..', 'fixtures', 'scan-fixtures');

describe('walkSourceFiles', () => {
  it('finds source files in a directory', async () => {
    const files = await walkSourceFiles(SCAN_FIXTURES);
    assert.ok(files.length >= 3);
    const extensions = files.map((f) => f.extension);
    assert.ok(extensions.includes('.js'));
    assert.ok(extensions.includes('.py'));
    assert.ok(extensions.includes('.go'));
  });

  it('returns files with required fields', async () => {
    const files = await walkSourceFiles(SCAN_FIXTURES);
    for (const f of files) {
      assert.ok(f.absolutePath);
      assert.ok(f.relativePath);
      assert.ok(f.extension);
      assert.ok(f.fileName);
      assert.ok(typeof f.size === 'number');
      assert.ok(f.mtime instanceof Date);
    }
  });

  it('respects extra ignore patterns', async () => {
    const files = await walkSourceFiles(SCAN_FIXTURES, { extraIgnore: ['*.py'] });
    assert.ok(!files.some((f) => f.extension === '.py'));
  });

  it('includes test files when includeTests is true', async () => {
    const files = await walkSourceFiles(SCAN_FIXTURES, { includeTests: true });
    assert.ok(files.length >= 3);
  });
});

describe('groupByModule', () => {
  it('groups files by directory', () => {
    const files = [
      { directory: 'src/utils', fileName: 'a.js' },
      { directory: 'src/utils', fileName: 'b.js' },
      { directory: 'src/core', fileName: 'c.js' },
    ];
    const modules = groupByModule(files);
    assert.equal(modules.length, 2);
    const names = modules.map((m) => m.name);
    assert.ok(names.includes('src/utils'));
    assert.ok(names.includes('src/core'));
  });

  it('puts root files in _root module', () => {
    const files = [
      { directory: '.', fileName: 'index.js' },
      { directory: '.', fileName: 'config.js' },
    ];
    const modules = groupByModule(files);
    assert.equal(modules.length, 1);
    assert.equal(modules[0].name, '_root');
    assert.equal(modules[0].files.length, 2);
  });

  it('returns empty array for no files', () => {
    const modules = groupByModule([]);
    assert.equal(modules.length, 0);
  });
});
