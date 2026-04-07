---
title: Getting Started with Markopolo
pin: true
description: A quick start guide to using markopolo for your documentation
tags: [guide, setup, getting-started]
---

# Getting Started with Markopolo

Welcome to **markopolo** — the zero-config markdown knowledge base.

## Installation

No installation needed! Just use npx:

```bash
npx markopolo .
npx markopolo ./docs -p 8080
```

## Features Overview

Markopolo supports a rich set of features out of the box:

- Full-text fuzzy search
- Mermaid diagram rendering
- Syntax-highlighted code blocks
- Wikilinks like [[Architecture Guide]] and [[API Reference]]
- YAML frontmatter
- Live hot reload

## Task List

Here's what we've shipped so far:

- [x] Zero-config startup
- [x] File browser sidebar
- [x] Rendered markdown with GFM
- [x] Syntax highlighting
- [x] Full-text fuzzy search
- [ ] Inline editor (v2)
- [ ] Graph view (v2)

## Code Example

Here's a simple JavaScript function:

```javascript
function greet(name) {
  return `Hello, ${name}! Welcome to markopolo.`;
}

console.log(greet('developer'));
```

And some Python:

```python
def fibonacci(n):
    """Generate fibonacci sequence up to n."""
    a, b = 0, 1
    while a < n:
        yield a
        a, b = b, a + b

print(list(fibonacci(100)))
```

## Configuration Table

| Option | Default | Description |
|--------|---------|-------------|
| `[dir]` | `.` | Directory to serve |
| `-p, --port` | `4242` | Port number |
| `--no-open` | — | Don't auto-open browser |
| `--no-watch` | — | Disable file watching |
| `--ignore <glob>` | — | Extra ignore patterns |

> **Tip:** You can combine multiple options: `npx markopolo ./docs -p 3000 --no-open`
