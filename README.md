# markopolo

> Your codebase already has the docs. You just can't find them.

markopolo reads your code and writes the documentation for you. Then it lets you search, browse, edit, and ask questions about it — all from your browser.

One command. No setup.

```bash
npx markopolo .
```

---

## What Does It Do?

markopolo works in two modes:

**Browse** — You already have markdown files. markopolo makes them useful.

**Scan** — You don't have docs. markopolo generates them from your source code using AI.

Both modes give you the same beautiful, fast web interface with search, navigation, editing, and AI chat built in.

---

## Browse Mode

Point markopolo at any folder with markdown files:

```bash
npx markopolo ./docs
npx markopolo .                    # current directory
npx markopolo ./docs -p 8080       # custom port
```

Your browser opens with a full-featured knowledge base:

**Search & Navigate**
- Full-text fuzzy search across every file (`Cmd+K`)
- Quick file switcher — jump to any doc instantly (`Cmd+P`)
- Folder tree sidebar with collapsible directories
- Filter files by typing in the sidebar
- Table of contents for each doc, highlights as you scroll
- Breadcrumb navigation — click any folder to go up

**Read & Discover**
- Beautiful markdown rendering with syntax highlighting
- Mermaid diagrams rendered inline
- Wikilinks — `[[link to other docs]]` creates clickable cross-references
- Backlinks — see which other docs reference the current one
- Tags from frontmatter — add `tags: [api, guide]` and filter by clicking

**Edit & Write**
- Click "Edit" to switch to a markdown editor in the browser
- Save with `Cmd+S` — writes directly back to disk
- Hot reload — edit in VS Code or any editor, browser updates live
- Print-friendly export for sharing with non-technical stakeholders

**Customize**
- Light and dark theme (press `T` to toggle)
- Frontmatter support for titles, descriptions, pinning, archiving, and tags
- Mobile responsive — works on phones and tablets
- No database, no accounts, no cloud — runs entirely on your machine

---

## Init Mode

Don't have documentation? markopolo reads your source code and writes it for you.

```bash
npx markopolo init ./src
```

It scans every file (JavaScript, TypeScript, Python, Go), analyzes the structure, and generates **7 documents for each module** in your project:

| Document | What you'll learn |
|----------|------------------|
| **Overview** | What this module does, where it fits, key design decisions |
| **API Reference** | Every function and class with signatures and descriptions |
| **Data Flow** | How data enters, moves through, and exits the module |
| **Dependencies** | External packages, internal modules, environment variables |
| **Files** | A map of every file with its purpose and line count |
| **Runbook** | How to set up, run, and debug this module locally |
| **Error Handling** | What can go wrong, how errors are caught and handled |

Plus 3 project-level docs: **Documentation Home**, **Architecture** (with Mermaid dependency graphs), and **How It Works** (critical paths with call chains).

With a Claude API key, each document is enriched with AI-written narratives, explanations, and troubleshooting guides. Without a key, you still get accurate docs from static analysis — for free.

```bash
# Generate docs
npx markopolo init ./src

# Generate to a custom output directory
npx markopolo init ./src --out ./documentation

# Serve the generated docs
npx markopolo .docs
```

When you serve a generated folder, the homepage shows a **dashboard** with all modules, file counts, and links to every doc type.

---

## Watch Mode

Keep your docs in sync with your code — automatically.

```bash
npx markopolo watch ./src
```

markopolo watches your source files and regenerates docs for any module that changes. Only the affected module is rebuilt, so it's fast.

```bash
# Watch with AI-enhanced summaries
npx markopolo watch ./src --api-key sk-ant-...

# Custom output directory
npx markopolo watch ./src --out ./documentation

# Include test files
npx markopolo watch --include-tests
```

Pair it with the server for a live workflow — edit code in your editor, docs update in your browser:

```bash
# Terminal 1: serve docs with live reload
npx markopolo .docs

# Terminal 2: regenerate docs on code change
npx markopolo watch ./src
```

---

## AI Chat

With an API key configured, a chat panel appears in the top bar. Click it and ask questions in plain English:

- *"How does authentication work?"*
- *"What environment variables does the API need?"*
- *"Explain the data flow in the payment module"*
- *"What would break if I changed the database schema?"*

markopolo searches your docs for relevant sections, sends them as context to Claude, and streams a grounded answer back — with references to specific files and sections. No hallucination.

Works in both browse mode and init mode. Whether you wrote the docs or AI generated them, you can chat with them.

---

## AI Setup

AI powers two features: **chat** (ask questions about your docs) and **init** (generate docs from code).

Create a `.env` file in your project:

```
CLAUDE_API_KEY=sk-ant-api03-...
```

Or pass it directly:

```bash
npx markopolo . --api-key sk-ant-...
npx markopolo init ./src --api-key sk-ant-...
```

**Without a key, everything else works.** Browsing, search, editing, live reload, all keyboard shortcuts — fully functional. AI features are additive, not required.

---

## All Options

```
markopolo [folder]                 Serve a folder as a knowledge base (default: .docs)

  -p, --port <number>              Port number (default: 4242)
  --model <model>                  Claude model for AI chat
  --no-open                        Don't open browser automatically
  --no-watch                       Don't watch for file changes
  --no-embeddings                  Disable semantic search embeddings
  --ignore <pattern...>            Glob patterns to ignore
  --api-key <key>                  API key for AI features

markopolo init [folder]            Generate docs from source code

  --out <folder>                   Output directory (default: .docs)
  --api-key <key>                  API key for AI-enhanced summaries
  --model <model>                  Claude model to use
  --only <paths...>                Only generate for specific modules
  --include-tests                  Include test directories
  --force                          Regenerate even if docs exist

markopolo watch [folder]           Watch source files, regenerate docs on change

  --out <folder>                   Output directory (default: .docs)
  --api-key <key>                  API key for AI-enhanced summaries
  --model <model>                  Claude model to use
  --include-tests                  Include test directories
```

## Keyboard Shortcuts

| Key | What it does |
|-----|-------------|
| `Cmd+K` | Search all docs |
| `Cmd+P` | Quick file switcher |
| `Cmd+S` | Save when editing |
| `Cmd+[` / `Cmd+]` | Previous / next file |
| `Escape` | Clear search, close panels |
| `T` | Toggle light / dark theme |
| `?` | Show all keyboard shortcuts |

## Frontmatter

Add YAML frontmatter to any markdown file for extra control:

```yaml
---
title: Custom Title          # overrides the filename
description: A short summary  # shown in file header
pin: true                     # pin to top of sidebar
archived: true                # push to bottom of sidebar
tags: [api, guide, setup]     # clickable tag filters
---
```

## How It Works

markopolo is a single Node.js process. No build step, no bundler, no framework, no external services required.

- **Browse mode** scans a folder for markdown files, builds a search index with Fuse.js, and serves a single-page web app with all CSS and JS inlined. File changes are detected by chokidar and pushed to the browser via WebSocket.

- **Scan mode** walks your source code, extracts imports, exports, and functions using regex-based analysis (no heavy AST parsers), then sends batched context to Claude to generate structured markdown documentation.

- **AI chat** uses the same search engine that powers `Cmd+K` to find relevant doc sections, sends them as context to Claude, and streams the response back via Server-Sent Events.

- **Everything runs locally.** Your code and docs never leave your machine except the relevant snippets sent to Claude's API when you use AI features. No telemetry, no analytics, no data collection.

## License

MIT
