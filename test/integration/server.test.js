import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { startServer } from '../../src/server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const FIXTURES = join(__dirname, '..', 'fixtures');
const PORT = 14242;

let server;

before(async () => {
  const originalLog = console.log;
  console.log = () => {};
  server = await startServer({
    dir: FIXTURES,
    port: PORT,
    open: false,
    watch: false,
    ignore: [],
  });
  console.log = originalLog;
});

after(() => {
  if (server) server.close();
});

const base = `http://localhost:${PORT}`;

describe('GET /api/files', () => {
  it('returns 200 with array of files', async () => {
    const res = await fetch(`${base}/api/files`);
    const files = await res.json();
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(files));
    assert.ok(files.length >= 3);
  });

  it('returns files with expected metadata fields', async () => {
    const res = await fetch(`${base}/api/files`);
    const files = await res.json();
    for (const f of files) {
      assert.ok(f.id);
      assert.ok(f.path);
      assert.ok(f.title);
      assert.ok(typeof f.words === 'number');
      assert.ok(typeof f.sections === 'number');
      assert.ok(Array.isArray(f.tags));
    }
  });

  it('includes expected fixture files', async () => {
    const res = await fetch(`${base}/api/files`);
    const files = await res.json();
    const paths = files.map((f) => f.path);
    assert.ok(paths.some((p) => p.includes('getting-started.md')));
    assert.ok(paths.some((p) => p.includes('architecture.md')));
    assert.ok(paths.some((p) => p.includes('api-reference.md')));
  });
});

describe('GET /api/file', () => {
  it('returns 200 with file data', async () => {
    const res = await fetch(`${base}/api/file?path=guides/getting-started.md`);
    const data = await res.json();
    assert.equal(res.status, 200);
    assert.equal(data.title, 'Getting Started with Markopolo');
    assert.ok(data.html);
    assert.ok(data.toc.length > 0);
    assert.ok(data.raw);
    assert.ok(data.fullRaw);
  });

  it('includes syntax highlighting', async () => {
    const res = await fetch(`${base}/api/file?path=guides/getting-started.md`);
    const data = await res.json();
    assert.ok(data.html.includes('hljs'));
  });

  it('returns 400 when path is missing', async () => {
    const res = await fetch(`${base}/api/file`);
    assert.equal(res.status, 400);
  });

  it('returns 404 for nonexistent file', async () => {
    const res = await fetch(`${base}/api/file?path=nonexistent.md`);
    assert.equal(res.status, 404);
  });

  it('computes backlinks', async () => {
    const res = await fetch(`${base}/api/file?path=guides/getting-started.md`);
    const data = await res.json();
    assert.ok(Array.isArray(data.backlinks));
  });
});

describe('POST /api/file', () => {
  it('returns 400 when path or content missing', async () => {
    const res = await fetch(`${base}/api/file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'test.md' }),
    });
    assert.equal(res.status, 400);
  });

  it('returns 404 for nonexistent file', async () => {
    const res = await fetch(`${base}/api/file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'nonexistent.md', content: 'test' }),
    });
    assert.equal(res.status, 404);
  });

  it('rejects path traversal attempts', async () => {
    const res = await fetch(`${base}/api/file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: '../../../etc/passwd', content: 'hack' }),
    });
    // Should be 403 or 404 (file not found since it's not in the index)
    assert.ok(res.status === 403 || res.status === 404);
  });
});

describe('GET /api/search', () => {
  it('returns results for a known term', async () => {
    const res = await fetch(`${base}/api/search?q=mermaid`);
    const results = await res.json();
    assert.equal(res.status, 200);
    assert.ok(results.length >= 1);
  });

  it('returns empty array for empty query', async () => {
    const res = await fetch(`${base}/api/search?q=`);
    const results = await res.json();
    assert.deepEqual(results, []);
  });

  it('returns empty array for no query param', async () => {
    const res = await fetch(`${base}/api/search`);
    const results = await res.json();
    assert.deepEqual(results, []);
  });
});

describe('GET /api/stats', () => {
  it('returns aggregate statistics', async () => {
    const res = await fetch(`${base}/api/stats`);
    const stats = await res.json();
    assert.equal(res.status, 200);
    assert.ok(stats.files >= 3);
    assert.ok(stats.words > 0);
    assert.ok(stats.sections > 0);
    assert.ok(stats.watchedDir);
    assert.equal(stats.aiEnabled, false);
  });
});

describe('GET /api/tags', () => {
  it('returns tag frequency list', async () => {
    const res = await fetch(`${base}/api/tags`);
    const tags = await res.json();
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(tags));
    if (tags.length > 0) {
      assert.ok(tags[0].tag);
      assert.ok(typeof tags[0].count === 'number');
    }
  });
});

describe('GET /api/dashboard', () => {
  it('returns 404 when no _index.json', async () => {
    const res = await fetch(`${base}/api/dashboard`);
    assert.equal(res.status, 404);
  });
});

describe('GET /', () => {
  it('returns HTML page', async () => {
    const res = await fetch(base);
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('content-type').includes('html'));
    const html = await res.text();
    assert.ok(html.includes('markopolo'));
  });
});

describe('POST /api/chat', () => {
  it('returns 400 when AI not configured', async () => {
    const res = await fetch(`${base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What is this?' }),
    });
    assert.equal(res.status, 400);
    const data = await res.json();
    assert.ok(data.error.includes('AI not configured'));
  });
});
