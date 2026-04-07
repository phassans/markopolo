import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../../src/renderer.js';

describe('renderMarkdown', () => {
  it('renders basic markdown to HTML', () => {
    const html = renderMarkdown('# Hello\n\nWorld');
    assert.ok(html.includes('<h1'));
    assert.ok(html.includes('Hello'));
    assert.ok(html.includes('World'));
  });

  it('adds id attributes to headings', () => {
    const html = renderMarkdown('## My Section');
    assert.ok(html.includes('id="my-section"'));
  });

  it('highlights code blocks with hljs classes', () => {
    const html = renderMarkdown('```javascript\nconst x = 1;\n```');
    assert.ok(html.includes('hljs'));
    assert.ok(html.includes('code-block-wrap'));
  });

  it('adds copy button to code blocks', () => {
    const html = renderMarkdown('```\nsome code\n```');
    assert.ok(html.includes('copy-btn'));
  });

  it('adds language badge to code blocks', () => {
    const html = renderMarkdown('```python\nprint("hi")\n```');
    assert.ok(html.includes('code-lang'));
    assert.ok(html.includes('python'));
  });

  it('renders mermaid blocks with data-graph attribute', () => {
    const html = renderMarkdown('```mermaid\ngraph TD\n  A-->B\n```');
    assert.ok(html.includes('mermaid-block'));
    assert.ok(html.includes('data-graph'));
  });

  it('wraps tables in table-wrap div', () => {
    const html = renderMarkdown('| A | B |\n|---|---|\n| 1 | 2 |');
    assert.ok(html.includes('table-wrap'));
    assert.ok(html.includes('md-table'));
  });

  it('renders task list items with checkboxes', () => {
    const html = renderMarkdown('- [x] Done\n- [ ] Todo');
    assert.ok(html.includes('task-checkbox'));
    assert.ok(html.includes('checked'));
    assert.ok(html.includes('task-list-item'));
  });

  it('converts wikilinks to clickable elements', () => {
    const html = renderMarkdown('See [[My Page]] for details');
    assert.ok(html.includes('class="wikilink"'));
    assert.ok(html.includes('data-target="My Page"'));
    assert.ok(html.includes('>My Page</a>'));
  });

  it('handles multiple wikilinks', () => {
    const html = renderMarkdown('See [[Page A]] and [[Page B]]');
    assert.ok(html.includes('data-target="Page A"'));
    assert.ok(html.includes('data-target="Page B"'));
  });

  it('renders inline code', () => {
    const html = renderMarkdown('Use `npm start` to run');
    assert.ok(html.includes('<code>'));
    assert.ok(html.includes('npm start'));
  });

  it('renders bold and italic', () => {
    const html = renderMarkdown('**bold** and *italic*');
    assert.ok(html.includes('<strong>'));
    assert.ok(html.includes('<em>'));
  });

  it('renders blockquotes', () => {
    const html = renderMarkdown('> This is a quote');
    assert.ok(html.includes('<blockquote>'));
  });
});
