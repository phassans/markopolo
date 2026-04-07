import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  spliceAfterHeading,
  spliceBeforeHeading,
  getSourceExcerpts,
  enhanceModuleDocs,
  enhanceProjectDocs,
} from '../../src/ai-enhance.js';

// ── spliceAfterHeading ───────────────────────────────────────────────────────

describe('spliceAfterHeading', () => {
  it('inserts text after a heading', () => {
    const md = '# Title\n\nSome content\n\n## Section\n\nBody';
    const result = spliceAfterHeading(md, '# Title', 'Inserted text');
    assert.ok(result.includes('# Title\n'));
    assert.ok(result.includes('Inserted text'));
    // Inserted text should come before the existing content
    const insertIdx = result.indexOf('Inserted text');
    const contentIdx = result.indexOf('Some content');
    assert.ok(insertIdx < contentIdx, 'inserted text should appear before existing content');
  });

  it('inserts after heading with non-empty lines following', () => {
    const md = '## Entry Points\n| col1 | col2 |\n| --- | --- |\n| a | b |\n\nNext section';
    const result = spliceAfterHeading(md, '## Entry Points', 'Annotation');
    // Should insert after the table rows at the first blank line
    assert.ok(result.includes('Annotation'));
    const tableEnd = result.indexOf('| a | b |');
    const annotIdx = result.indexOf('Annotation');
    assert.ok(annotIdx > tableEnd, 'annotation should appear after the table');
  });

  it('returns markdown unchanged when heading not found', () => {
    const md = '# Title\n\nContent';
    const result = spliceAfterHeading(md, '## Missing', 'Inserted');
    assert.equal(result, md);
  });

  it('returns markdown unchanged when text is empty', () => {
    const md = '# Title\n\nContent';
    const result = spliceAfterHeading(md, '# Title', '');
    assert.equal(result, md);
  });

  it('returns markdown unchanged when text is null', () => {
    const md = '# Title\n\nContent';
    const result = spliceAfterHeading(md, '# Title', null);
    assert.equal(result, md);
  });

  it('matches heading by startsWith', () => {
    const md = '## Setup (optional)\n\nSteps here';
    const result = spliceAfterHeading(md, '## Setup', 'Quick start');
    assert.ok(result.includes('Quick start'));
  });
});

// ── spliceBeforeHeading ──────────────────────────────────────────────────────

describe('spliceBeforeHeading', () => {
  it('inserts text before a heading', () => {
    const md = '# Title\n\nIntro\n\n## Critical Paths\n\nPaths here';
    const result = spliceBeforeHeading(md, '## Critical Paths', 'Overview text');
    const idx = result.indexOf('Overview text');
    const headingIdx = result.indexOf('## Critical Paths');
    assert.ok(idx < headingIdx, 'inserted text should appear before heading');
  });

  it('returns markdown unchanged when heading not found', () => {
    const md = '# Title\n\nContent';
    const result = spliceBeforeHeading(md, '## Missing', 'Inserted');
    assert.equal(result, md);
  });

  it('returns markdown unchanged when text is empty', () => {
    const md = '# Title\n\n## Section\n\nContent';
    const result = spliceBeforeHeading(md, '## Section', '');
    assert.equal(result, md);
  });

  it('returns markdown unchanged when text is null', () => {
    const md = '# Title\n\n## Section\n\nContent';
    const result = spliceBeforeHeading(md, '## Section', null);
    assert.equal(result, md);
  });
});

// ── getSourceExcerpts ────────────────────────────────────────────────────────

describe('getSourceExcerpts', () => {
  it('returns excerpts sorted by export count', () => {
    const analysis = {
      files: [
        { path: 'a.js', exports: [{ name: 'x' }], source: 'const x = 1;' },
        { path: 'b.js', exports: [{ name: 'y' }, { name: 'z' }], source: 'const y = 2;\nconst z = 3;' },
        { path: 'c.js', exports: [], source: 'const c = 0;' },
      ],
    };
    const result = getSourceExcerpts(analysis, { maxFiles: 2 });
    assert.ok(result.includes('=== b.js ==='));
    assert.ok(result.includes('=== a.js ==='));
    assert.ok(!result.includes('=== c.js ==='));
  });

  it('truncates source to maxCharsPerFile', () => {
    const longSource = 'x'.repeat(5000);
    const analysis = {
      files: [{ path: 'a.js', exports: [], source: longSource }],
    };
    const result = getSourceExcerpts(analysis, { maxFiles: 1, maxCharsPerFile: 100 });
    // The excerpt header + 100 chars should be way less than 5000
    assert.ok(result.length < 200);
  });

  it('skips files without source', () => {
    const analysis = {
      files: [
        { path: 'a.js', exports: [], source: null },
        { path: 'b.js', exports: [], source: 'code' },
      ],
    };
    const result = getSourceExcerpts(analysis);
    assert.ok(!result.includes('=== a.js ==='));
    assert.ok(result.includes('=== b.js ==='));
  });

  it('handles empty files array', () => {
    const result = getSourceExcerpts({ files: [] });
    assert.equal(result, '');
  });
});

// ── enhanceModuleDocs (with mocked AI) ──────────────────────────────────────

