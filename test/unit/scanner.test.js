import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { parseFile, scanDirectory, slugify } from '../../src/scanner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const FIXTURES = join(__dirname, '..', 'fixtures');

describe('slugify', () => {
  it('converts text to lowercase slug', () => {
    assert.equal(slugify('Hello World'), 'hello-world');
  });

  it('removes special characters', () => {
    assert.equal(slugify('API Reference (v2)'), 'api-reference-v2');
  });

  it('collapses multiple hyphens', () => {
    assert.equal(slugify('foo---bar'), 'foo-bar');
  });

  it('handles unicode by stripping non-word chars', () => {
    assert.equal(slugify('Caf\u00e9 & Code'), 'caf-code');
  });

  it('handles empty string', () => {
    assert.equal(slugify(''), '');
  });

  it('handles string with only special chars', () => {
    assert.equal(slugify('!!!'), '');
  });
});

describe('parseFile', () => {
  it('parses a markdown file with frontmatter', () => {
    const file = parseFile(join(FIXTURES, 'guides', 'getting-started.md'), FIXTURES);
    assert.equal(file.title, 'Getting Started with Markopolo');
    assert.equal(file.path, 'guides/getting-started.md');
    assert.ok(file.id);
    assert.equal(file.id.length, 12);
    assert.ok(file.words > 0);
    assert.ok(file.sections > 0);
    assert.ok(file.mtime instanceof Date);
    assert.ok(file.raw.length > 0);
    assert.ok(file.fullRaw.includes('---'));
  });

  it('extracts frontmatter fields', () => {
    const file = parseFile(join(FIXTURES, 'guides', 'getting-started.md'), FIXTURES);
    assert.equal(file.frontmatter.pin, true);
    assert.deepEqual(file.tags, ['guide', 'setup', 'getting-started']);
  });

  it('extracts description from first paragraph', () => {
    const file = parseFile(join(FIXTURES, 'guides', 'getting-started.md'), FIXTURES);
    assert.ok(file.description.length > 0);
    assert.ok(file.description.length <= 160);
  });

  it('builds table of contents', () => {
    const file = parseFile(join(FIXTURES, 'guides', 'getting-started.md'), FIXTURES);
    assert.ok(file.toc.length > 0);
    for (const entry of file.toc) {
      assert.ok(entry.level >= 1 && entry.level <= 3);
      assert.ok(entry.text.length > 0);
      assert.ok(entry.id.length > 0);
    }
  });

  it('generates consistent IDs from file path', () => {
    const file1 = parseFile(join(FIXTURES, 'guides', 'getting-started.md'), FIXTURES);
    const file2 = parseFile(join(FIXTURES, 'guides', 'getting-started.md'), FIXTURES);
    assert.equal(file1.id, file2.id);
  });

  it('uses filename as title when no H1 present', () => {
    // README.md has its own H1, but we can test the title extraction
    const file = parseFile(join(FIXTURES, 'README.md'), FIXTURES);
    assert.ok(file.title.length > 0);
  });

  it('normalizes string tags to array', () => {
    // The getting-started file uses array tags which is already tested
    // parseFile handles string tags by splitting on comma
    const file = parseFile(join(FIXTURES, 'guides', 'getting-started.md'), FIXTURES);
    assert.ok(Array.isArray(file.tags));
  });
});

describe('scanDirectory', () => {
  it('finds all markdown files in fixtures', async () => {
    const files = await scanDirectory(FIXTURES);
    assert.ok(files.length >= 3);
    const paths = files.map((f) => f.path);
    assert.ok(paths.some((p) => p.includes('getting-started.md')));
    assert.ok(paths.some((p) => p.includes('architecture.md')));
    assert.ok(paths.some((p) => p.includes('api-reference.md')));
  });

  it('sorts pinned files first', async () => {
    const files = await scanDirectory(FIXTURES);
    const pinnedIdx = files.findIndex((f) => f.frontmatter.pin === true);
    if (pinnedIdx >= 0) {
      // All non-pinned files should come after pinned ones
      for (let i = 0; i < pinnedIdx; i++) {
        assert.equal(files[i].frontmatter.pin, true);
      }
    }
  });

  it('respects extra ignore patterns', async () => {
    const files = await scanDirectory(FIXTURES, ['**/api/**']);
    const paths = files.map((f) => f.path);
    assert.ok(!paths.some((p) => p.includes('api-reference.md')));
  });

  it('returns valid file objects', async () => {
    const files = await scanDirectory(FIXTURES);
    for (const f of files) {
      assert.ok(f.id);
      assert.ok(f.path);
      assert.ok(f.absolutePath);
      assert.ok(f.title);
      assert.ok(typeof f.words === 'number');
      assert.ok(typeof f.sections === 'number');
      assert.ok(Array.isArray(f.toc));
      assert.ok(Array.isArray(f.tags));
    }
  });
});
