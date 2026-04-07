import { startServer } from '../src/server.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PORT = 14242;
const FIXTURES = join(__dirname, 'fixtures');

let server;
let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✓ ${message}`);
    passed++;
  } else {
    console.error(`  ✗ ${message}`);
    failed++;
  }
}

async function run() {
  console.log('\n  markopolo test suite\n');

  // Suppress open and console output during tests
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

  const base = `http://localhost:${PORT}`;

  // Test /api/files
  {
    const res = await fetch(`${base}/api/files`);
    const files = await res.json();
    assert(res.ok, '/api/files returns 200');
    assert(Array.isArray(files), '/api/files returns an array');
    assert(files.length >= 3, `/api/files found ${files.length} fixture files (expected >= 3)`);
    const paths = files.map((f) => f.path);
    assert(paths.some(p => p.includes('getting-started.md')), 'Found getting-started.md');
    assert(paths.some(p => p.includes('architecture.md')), 'Found architecture.md');
    assert(paths.some(p => p.includes('api-reference.md')), 'Found api-reference.md');
  }

  // Test /api/file
  {
    const filesRes = await fetch(`${base}/api/files`);
    const allFiles = await filesRes.json();
    const gsPaths = allFiles.map(f => f.path).find(p => p.includes('getting-started.md'));
    const res = await fetch(`${base}/api/file?path=${encodeURIComponent(gsPaths)}`);
    const data = await res.json();
    assert(res.ok, '/api/file returns 200');
    assert(data.title === 'Getting Started with Markopolo', `Title is correct: ${data.title}`);
    assert(data.html.includes('hljs'), 'HTML contains syntax highlighting');
    assert(data.toc.length > 0, `TOC has ${data.toc.length} entries`);
  }

  // Test /api/search
  {
    const res = await fetch(`${base}/api/search?q=mermaid`);
    const results = await res.json();
    assert(res.ok, '/api/search returns 200');
    assert(results.length >= 1, `Search for "mermaid" returned ${results.length} result(s)`);
  }

  // Test /api/stats
  {
    const res = await fetch(`${base}/api/stats`);
    const stats = await res.json();
    assert(res.ok, '/api/stats returns 200');
    assert(stats.files >= 3, `Stats show ${stats.files} files`);
    assert(stats.words > 0, `Stats show ${stats.words} words`);
  }

  // Test 404
  {
    const res = await fetch(`${base}/api/file?path=nonexistent.md`);
    assert(res.status === 404, '/api/file returns 404 for missing file');
  }

  // Summary
  console.log(`\n  ${passed} passed, ${failed} failed\n`);
  server.close();
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  if (server) server.close();
  process.exit(1);
});
