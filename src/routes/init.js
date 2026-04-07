import chalk from 'chalk';
import { readdirSync, statSync, existsSync, writeFileSync, mkdirSync } from 'fs';
import { join, resolve, relative } from 'path';
import { runInit } from '../init.js';
import { scanDirectory } from '../scanner.js';
import { buildIndex } from '../search.js';
import { findProjectRoot, getMarkopoloDir, readConfig, computeModuleHash, findMatchingModules } from '../project.js';

/**
 * Register init/browse/filesystem management routes on the Express app.
 *
 * @param {import('express').Express} app
 * @param {object} state - Shared mutable state from the server
 * @param {() => string} state.getDir - Get current served directory
 * @param {(d: string) => void} state.setDir - Set current served directory
 * @param {() => Array} state.getFiles - Get current files array
 * @param {(f: Array) => void} state.setFiles - Set current files array
 * @param {() => string} state.getApiKey - Get current API key
 * @param {(k: string) => void} state.setApiKey - Set current API key
 * @param {() => string} state.getLastSourcePath - Get last source path
 * @param {(p: string) => void} state.setLastSourcePath - Set last source path
 * @param {string} state.sourceDir - Original source directory from CLI
 * @param {string} state.markopoloDir - .markopolo directory path
 * @param {string} state.model - AI model name
 * @param {string[]} state.ignore - Ignore patterns
 * @param {(msg: object) => void} state.broadcast - Broadcast WebSocket message
 */