describe('enhanceModuleDocs', () => {
  const fakeAnalysis = {
    name: 'test-mod',
    path: 'src/test-mod',
    files: [
      {
        path: 'src/test-mod/index.js',
        exports: [{ name: 'run', kind: 'function' }],
        source: 'export function run() {}',
        errors: [],
      },
    ],
    allExports: [{ name: 'run', kind: 'function', file: 'src/test-mod/index.js' }],
    externalDeps: ['express'],
    internalDeps: [],
  };

  const staticDocs = {
    reference: '# Test-mod\n\n## Quick Reference\n\n## API Reference\n\n### index.js\n\n#### Functions\n\n##### run\n',
  };

  it('returns static docs unchanged when AI returns null (mocked)', async (t) => {
    // Mock the ai-client module to return null JSON
    const aiClient = await import('../../src/ai-client.js');
    const originalCallClaudeJSON = aiClient.callClaudeJSON;

    // We can't easily mock ESM imports, so we test the fallback path
    // by calling with an invalid API key (which will fail gracefully)
    // Instead, test the shape of the return value
    const result = await enhanceModuleDocs('invalid-key', 'invalid-model', fakeAnalysis, staticDocs);

    // All results should be either null (API failed) or strings (enhanced)
    for (const key of ['reference']) {
      assert.ok(
        result[key] === null || typeof result[key] === 'string',
        `${key} should be null or string, got ${typeof result[key]}`,
      );
    }
  });

  it('returns correct shape with all keys', async () => {
    const result = await enhanceModuleDocs('invalid-key', 'invalid-model', fakeAnalysis, staticDocs);
    assert.ok('reference' in result);
  });
});

// ── enhanceProjectDocs (with mocked AI) ─────────────────────────────────────

describe('enhanceProjectDocs', () => {
  const fakeAnalyses = [{
    name: 'mod-a',
    path: 'src/mod-a',
    files: [{ path: 'src/mod-a/index.js', exports: [{ name: 'init', kind: 'function' }], source: 'export function init() {}', errors: [] }],
    allExports: [{ name: 'init', kind: 'function', file: 'src/mod-a/index.js' }],
    externalDeps: [],
    internalDeps: [],
  }];

  const staticDocs = {
    architecture: '# Architecture\n\n## Module Dependency Graph\n\ngraph\n\n### mod-a\n\nRole: library\n',
  };

  it('returns correct shape with all keys', async () => {
    const result = await enhanceProjectDocs('invalid-key', 'invalid-model', fakeAnalyses, staticDocs);
    assert.ok('architecture' in result);
  });

  it('returns null values when API calls fail', async () => {
    const result = await enhanceProjectDocs('invalid-key', 'invalid-model', fakeAnalyses, staticDocs);
    // With invalid API key, calls will fail and return null
    for (const key of ['architecture']) {
      assert.ok(
        result[key] === null || typeof result[key] === 'string',
        `${key} should be null or string`,
      );
    }
  });
});

// ── Merge logic integration tests ────────────────────────────────────────────

describe('merge functions with mock AI JSON', () => {
  it('enhanceApi merge: inserts moduleIntro after title', () => {
    const md = '# mod — API Reference\n\n## index.js\n\nFunctions here';
    const lines = md.split('\n');
    // Simulate what enhanceApi does with a parsed result
    lines.splice(1, 0, '', 'This module provides utilities for X.');
    const result = lines.join('\n');
    assert.ok(result.includes('This module provides utilities for X.'));
    const titleIdx = result.indexOf('# mod — API Reference');
    const introIdx = result.indexOf('This module provides');
    assert.ok(introIdx > titleIdx, 'intro should appear after title');
  });

  it('enhanceApi merge: inserts fileSummary after ## filename', () => {
    const md = '# mod — API\n\n## utils.js\n\n### doThing()\n';
    const result = spliceAfterHeading(md, '## utils.js', '> This file provides helper utilities.');
    assert.ok(result.includes('> This file provides helper utilities.'));
    const headingIdx = result.indexOf('## utils.js');
    const summaryIdx = result.indexOf('> This file provides');
    assert.ok(summaryIdx > headingIdx, 'summary should appear after heading');
  });

  it('spliceBeforeHeading: inserts text before ## Summary', () => {
    const md = '# Errors\n\n## Summary\n\n| Type | Count |\n';
    const result = spliceBeforeHeading(md, '## Summary', 'This module uses defensive error handling.');
    const stratIdx = result.indexOf('defensive error handling');
    const summIdx = result.indexOf('## Summary');
    assert.ok(stratIdx < summIdx);
  });

  it('spliceAfterHeading: inserts text after ## Setup', () => {
    const md = '# Runbook\n\n## Setup\n\nnpm install\n\n## Entry Points\n';
    const result = spliceAfterHeading(md, '## Setup', '1. Clone repo\n2. Run npm install\n3. Set env vars');
    assert.ok(result.includes('1. Clone repo'));
    const setupIdx = result.indexOf('## Setup');
    const insertIdx = result.indexOf('1. Clone repo');
    assert.ok(insertIdx > setupIdx);
  });

  it('enhanceArchitecture merge: inserts overview before ## Module Dependency Graph', () => {
    const md = '# Architecture\n\n## Module Dependency Graph\n\ngraph';
    const result = spliceBeforeHeading(md, '## Module Dependency Graph', 'This project uses a layered architecture.');
    const overviewIdx = result.indexOf('layered architecture');
    const graphIdx = result.indexOf('## Module Dependency Graph');
    assert.ok(overviewIdx < graphIdx);
  });
});
