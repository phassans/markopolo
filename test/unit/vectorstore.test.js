import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { VectorStore } from '../../src/vectorstore.js';

describe('VectorStore', () => {
  it('starts empty and not ready', () => {
    const store = new VectorStore();
    assert.equal(store.isReady(), false);
    assert.equal(store.chunks.length, 0);
  });

  it('adds chunks and becomes ready', () => {
    const store = new VectorStore();
    store.add({
      id: 'test#intro',
      text: 'Hello world',
      filePath: 'test.md',
      headingId: 'intro',
      embedding: [1, 0, 0],
    });
    assert.equal(store.isReady(), true);
    assert.equal(store.chunks.length, 1);
  });

  it('normalizes embeddings on add', () => {
    const store = new VectorStore();
    store.add({
      id: 'test#intro',
      text: 'Hello',
      filePath: 'test.md',
      headingId: 'intro',
      embedding: [3, 4, 0],
    });
    const emb = store.chunks[0].embedding;
    // Should be normalized: [3/5, 4/5, 0]
    assert.ok(Math.abs(emb[0] - 0.6) < 0.01);
    assert.ok(Math.abs(emb[1] - 0.8) < 0.01);
  });

  it('removes chunks by filePath', () => {
    const store = new VectorStore();
    store.add({ id: 'a#1', text: 'A', filePath: 'a.md', headingId: '1', embedding: [1, 0] });
    store.add({ id: 'b#1', text: 'B', filePath: 'b.md', headingId: '1', embedding: [0, 1] });
    store.remove('a.md');
    assert.equal(store.chunks.length, 1);
    assert.equal(store.chunks[0].filePath, 'b.md');
  });

  it('searches by cosine similarity', () => {
    const store = new VectorStore();
    store.add({ id: 'a#1', text: 'Apples', filePath: 'a.md', headingId: '1', embedding: [1, 0, 0] });
    store.add({ id: 'b#1', text: 'Oranges', filePath: 'b.md', headingId: '1', embedding: [0, 1, 0] });
    store.add({ id: 'c#1', text: 'Bananas', filePath: 'c.md', headingId: '1', embedding: [0.9, 0.1, 0] });

    const results = store.search([1, 0, 0], 2);
    assert.equal(results.length, 2);
    // 'a' should be most similar (exact match), 'c' second
    assert.equal(results[0].chunk.id, 'a#1');
    assert.equal(results[1].chunk.id, 'c#1');
    assert.ok(results[0].score > results[1].score);
  });

  it('returns empty array when searching empty store', () => {
    const store = new VectorStore();
    const results = store.search([1, 0, 0], 5);
    assert.deepEqual(results, []);
  });

  it('respects topK limit', () => {
    const store = new VectorStore();
    for (let i = 0; i < 10; i++) {
      const emb = new Array(3).fill(0);
      emb[i % 3] = 1;
      store.add({ id: `f${i}#1`, text: `File ${i}`, filePath: `f${i}.md`, headingId: '1', embedding: emb });
    }
    const results = store.search([1, 0, 0], 3);
    assert.equal(results.length, 3);
  });

  it('saves and loads from disk', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'mp-vs-'));
    const storePath = join(tmpDir, '.markopolo-embeddings.json');

    const store1 = new VectorStore();
    store1.add({ id: 'a#1', text: 'Test', filePath: 'a.md', headingId: '1', embedding: [1, 0, 0] });
    store1.save(storePath);

    const store2 = new VectorStore();
    assert.equal(store2.load(storePath), true);
    assert.equal(store2.chunks.length, 1);
    assert.equal(store2.isReady(), true);
    assert.equal(store2.chunks[0].id, 'a#1');

    rmSync(tmpDir, { recursive: true });
  });

  it('returns false when loading non-existent file', () => {
    const store = new VectorStore();
    assert.equal(store.load('/nonexistent/path.json'), false);
  });

  it('returns false when loading version 1 cache (version mismatch)', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'mp-vs-'));
    const storePath = join(tmpDir, '.markopolo-embeddings.json');

    // Write a version 1 cache file
    const v1Data = {
      version: 1,
      model: 'Xenova/all-MiniLM-L6-v2',
      chunks: [{ id: 'a#1', text: 'Test', filePath: 'a.md', headingId: '1', embedding: [1, 0, 0] }],
    };
    writeFileSync(storePath, JSON.stringify(v1Data), 'utf8');

    const store = new VectorStore();
    assert.equal(store.load(storePath), false);
    assert.equal(store.chunks.length, 0);

    rmSync(tmpDir, { recursive: true });
  });

  it('persists displayText field through save/load', () => {
    const tmpDir = mkdtempSync(join(tmpdir(), 'mp-vs-'));
    const storePath = join(tmpDir, '.markopolo-embeddings.json');

    const store1 = new VectorStore();
    store1.add({
      id: 'a#1',
      text: 'Document: Test | Module: docs | Section: Intro\nHello',
      displayText: 'Hello',
      filePath: 'a.md',
      headingId: '1',
      embedding: [1, 0, 0],
    });
    store1.save(storePath);

    const store2 = new VectorStore();
    assert.equal(store2.load(storePath), true);
    assert.equal(store2.chunks[0].displayText, 'Hello');

    rmSync(tmpDir, { recursive: true });
  });
});
