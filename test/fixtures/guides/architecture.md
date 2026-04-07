---
title: Architecture Guide
description: How markopolo works under the hood
---

# Architecture Guide

This document explains the internal architecture of markopolo.

## System Overview

```mermaid
graph TD
    A[CLI Entry] --> B[Scanner]
    B --> C[Search Index]
    B --> D[Express Server]
    D --> E[REST API]
    D --> F[WebSocket]
    F --> G[Browser Client]
    E --> G
    H[File Watcher] --> B
    H --> F
```

## Component Interaction

```mermaid
sequenceDiagram
    participant User
    participant CLI
    participant Server
    participant Browser

    User->>CLI: npx markopolo .
    CLI->>Server: Start with options
    Server->>Server: Scan .md files
    Server->>Server: Build search index
    Server->>Browser: Open http://localhost:4242
    Browser->>Server: GET /api/files
    Server-->>Browser: File list JSON
    Browser->>Server: GET /api/file?path=...
    Server-->>Browser: Rendered HTML
```

## File Processing Pipeline

Each markdown file goes through this pipeline:

1. **Discovery** — `glob` finds all `.md` and `.markdown` files
2. **Parsing** — `gray-matter` extracts YAML frontmatter
3. **Analysis** — Extract title, description, word count, TOC
4. **Indexing** — Add to Fuse.js search index
5. **Rendering** — `marked` converts to HTML on demand

See also: [[Getting Started with Markopolo]] for usage info and [[API Reference]] for endpoints.

## Tech Stack

```json
{
  "server": "express",
  "markdown": "marked + highlight.js",
  "search": "fuse.js",
  "watcher": "chokidar",
  "websocket": "ws",
  "diagrams": "mermaid.js"
}
```

### Why These Choices?

| Library | Reason |
|---------|--------|
| Express | Battle-tested, minimal overhead |
| Marked | Fast, extensible, GFM support |
| Fuse.js | Client-friendly fuzzy search, no server deps |
| Chokidar | Cross-platform file watching |
| highlight.js | Widest language support |
