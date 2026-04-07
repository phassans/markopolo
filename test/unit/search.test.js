import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { buildIndex, search } from '../../src/search.js';
import { scanDirectory } from '../../src/scanner.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const FIXTURES = join(__dirname, '..', 'fixtures');

describe('search', () => {
  let files;

  before(async () => {
    files = await scanDirectory(FIXTURES);
    buildIndex(files);
  });

  it('returns empty array for empty query', () => {
    assert.deepEqual(search(''), []);
    assert.deepEqual(search(null), []);
    assert.deepEqual(search(undefined), []);
  });

  it('finds results for a known term', () => {
    const results = search('mermaid');
    assert.ok(results.length >= 1);
  });

  it('finds getting-started for "installation"', () => {
    const results = search('installation');
    assert.ok(results.length >= 1);
    assert.ok(results.some((r) => r.path.includes('getting-started')));
  });

  it('returns results with required fields', () => {
    const results = search('markopolo');
    assert.ok(results.length >= 1);
    for (const r of results) {
      assert.ok(typeof r.path === 'string');
      assert.ok(typeof r.title === 'string');
      assert.ok(typeof r.score === 'number');
      assert.ok(Array.isArray(r.matches));
    }
  });

  it('includes match snippets', () => {
    const results = search('installation');
    assert.ok(results.length >= 1);
    const hasSnippet = results.some((r) => r.matches.some((m) => m.text.length > 0));
    assert.ok(hasSnippet);
  });

  it('includes headingId for section matches', () => {
    const results = search('installation');
    const hasHeading = results.some((r) => r.matches.some((m) => m.headingId));
    assert.ok(hasHeading);
  });

  it('scores are between 0 and 1', () => {
    const results = search('configuration');
    for (const r of results) {
      assert.ok(r.score >= 0 && r.score <= 1);
    }
  });

  it('limits results to 20', () => {
    const results = search('the');
    assert.ok(results.length <= 20);
  });
});