export function registerInitRoutes(app, state) {
  const { sourceDir, markopoloDir, model, ignore, broadcast } = state;

  // Module metadata with staleness info
  app.get('/api/modules', (_req, res) => {
    try {
      const config = readConfig(markopoloDir);
      const pRoot = findProjectRoot(sourceDir || state.getDir());
      const modules = {};
      for (const [key, mod] of Object.entries(config.modules || {})) {
        let stale = false;
        try {
          const srcBase = state.getLastSourcePath() || join(pRoot, mod.sourcePath || key);
          const currentHash = computeModuleHash(
            (mod.files || []).map(f => ({
              absolutePath: join(srcBase, f.path),
              path: f.path,
            }))
          );
          stale = currentHash !== mod.sourceHash;
        } catch {
          stale = true;
        }
        modules[key] = { ...mod, stale };
      }
      res.json({ version: config.version, modules, settings: config.settings || {} });
    } catch {
      res.json({ version: 1, modules: {}, settings: {} });
    }
  });

  // Set API key at runtime (validates against Anthropic API first)
  app.post('/api/set-api-key', async (req, res) => {
    const { key } = req.body || {};
    if (!key || typeof key !== 'string' || !key.trim()) {
      return res.status(400).json({ error: 'API key is required' });
    }
    const trimmedKey = key.trim();
    try {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': trimmedKey,
          'content-type': 'application/json',
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: 'claude-haiku-4-5-20251001',
          max_tokens: 1,
          messages: [{ role: 'user', content: 'hi' }],
        }),
      });
      if (resp.status === 401) {
        return res.status(400).json({ error: 'Invalid API key — authentication failed' });
      }
      if (resp.status === 403) {
        return res.status(400).json({ error: 'API key does not have permission' });
      }
    } catch (err) {
      console.log(chalk.dim('  Could not validate key (network error), accepting anyway'));
    }
    state.setApiKey(trimmedKey);
    console.log(chalk.dim('  API key set via UI (validated)'));
    res.json({ ok: true });
  });

  // List directories for folder picker in init UI
  app.get('/api/folders', (_req, res) => {
    if (!sourceDir) return res.json([]);
    const skip = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.markopolo', '.claude', '.vscode']);
    try {
      const entries = readdirSync(sourceDir)
        .filter((name) => {
          if (name.startsWith('.')) return false;
          if (skip.has(name)) return false;
          try { return statSync(join(sourceDir, name)).isDirectory(); } catch { return false; }
        })
        .sort();
      res.json(['.', ...entries]);
    } catch {
      res.json(['.']);
    }
  });

  // Track current init so it can be cancelled
  let _initAbort = null;

  app.post('/api/cancel-init', (_req, res) => {
    if (_initAbort) {
      _initAbort.abort();
      _initAbort = null;
      console.log(chalk.yellow('  Init cancelled via UI'));
    }
    res.json({ ok: true });
  });

  // Init route — generate docs from the browser
  app.post('/api/init', async (req, res) => {
    const body = req.body || {};
    let targetSrc;
    if (body.sourceDir && body.sourceDir.startsWith('/')) {
      targetSrc = resolve(body.sourceDir);
    } else if (sourceDir) {
      const subdir = body.folder || '.';
      targetSrc = subdir === '.' ? sourceDir : resolve(sourceDir, subdir);
    } else {
      return res.status(400).json({ error: 'Source directory not configured' });
    }
    try {
      const s = statSync(targetSrc);
      if (!s.isDirectory()) {
        return res.status(400).json({ error: 'Not a directory' });
      }
    } catch {
      return res.status(400).json({ error: 'Path does not exist' });
    }
    let outDir;
    if (body.outDir) {
      outDir = resolve(body.outDir);
    } else {
      const initProjectRoot = findProjectRoot(targetSrc);
      outDir = join(getMarkopoloDir(initProjectRoot), 'docs');
    }
    if (!existsSync(outDir)) {
      mkdirSync(outDir, { recursive: true });
    }
    if (_initAbort) _initAbort.abort();
    _initAbort = new AbortController();
    const signal = _initAbort.signal;

    try {
      await runInit({
        dir: targetSrc,
        outDir,
        apiKey: state.getApiKey() || '',
        model: model || 'claude-sonnet-4-20250514',
        includeTests: false,
        only: null,
        force: true,
        signal,
      });
      _initAbort = null;
      if (signal.aborted) {
        return res.json({ ok: true, files: 0, cancelled: true });
      }
      state.setLastSourcePath(targetSrc);
      state.setDir(outDir);
      const files = await scanDirectory(outDir, ignore);
      state.setFiles(files);
      buildIndex(files);
      broadcast({ type: 'init-complete' });
      res.json({ ok: true, files: files.length });
    } catch (err) {
      _initAbort = null;
      res.status(500).json({ error: err.message });
    }
  });

  // Validate a filesystem path
  app.get('/api/validate-path', (req, res) => {
    const targetPath = req.query.path;
    if (!targetPath || !targetPath.startsWith('/')) {
      return res.status(400).json({ error: 'Absolute path required' });
    }
    const resolved = resolve(targetPath);
    const result = { exists: false, isDirectory: false, hasMarkdown: false, hasSource: false, hasGeneratedDocs: false };
    try {
      const stat = statSync(resolved);
      result.exists = true;
      result.isDirectory = stat.isDirectory();
      if (result.isDirectory) {
        const sourceExts = new Set(['.js', '.ts', '.jsx', '.tsx', '.py', '.go', '.rs', '.java', '.rb', '.c', '.cpp', '.h', '.cs', '.swift', '.kt', '.scala', '.ex', '.exs', '.php', '.vue', '.svelte']);
        const entries = readdirSync(resolved);
        for (const entry of entries) {
          const lower = entry.toLowerCase();
          if (lower.endsWith('.md') || lower.endsWith('.markdown')) result.hasMarkdown = true;
          const ext = lower.lastIndexOf('.') >= 0 ? lower.slice(lower.lastIndexOf('.')) : '';
          if (sourceExts.has(ext)) result.hasSource = true;
          if (result.hasMarkdown && result.hasSource) break;
        }
        if (!result.hasMarkdown || !result.hasSource) {
          for (const entry of entries) {
            try {
              const sub = join(resolved, entry);
              if (entry.startsWith('.') || entry === 'node_modules') continue;
              if (!statSync(sub).isDirectory()) continue;
              const subEntries = readdirSync(sub);
              for (const se of subEntries) {
                const lower = se.toLowerCase();
                if (!result.hasMarkdown && (lower.endsWith('.md') || lower.endsWith('.markdown'))) result.hasMarkdown = true;
                const ext = lower.lastIndexOf('.') >= 0 ? lower.slice(lower.lastIndexOf('.')) : '';
                if (!result.hasSource && sourceExts.has(ext)) result.hasSource = true;
                if (result.hasMarkdown && result.hasSource) break;
              }
            } catch { /* skip unreadable dirs */ }
            if (result.hasMarkdown && result.hasSource) break;
          }
        }
        try {
          const vpRoot = findProjectRoot(resolved);
          const docsRoot = join(getMarkopoloDir(vpRoot), 'docs');
          if (existsSync(docsRoot)) {
            const vpConfig = readConfig(getMarkopoloDir(vpRoot));
            const relPath = relative(vpRoot, resolved) || '_root';
            const matchingModules = findMatchingModules(vpConfig, relPath);
            if (matchingModules.length > 0) {
              result.hasGeneratedDocs = true;
              result.hasMarkdown = true;
            }
            const moduleKeys = Object.keys(vpConfig.modules || {});
            if (!result.hasGeneratedDocs && resolved === vpRoot && moduleKeys.length > 0) {
              result.hasGeneratedDocs = true;
              result.hasMarkdown = true;
            }
          }
        } catch { /* ignore */ }
      }
    } catch {
      // path doesn't exist
    }
    res.json(result);
  });

  // List subdirectories at a given path
  app.get('/api/list-dir', (req, res) => {
    const targetPath = req.query.path;
    if (!targetPath || !targetPath.startsWith('/')) {
      return res.status(400).json({ error: 'Absolute path required' });
    }
    const resolved = resolve(targetPath);
    const skip = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.claude', '.vscode', '__pycache__', '.tox', '.mypy_cache']);
    try {
      const stat = statSync(resolved);
      if (!stat.isDirectory()) return res.json([]);
      const entries = readdirSync(resolved)
        .filter((name) => {
          if (name.startsWith('.')) return false;
          if (skip.has(name)) return false;
          try { return statSync(join(resolved, name)).isDirectory(); } catch { return false; }
        })
        .sort();
      res.json(entries);
    } catch {
      res.json([]);
    }
  });

  // Create a new file in the served directory
  app.post('/api/create-file', (req, res) => {
    const { filename, content } = req.body;
    if (!filename || /[/\\]/.test(filename)) {
      return res.status(400).json({ error: 'Invalid filename' });
    }
    const dir = state.getDir();
    const filePath = join(dir, filename);
    if (existsSync(filePath)) {
      return res.status(409).json({ error: 'File already exists' });
    }
    writeFileSync(filePath, content || '', 'utf8');
    scanDirectory(dir, ignore).then(newFiles => {
      state.setFiles(newFiles);
      buildIndex(newFiles);
      broadcast({ type: 'fileChange' });
    });
    res.json({ ok: true });
  });

  // Switch the served directory (browse any folder)
  app.post('/api/browse', async (req, res) => {
    const { path: targetPath } = req.body;
    if (!targetPath || !targetPath.startsWith('/')) {
      return res.status(400).json({ error: 'Absolute path required' });
    }
    const resolved = resolve(targetPath);
    try {
      const stat = statSync(resolved);
      if (!stat.isDirectory()) {
        return res.status(400).json({ error: 'Not a directory' });
      }
    } catch {
      return res.status(400).json({ error: 'Path does not exist' });
    }

    let browsePath = resolved;
    const browseProjectRoot = findProjectRoot(resolved);
    const docsRoot = join(getMarkopoloDir(browseProjectRoot), 'docs');
    if (existsSync(docsRoot) && statSync(docsRoot).isDirectory()) {
      if (resolved.startsWith(docsRoot)) {
        browsePath = resolved;
      } else {
        const docsFiles = await scanDirectory(docsRoot, ignore);
        if (docsFiles.length > 0) {
          browsePath = docsRoot;
        }
      }
    }

    try {
      state.setDir(browsePath);
      state.setLastSourcePath(resolved);
      const files = await scanDirectory(browsePath, ignore);
      state.setFiles(files);
      buildIndex(files);
      broadcast({ type: 'fileChange' });
      res.json({ ok: true, files: files.length, path: browsePath });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
}
