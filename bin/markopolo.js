#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import { readFileSync, existsSync, mkdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { startServer } from '../src/server.js';
import { runInit } from '../src/init.js';
import { SOURCE_EXTENSIONS, DEFAULT_IGNORE, TEST_IGNORE } from '../src/walk.js';

const DEFAULT_MODEL = 'claude-sonnet-4-20250514';

// Simple .env loader — no dependencies needed
function loadEnvFile(filePath) {
  if (!existsSync(filePath)) return;
  try {
    const content = readFileSync(filePath, 'utf8');
    for (const line of content.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  } catch {}
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));

const program = new Command();

program
  .name('markopolo')
  .description(pkg.description)
  .version(pkg.version, '-V, --version')
  .argument('[dir]', 'directory to serve')
  .option('-p, --port <number>', 'port number', '4242')
  .option('--no-open', "don't auto-open browser")
  .option('--no-watch', 'disable file watching')
  .option('--ignore <pattern...>', 'glob patterns to ignore')
  .option('--api-key <key>', 'Anthropic API key for AI chat (or set ANTHROPIC_API_KEY)')
  .option('--model <model>', 'Claude model for AI chat', DEFAULT_MODEL)
  .option('--no-embeddings', 'disable semantic search embeddings')
  .action(async (dir, opts) => {
    const explicit = dir !== undefined;

    if (!explicit) {
      // Auto-detect: prefer cwd with .md files, then .markopolo/docs/, then cwd
      const cwd = process.cwd();
      const { readdirSync: readCwd } = await import('fs');
      const cwdEntries = readCwd(cwd);
      const cwdHasMd = cwdEntries.some(f => f.toLowerCase().endsWith('.md'));
      const docsDir = join(cwd, '.markopolo', 'docs');
      const docsHasMd = existsSync(docsDir) &&
        readCwd(docsDir).some(f => f.toLowerCase().endsWith('.md'));

      if (cwdHasMd) {
        dir = '.';
      } else if (docsHasMd) {
        dir = join('.markopolo', 'docs');
      } else {
        dir = '.';
      }
    }

    const targetDir = resolve(dir);

    if (!existsSync(targetDir)) {
      mkdirSync(targetDir, { recursive: true });
      console.log('');
      console.log(chalk.dim(`  Created ${dir}/`));
      console.log('');
    }

    const port = parseInt(opts.port, 10);

    if (isNaN(port) || port < 1 || port > 65535) {
      console.error(chalk.red('  Invalid port number.'));
      process.exit(1);
    }

    console.log('');
    console.log(chalk.bold(`  🧭 markopolo v${pkg.version}`));
    console.log('');

    try {
      loadEnvFile(join(targetDir, '.env'));
      loadEnvFile(join(process.cwd(), '.env'));
      // Also check project root (user may run from a subdirectory)
      const { findProjectRoot: fpr } = await import('../src/project.js');
      loadEnvFile(join(fpr(targetDir), '.env'));

      const resolvedKey = opts.apiKey
        || process.env.ANTHROPIC_API_KEY
        || process.env.CLAUDE_API_KEY
        || '';

      if (resolvedKey) {
        console.log(chalk.dim('  AI chat enabled'));
        console.log('');
      }

      await startServer({
        dir: targetDir,
        port,
        open: opts.open,
        watch: opts.watch,
        ignore: opts.ignore || [],
        apiKey: resolvedKey,
        model: opts.model,
        noEmbeddings: !opts.embeddings,
        sourceDir: process.cwd(),
      });
    } catch (err) {
      if (err.code === 'EADDRINUSE') {
        console.error(chalk.red(`  Port ${port} is already in use.`));
        console.error(chalk.dim(`  Try: markopolo ${dir} -p ${port + 1}`));
        process.exit(1);
      }
      console.error(chalk.red(`  Error: ${err.message}`));
      process.exit(1);
    }
  });

