import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import chokidar from 'chokidar';
import chalk from 'chalk';
import open from 'open';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync, mkdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join, relative, resolve } from 'path';
import { scanDirectory, parseFile } from './scanner.js';
import { buildIndex, search } from './search.js';
import { renderMarkdown } from './renderer.js';
import { VectorStore } from './vectorstore.js';
import { buildEmbeddingIndex, updateEmbeddingIndex, isAvailable as embeddingsAvailable } from './embeddings.js';
import { findProjectRoot, getMarkopoloDir } from './project.js';
import { registerInitRoutes } from './routes/init.js';
import { registerChatRoute } from './routes/chat.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export async function startServer({ dir: initialDir, port, open: autoOpen, watch, ignore, apiKey: initialApiKey, model, noEmbeddings, sourceDir }) {
  let dir = initialDir;
  let apiKey = initialApiKey;
  let lastSourcePath = sourceDir || '';
  // Initial scan
  console.log(chalk.dim(`  Scanning ${dir}...`));
  let files = await scanDirectory(dir, ignore);
  buildIndex(files);

  // Initialize vector store for semantic search
  const vectorStore = new VectorStore();
  const projectRoot = findProjectRoot(sourceDir || dir);
  const markopoloDir = getMarkopoloDir(projectRoot);
  const cacheDir = join(markopoloDir, 'cache');
  if (!existsSync(cacheDir)) {
    mkdirSync(cacheDir, { recursive: true });
  }
  const embeddingsPath = join(cacheDir, 'embeddings.json');

  if (!noEmbeddings) {
    // Try loading persisted embeddings first for instant availability
    if (vectorStore.load(embeddingsPath)) {
      console.log(chalk.dim(`  Loaded cached embeddings (${vectorStore.chunks.length} chunks)`));
    }

    // Build/rebuild embeddings asynchronously — don't block server start
    buildEmbeddingIndex(files, vectorStore, (done, total) => {
      if (done === total) {
        console.log(chalk.dim(`  Embeddings ready (${vectorStore.chunks.length} chunks)`));
        vectorStore.save(embeddingsPath);
      }
    }).catch(() => {
      // Embedding build failed — keyword search will be used as fallback
    });
  }

  // Detect source files in sourceDir (or dir) for onboarding
  const sourceExts = new Set(['.js', '.ts', '.jsx', '.tsx', '.py', '.go', '.rs', '.java', '.rb']);
  let hasSourceFiles = false;
  try {
    const srcEntries = readdirSync(sourceDir || dir);
    hasSourceFiles = srcEntries.some(f => {
      const ext = f.lastIndexOf('.') >= 0 ? f.slice(f.lastIndexOf('.')) : '';
      return sourceExts.has(ext);
    });
    // Check one level deep if not found
    if (!hasSourceFiles) {
      for (const entry of srcEntries) {
        if (entry.startsWith('.') || entry === 'node_modules') continue;
        try {
          const sub = join(sourceDir || dir, entry);
          if (!statSync(sub).isDirectory()) continue;
          const subEntries = readdirSync(sub);
          hasSourceFiles = subEntries.some(f => {
            const ext = f.lastIndexOf('.') >= 0 ? f.slice(f.lastIndexOf('.')) : '';
            return sourceExts.has(ext);
          });
          if (hasSourceFiles) break;
        } catch {}
      }
    }
  } catch {}

  const totalWords = files.reduce((sum, f) => sum + f.words, 0);
  const totalSections = files.reduce((sum, f) => sum + f.sections, 0);
  console.log(
    chalk.dim(`  Found ${files.length} files · ${totalWords.toLocaleString()} words · ${totalSections} sections`)
  );
  console.log('');
  console.log(chalk.cyan('  ┌─────────────────────────────────┐'));
  console.log(chalk.cyan(`  │  Local:  http://localhost:${port}  │`));
  console.log(chalk.cyan('  └─────────────────────────────────┘'));
  console.log('');

  // Load UI files
  const uiDir = join(__dirname, 'ui');
  const htmlTemplate = readFileSync(join(uiDir, 'app.html'), 'utf8');
  const css = readFileSync(join(uiDir, 'app.css'), 'utf8');
  const js = readFileSync(join(uiDir, 'app.js'), 'utf8');

  const fullHtml = htmlTemplate
    .replace('/* __CSS__ */', () => css)
    .replace('/* __JS__ */', () => js);

  // Express app
  const app = express();
  app.use(express.json());
  const server = createServer(app);

  // WebSocket
  const wss = new WebSocketServer({ server, path: '/ws' });

  function broadcast(msg) {
    const data = JSON.stringify(msg);
    for (const client of wss.clients) {
      if (client.readyState === 1) client.send(data);
    }
  }

  // Shared state for extracted route modules
  const sharedState = {
    getDir: () => dir,
    setDir: (d) => { dir = d; },
    getFiles: () => files,
    setFiles: (f) => { files = f; },
    getApiKey: () => apiKey,
    setApiKey: (k) => { apiKey = k; },
    getLastSourcePath: () => lastSourcePath,
    setLastSourcePath: (p) => { lastSourcePath = p; },
    sourceDir,
    markopoloDir,
    model,
    ignore,
    broadcast,
  };

  // --- Core API routes ---

  app.get('/', (_req, res) => {
    res.type('html').send(fullHtml);
  });

  app.get('/api/files', (_req, res) => {
    res.json(
      files.map((f) => ({
        id: f.id,
        path: f.path,
        title: f.title,
        words: f.words,
        sections: f.sections,
        description: f.description,
        mtime: f.mtime,
        frontmatter: f.frontmatter,
        tags: f.tags,
      }))
    );
  });

  app.get('/api/file', (req, res) => {
    const filePath = req.query.path;
    if (!filePath) return res.status(400).json({ error: 'path required' });

    const file = files.find((f) => f.path === filePath);
    if (!file) return res.status(404).json({ error: 'file not found' });

    // Compute backlinks: other files that reference this file via [[wikilinks]]
    const titleLower = file.title.toLowerCase();
    const nameLower = file.path.split('/').pop().replace(/\.(md|markdown)$/, '').toLowerCase();
    const backlinks = files
      .filter((f) => {
        if (f.path === filePath) return false;
        const wikilinks = f.raw.match(/\[\[([^\]]+)\]\]/g);
        if (!wikilinks) return false;
        return wikilinks.some((wl) => {
          const target = wl.slice(2, -2).toLowerCase();
          return target === titleLower || target === nameLower || f.raw.toLowerCase().includes('[[' + titleLower + ']]');
        });
      })
      .map((f) => ({ path: f.path, title: f.title }));

    res.json({
      path: file.path,
      title: file.title,
      frontmatter: file.frontmatter,
      tags: file.tags,
      html: renderMarkdown(file.raw),
      toc: file.toc,
      raw: file.raw,
      fullRaw: file.fullRaw,
      words: file.words,
      sections: file.sections,
      mtime: file.mtime,
      backlinks,
    });
  });

  // Inline editor: save file
  app.post('/api/file', (req, res) => {
    const { path: filePath, content } = req.body;
    if (!filePath || typeof content !== 'string') {
      return res.status(400).json({ error: 'path and content required' });
    }

    const file = files.find((f) => f.path === filePath);
    if (!file) return res.status(404).json({ error: 'file not found' });

    // Security: ensure resolved path stays within the served directory
    const absPath = resolve(dir, filePath);
    if (!absPath.startsWith(resolve(dir))) {
      return res.status(403).json({ error: 'path outside served directory' });
    }

    try {
      writeFileSync(absPath, content, 'utf8');
      // Immediately re-parse the file so the API serves fresh content
      // (don't rely solely on chokidar which may have a delay)
      try {
        const updated = parseFile(absPath, dir);
        const idx = files.findIndex((f) => f.path === filePath);
        if (idx >= 0) {
          files[idx] = updated;
        }
        buildIndex(files);
      } catch {
        // re-parse failed — chokidar will eventually pick it up
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: 'write failed: ' + err.message });
    }
  });

  // Tags endpoint
  app.get('/api/tags', (_req, res) => {
    const tagMap = {};
    for (const f of files) {
      for (const t of f.tags) {
        tagMap[t] = (tagMap[t] || 0) + 1;
      }
    }
    res.json(
      Object.entries(tagMap)
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count)
    );
  });

  app.get('/api/search', (req, res) => {
    const q = req.query.q;
    if (!q) return res.json([]);
    res.json(search(q));
  });

  app.get('/api/stats', (_req, res) => {
    res.json({
      files: files.length,
      words: files.reduce((sum, f) => sum + f.words, 0),
      sections: files.reduce((sum, f) => sum + f.sections, 0),
      watchedDir: dir,
      aiEnabled: !!apiKey,
      cwd: dir || process.cwd(),
      sourceDir: lastSourcePath || sourceDir || '',
      hasSource: hasSourceFiles,
      hasGeneratedDocs: files.some(function(f) { return f.path.includes('reference.md') || f.path.includes('overview.md'); }),
      markopoloDir,
    });
  });

  // --- AI Chat route (extracted) ---
  registerChatRoute(app, {
    getApiKey: () => apiKey,
    getFiles: () => files,
    vectorStore,
    model,
  });

  // --- Init/browse/filesystem routes (extracted) ---
  registerInitRoutes(app, sharedState);

  // File watcher
  if (watch) {
    const defaultIgnore = ['node_modules', '.git', 'dist', 'build', '.next', 'coverage'];
    const watcher = chokidar.watch(dir, {
      ignored: [
        ...defaultIgnore.map((d) => join(dir, d, '**')),
        /(^|[/\\])\../,
        ...ignore.map((p) => join(dir, p)),
      ],
      persistent: true,
      ignoreInitial: true,
    });

    const handleChange = async (absPath) => {
      if (!absPath.match(/\.(md|markdown)$/)) return;
      const rel = relative(dir, absPath);
      try {
        const updated = parseFile(absPath, dir);
        const idx = files.findIndex((f) => f.path === rel);
        if (idx >= 0) {
          files[idx] = updated;
        } else {
          files.push(updated);
        }
        buildIndex(files);
        broadcast({ type: 'fileChange', path: rel });

        // Update embeddings for the changed file
        if (!noEmbeddings && embeddingsAvailable()) {
          updateEmbeddingIndex(updated, vectorStore).then(() => {
            vectorStore.save(embeddingsPath);
          }).catch(() => {});
        }
      } catch {
        // file may have been deleted mid-read
      }
    };

    watcher.on('add', handleChange);
    watcher.on('change', handleChange);
    watcher.on('unlink', (absPath) => {
      if (!absPath.match(/\.(md|markdown)$/)) return;
      const rel = relative(dir, absPath);
      files = files.filter((f) => f.path !== rel);
      buildIndex(files);
      broadcast({ type: 'fileChange', path: rel, deleted: true });
    });

    console.log(chalk.dim('  Watching for changes... (Ctrl+C to stop)'));
    console.log('');
  }

  // Graceful shutdown
  process.on('SIGINT', () => {
    console.log(chalk.dim('\n  👋 Bye! (markopolo stopped)\n'));
    server.close();
    process.exit(0);
  });

  // Start server
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, () => {
      resolve(server);
      if (autoOpen) {
        open(`http://localhost:${port}`).catch(() => {});
      }
    });
  });
}
