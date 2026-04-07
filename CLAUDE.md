# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What is markopolo

A CLI tool that serves markdown folders as a searchable knowledge base in the browser, and can generate documentation from source code using Claude AI. Single Node.js process, no build step. ESM-only (`"type": "module"`).

## Commands

```bash
# Run the server (serves current directory on port 4242)
node bin/markopolo.js .

# Run all tests (uses Node.js built-in test runner, no test framework)
npm test

# Run only unit tests
npm run test:unit

# Run only integration tests
npm run test:integration

# Run a single test file
node --test test/unit/scanner.test.js

# Generate docs from source code
node bin/markopolo.js init ./src --out .docs
```

## Architecture

Two main modes driven from `bin/markopolo.js` (CLI via commander):

**Browse mode** (`startServer` in `src/server.js`):
- Express app with inlined SPA (`src/ui/app.html`, `app.css`, `app.js` — CSS/JS are string-replaced into the HTML template, no bundler)
- `src/scanner.js` — scans directory for `.md`/`.markdown` files, parses frontmatter (gray-matter), extracts TOC/title/description
- `src/search.js` — Fuse.js-based fuzzy search index, rebuilt on file changes
- `src/embeddings.js` — local semantic search using `@huggingface/transformers` (Xenova/all-MiniLM-L6-v2), built async after server start
- `src/vectorstore.js` — in-memory vector store with cosine similarity, persists to `.markopolo-embeddings.json`
- `src/renderer.js` — Marked-based markdown→HTML with highlight.js, mermaid blocks, wikilinks
- WebSocket (ws) for live reload; chokidar watches for file changes
- AI chat endpoint (`POST /api/chat`) streams via SSE, uses hybrid semantic+keyword search for context

**Init mode** (`runInit` in `src/init.js`):
- `src/walk.js` — walks source files, groups by directory into "modules"
- `src/analyze.js` — regex-based static analysis per file, delegates to language-specific analyzers in `src/languages/` (javascript.js, python.js, go.js)
- Generates one markdown overview per module; optionally calls Claude API for AI-enhanced summaries

## Key patterns

- All API routes are in `src/server.js` under `/api/*` (files, file, search, tags, stats, chat)
- The `parseFile` function in `src/scanner.js` is the canonical file parser — used both on initial scan and on file change/save
- File save endpoint (`POST /api/file`) immediately re-parses and rebuilds the search index, doesn't wait for chokidar
- Embeddings are optional — if model fails to load, keyword search is the fallback
- The `slugify` function exists in both `scanner.js` and `search.js` (duplicated)
- Language analyzers in `src/languages/` export `extensions` array and `analyze(source, filePath)` function
- Tests use Node.js built-in `node:test` and `node:assert` — no external test framework
