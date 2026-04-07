---
title: API Reference
description: REST API endpoints for markopolo server
tags: [api, reference]
---

# API Reference

Markopolo exposes a simple REST API for accessing your documentation.

## Endpoints

### GET /api/files

Returns a list of all discovered markdown files.

```bash
curl http://localhost:4242/api/files
```

Response:

```json
[
  {
    "id": "a1b2c3",
    "path": "getting-started.md",
    "title": "Getting Started",
    "words": 450,
    "sections": 6,
    "description": "A quick start guide",
    "mtime": "2024-03-15T10:30:00Z"
  }
]
```

### GET /api/file

Returns a single file with rendered HTML.

```bash
curl http://localhost:4242/api/file?path=getting-started.md
```

Response includes:

| Field | Type | Description |
|-------|------|-------------|
| `path` | string | Relative file path |
| `title` | string | Extracted title |
| `frontmatter` | object | Parsed YAML |
| `html` | string | Rendered HTML |
| `toc` | array | Table of contents |
| `raw` | string | Raw markdown |
| `words` | number | Word count |
| `sections` | number | Section count |

### GET /api/search

Full-text fuzzy search across all files.

```bash
curl http://localhost:4242/api/search?q=mermaid
```

### GET /api/stats

Returns aggregate statistics.

```bash
curl http://localhost:4242/api/stats
```

```json
{
  "files": 9,
  "words": 11118,
  "sections": 264,
  "watchedDir": "/path/to/docs"
}
```

## WebSocket

Connect to `ws://localhost:4242/ws` for live reload events.

```javascript
const ws = new WebSocket('ws://localhost:4242/ws');

ws.onmessage = (event) => {
  const data = JSON.parse(event.data);
  if (data.type === 'fileChange') {
    console.log(`File changed: ${data.path}`);
  }
};
```

## Error Handling

All error responses use this format:

```json
{
  "error": "description of what went wrong"
}
```

| Status | Meaning |
|--------|---------|
| 400 | Missing required parameter |
| 404 | File not found |
| 500 | Internal server error |

See also: [[Architecture Guide]] for how the server works internally.