// Init subcommand — generate docs from source code
program
  .command('init [dir]')
  .description('Generate documentation overviews from source code')
  .option('--out <dir>', 'output directory', join('.markopolo', 'docs'))
  .option('--api-key <key>', 'Anthropic API key (adds AI summaries)')
  .option('--model <model>', 'Claude model', DEFAULT_MODEL)
  .option('--only <paths...>', 'only generate for specific module paths')
  .option('--include-tests', 'include test directories')
  .option('--force', 'regenerate even if _overview.md exists')
  .option('-p, --port <number>', 'port number', '4242')
  .option('--no-open', "don't auto-open browser after init")
  .action(async (dir, opts) => {
    const targetDir = resolve(dir || '.');

    loadEnvFile(join(targetDir, '.env'));
    loadEnvFile(join(process.cwd(), '.env'));
    const { findProjectRoot: fpr2, getMarkopoloDir: gmd2 } = await import('../src/project.js');
    const initProjectRoot = fpr2(targetDir);
    loadEnvFile(join(initProjectRoot, '.env'));

    // Resolve outDir relative to project root, not cwd
    const outDir = opts.out === join('.markopolo', 'docs')
      ? join(gmd2(initProjectRoot), 'docs')
      : resolve(opts.out);

    const apiKey = opts.apiKey
      || process.env.ANTHROPIC_API_KEY
      || process.env.CLAUDE_API_KEY
      || '';

    console.log('');
    console.log(chalk.bold(`  🧭 markopolo init`));
    console.log('');

    if (!apiKey) {
      console.log(chalk.dim('  No API key — generating from static analysis only (free).'));
      console.log(chalk.dim('  Add --api-key or set ANTHROPIC_API_KEY for AI-enhanced summaries.'));
      console.log('');
    }

    try {
      await runInit({
        dir: targetDir,
        outDir,
        apiKey,
        model: opts.model,
        includeTests: !!opts.includeTests,
        only: opts.only || null,
        force: !!opts.force,
      });
    } catch (err) {
      console.error(chalk.red(`  Error: ${err.message}`));
      process.exit(1);
    }

    // Auto-start server after init, serving the generated docs
    const port = parseInt(opts.port, 10);
    console.log('');
    console.log(chalk.dim('  Starting server...'));
    console.log('');

    try {
      await startServer({
        dir: outDir,
        port: isNaN(port) ? 4242 : port,
        open: opts.open,
        watch: true,
        ignore: [],
        apiKey,
        model: opts.model,
        noEmbeddings: false,
        sourceDir: targetDir,
      });
    } catch (err) {
      if (err.code === 'EADDRINUSE') {
        console.error(chalk.red(`  Port ${port} is already in use.`));
        console.error(chalk.dim(`  Try: markopolo init ${dir || '.'} -p ${port + 1}`));
        process.exit(1);
      }
      console.error(chalk.red(`  Error starting server: ${err.message}`));
      process.exit(1);
    }
  });

// Watch subcommand — watch source files and regenerate docs on change
program
  .command('watch [dir]')
  .description('Watch source files and regenerate docs when they change')
  .option('--out <dir>', 'output directory', join('.markopolo', 'docs'))
  .option('--api-key <key>', 'Anthropic API key (adds AI summaries)')
  .option('--model <model>', 'Claude model', DEFAULT_MODEL)
  .option('--include-tests', 'include test directories')
  .action(async (dir, opts) => {
    const { default: chokidar } = await import('chokidar');
    const { dirname: pathDirname } = await import('path');

    const targetDir = resolve(dir || '.');
    const outDir = resolve(opts.out);

    loadEnvFile(join(targetDir, '.env'));
    loadEnvFile(join(process.cwd(), '.env'));

    const apiKey = opts.apiKey
      || process.env.ANTHROPIC_API_KEY
      || process.env.CLAUDE_API_KEY
      || '';

    console.log('');
    console.log(chalk.bold(`  🧭 markopolo watch`));
    console.log('');
    console.log(chalk.dim(`  Watching: ${targetDir}`));
    console.log(chalk.dim(`  Output:   ${outDir}`));
    console.log('');

    const extPattern = `**/*{${SOURCE_EXTENSIONS.join(',')}}`;
    const ignored = [...DEFAULT_IGNORE.map((p) => `**/${p}`)];

    if (!opts.includeTests) {
      ignored.push(...TEST_IGNORE.map((p) => `**/${p}`));
    }

    // Debounce: track pending changes per module path
    const pending = new Map();
    const DEBOUNCE_MS = 300;

    const watcher = chokidar.watch(extPattern, {
      cwd: targetDir,
      ignored,
      persistent: true,
      ignoreInitial: true,
    });

    watcher.on('change', (filePath) => handleFileEvent(filePath, 'changed'));
    watcher.on('add', (filePath) => handleFileEvent(filePath, 'added'));
    watcher.on('unlink', (filePath) => handleFileEvent(filePath, 'deleted'));

    function handleFileEvent(filePath, event) {
      // Determine module path (directory of the file, or _root for top-level)
      const fileDir = pathDirname(filePath);
      const modulePath = fileDir === '.' ? '_root' : fileDir;

      console.log(chalk.dim(`  ${event}: ${filePath}`));

      // Clear existing timer for this module
      if (pending.has(modulePath)) {
        clearTimeout(pending.get(modulePath));
      }

      // Debounce regeneration
      pending.set(modulePath, setTimeout(async () => {
        pending.delete(modulePath);
        const onlyPath = modulePath === '_root' ? '.' : modulePath;
        console.log(chalk.cyan(`  Regenerating docs for ${modulePath}...`));
        try {
          await runInit({
            dir: targetDir,
            outDir,
            apiKey,
            model: opts.model,
            includeTests: !!opts.includeTests,
            only: [onlyPath],
            force: true,
          });
          console.log(chalk.green(`  Done: ${modulePath}`));
        } catch (err) {
          console.log(chalk.red(`  Error regenerating ${modulePath}: ${err.message}`));
        }
      }, DEBOUNCE_MS));
    }

    console.log(chalk.dim('  Watching for changes... (Ctrl+C to stop)'));
    console.log('');

    // Keep process alive
    process.on('SIGINT', () => {
      console.log(chalk.dim('\n  Stopped watching.\n'));
      watcher.close();
      process.exit(0);
    });
  });

program.parse();
