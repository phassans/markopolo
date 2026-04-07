import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chunkDocument, splitWithOverlap } from '../../src/chunker.js';

describe('splitWithOverlap', () => {
  it('returns single chunk for short text', () => {
    const result = splitWithOverlap('Hello world', 1000, 200);
    assert.equal(result.length, 1);
    assert.equal(result[0], 'Hello world');
  });

  it('splits long text at paragraph boundaries', () => {
    const para1 = 'A'.repeat(400);
    const para2 = 'B'.repeat(400);
    const para3 = 'C'.repeat(400);
    const text = `${para1}\n\n${para2}\n\n${para3}`;
    const result = splitWithOverlap(text, 900, 200);
    assert.ok(result.length >= 2, `Expected at least 2 chunks, got ${result.length}`);
  });

  it('has overlap between consecutive chunks', () => {
    const text = 'A'.repeat(500) + '\n\n' + 'B'.repeat(500) + '\n\n' + 'C'.repeat(500);
    const result = splitWithOverlap(text, 600, 200);
    assert.ok(result.length >= 2);
    // The end of chunk 0 should overlap with the start of chunk 1
    const tail0 = result[0].slice(-100);
    assert.ok(result[1].includes(tail0), 'Expected overlap between chunks');
  });

  it('falls back to sentence boundary when no paragraph break', () => {
    const sentences = [];
    for (let i = 0; i < 20; i++) {
      sentences.push('This is sentence number ' + i + '.');
    }
    const text = sentences.join(' ');
    const result = splitWithOverlap(text, 200, 50);
    assert.ok(result.length >= 2);
    // Should split at '. ' not mid-word
    assert.ok(result[0].endsWith('.'), 'Expected chunk to end at sentence boundary');
  });
});

describe('chunkDocument', () => {
  it('chunks a markdown file by headings', () => {
    const file = {
      path: 'test.md',
      title: 'Test Doc',
      raw: '# Title\n\nIntro text\n\n## Section One\n\nContent here\n\n## Section Two\n\nMore content',
    };
    const chunks = chunkDocument(file);
    assert.ok(chunks.length >= 2);
    assert.ok(chunks.every((c) => c.filePath === 'test.md'));
    assert.ok(chunks.every((c) => c.id.startsWith('test.md#')));
    assert.ok(chunks.every((c) => c.text.length > 0));
    assert.ok(chunks.every((c) => c.headingId.length > 0));
  });

  it('handles file with no headings', () => {
    const file = {
      path: 'plain.md',
      title: 'Plain',
      raw: 'Just some plain text without any headings.',
    };
    const chunks = chunkDocument(file);
    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].headingId, 'introduction');
  });

  it('produces chunks with displayText field', () => {
    const file = {
      path: 'test.md',
      title: 'Test Doc',
      raw: '# Title\n\nIntro text\n\n## Section One\n\nContent here',
    };
    const chunks = chunkDocument(file);
    assert.ok(chunks.every((c) => typeof c.displayText === 'string'));
    assert.ok(chunks.every((c) => c.displayText.length > 0));
  });

  it('has metadata prefix in text but not in displayText', () => {
    const file = {
      path: 'guides/setup.md',
      title: 'Setup Guide',
      raw: '## Installation\n\nRun npm install to get started.',
    };
    const chunks = chunkDocument(file);
    assert.ok(chunks[0].text.startsWith('Document: Setup Guide | Module: guides | Section: Installation'));
    assert.ok(!chunks[0].displayText.startsWith('Document:'));
  });

  it('splits long sections into multiple sub-chunks with overlap', () => {
    const longContent = 'A'.repeat(2500);
    const file = {
      path: 'long.md',
      title: 'Long Doc',
      raw: `# Long Section\n\n${longContent}`,
    };
    const chunks = chunkDocument(file);
    assert.ok(chunks.length >= 2, `Expected multiple sub-chunks, got ${chunks.length}`);
  });

  it('gives sub-chunks -0, -1 suffixes', () => {
    const longContent = 'A'.repeat(2500);
    const file = {
      path: 'long.md',
      title: 'Long Doc',
      raw: `# Long Section\n\n${longContent}`,
    };
    const chunks = chunkDocument(file);
    assert.ok(chunks.length >= 2);
    assert.ok(chunks[0].id.endsWith('-0'));
    assert.ok(chunks[1].id.endsWith('-1'));
  });

  it('filters out empty sections', () => {
    const file = {
      path: 'test.md',
      title: 'Test',
      raw: '## Section One\n\nContent\n\n\n\n## Section Two\n\nMore content',
    };
    const chunks = chunkDocument(file);
    assert.ok(chunks.every((c) => c.text.length > 0));
  });

  it('uses heading text as headingId slug', () => {
    const file = {
      path: 'test.md',
      title: 'Test',
      raw: '## My Cool Section\n\nContent here',
    };
    const chunks = chunkDocument(file);
    assert.equal(chunks[0].headingId, 'my-cool-section');
  });

  it('generates unique chunk IDs', () => {
    const file = {
      path: 'doc.md',
      title: 'Doc',
      raw: '# Overview\n\nText\n\n## Details\n\nMore\n\n## Usage\n\nExamples',
    };
    const chunks = chunkDocument(file);
    const ids = chunks.map((c) => c.id);
    assert.equal(ids.length, new Set(ids).size);
  });
});
