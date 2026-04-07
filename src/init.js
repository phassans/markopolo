import { writeFileSync, readFileSync, existsSync, mkdirSync, copyFileSync, readdirSync, rmSync } from 'fs';
import { join, basename } from 'path';
import chalk from 'chalk';
import { walkSourceFiles, groupByModule } from './walk.js';
import { analyzeModule } from './analyze.js';
import { callClaude } from './ai-client.js';
import { enhanceModuleDocs, enhanceProjectDocs } from './ai-enhance.js';
import { findProjectRoot, getMarkopoloDir, readConfig, writeConfig, computeModuleHash } from './project.js';
import {
  generateReference,
  generateGuide,
  generateProjectIndex,
  generateProjectArchitecture,
  generateProjectFlows,
} from './generators/index.js';
import { extractSourceSummary } from './source-summary.js';

/**
 * Backward-compatible re-export. Now delegates to generators/reference.js.
 */
function buildOverviewFromAnalysis(mod) {
  return generateReference(mod);
}

async function callClaudeOverview(apiKey, model, mod, staticOverview) {
  const fileList = mod.files.map((f) =>
    `- ${f.path} (${f.loc} LOC, ${f.exports.length} exports)`
  ).join('\n');

  const exportList = mod.allExports.slice(0, 30).map((e) =>
    `- ${e.name} (${e.kind}) in ${e.file}`
  ).join('\n');

  const sourceSamples = mod.files
    .filter((f) => f.source)
    .sort((a, b) => b.exports.length - a.exports.length)
    .slice(0, 5)
    .map((f) => `\n=== ${f.path} ===\n${extractSourceSummary(f.source || '', f, 2000)}`)
    .join('\n');

  const displayName = mod.name === '_root' ? (mod.dirBasename || 'core') : mod.name;
  const prompt = `Write a brief overview for the "${displayName}" module. Include:
1. A 2-3 sentence description of what this module does and how it fits in the project.
2. The main entry points and how to use them.
3. Any important design decisions or patterns.

Keep it concise — this should be scannable in 30 seconds.

MODULE: ${displayName} (${mod.path === '_root' ? displayName : mod.path})
Files: ${mod.files.length}, LOC: ${mod.totalLoc}, Complexity: ${mod.complexity}

FILES:
${fileList}

EXPORTS:
${exportList || 'none found'}

SOURCE CODE:
${sourceSamples}`;

  return callClaude(
    apiKey,
    model,
    'You are a senior software engineer writing a brief module overview. Be specific — reference actual file names and function names. Write in markdown. No preamble.',
    prompt,
    1024,
  );
}

export { buildOverviewFromAnalysis };

export async function runInit({ dir, outDir, apiKey, model, includeTests, only, force, signal, markopoloDir }) {
  const startTime = Date.now();

  // Resolve markopolo dir for config tracking
  const projectRoot = findProjectRoot(dir);
  if (!markopoloDir) {
    markopoloDir = getMarkopoloDir(projectRoot);
  }
  const config = readConfig(markopoloDir);
  // Relative path from project root to the source dir (e.g. "src/ui")
  const { relative: relativeP } = await import('path');
  const sourceRelPath = relativeP(projectRoot, dir) || '.';

  console.log(chalk.dim('  Scanning source files...'));
  const files = await walkSourceFiles(dir, { includeTests });
  if (files.length === 0) {
    console.log(chalk.yellow('  No source files found.'));
    return;
  }

  let modules = groupByModule(files);

  if (only && only.length > 0) {
    modules = modules.filter((mod) =>
      only.some((target) => {
        // Exact module match: --only src/scan
        if (mod.path === target || mod.path.startsWith(target + '/')) return true;
        // File match: --only src/analyze.js → matches "src" module
        if (/\.\w+$/.test(target)) {
          const targetDir = target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : '.';
          const normalizedDir = targetDir === '.' ? '_root' : targetDir;
          return mod.name === normalizedDir;
        }
        return false;
      })
    );
    if (modules.length === 0) {
      console.log(chalk.yellow(`  No modules matched: ${only.join(', ')}`));
      return;
    }
  }

  console.log(chalk.dim(`  Found ${files.length} source files in ${modules.length} modules`));
  console.log('');

  // Analyze and generate docs for each module
  let generated = 0;
  let skipped = 0;
  const allAnalyses = [];

  for (let i = 0; i < modules.length; i++) {
    const mod = modules[i];
    // Mirror source structure using full relative path from project root
    // e.g. scanning src/ui → _root goes to src/ui/, scanning src/ submodule ui goes to src/ui/
    const rootDir = sourceRelPath !== '.' ? sourceRelPath : (basename(dir) || 'core');
    const modSubdir = mod.path === '_root' ? rootDir : rootDir + '/' + mod.path;
    const modFileName = 'reference.md';
    const outDirPath = join(outDir, modSubdir);
    mkdirSync(outDirPath, { recursive: true });
    const outPath = join(outDirPath, modFileName);

    // Clean up old docs if this module was previously generated at a different path
    const modBaseName = mod.path === '_root' ? basename(dir) : mod.path.split('/').pop();
    for (const [oldKey, oldMod] of Object.entries(config.modules)) {
      const oldBase = oldKey.split('/').pop();
      if (oldBase === modBaseName && oldMod.docsPath) {
        const oldDocsAbs = oldMod.docsPath.startsWith('/') ? oldMod.docsPath : join(markopoloDir, oldMod.docsPath);
        if (oldDocsAbs !== outDirPath && existsSync(oldDocsAbs)) {
          const { rmSync } = await import('fs');
          rmSync(oldDocsAbs, { recursive: true });
          console.log(chalk.dim(`    Cleaned up old docs at ${oldKey}`));
        }
        delete config.modules[oldKey];
      }
    }

    // Filter out files that no longer exist on disk (Fix A: prevent phantom entries)
    mod.files = mod.files.filter((f) => {
      if (existsSync(f.absolutePath)) return true;
      console.log(chalk.dim(`    Skipping deleted file: ${f.relativePath}`));
      return false;
    });
    if (mod.files.length === 0) {
      console.log(chalk.dim(`  [${i + 1}/${modules.length}] ${mod.name} — no source files remain, skipping`));
      skipped++;
      continue;
    }

    // Skip if already exists AND source hasn't changed (unless --force)
    // Use hash comparison so deleted/added files within a module trigger regeneration
    if (existsSync(outPath) && !force) {
      const currentHash = computeModuleHash(mod.files);
      const configKey = mod.path === '_root'
        ? (sourceRelPath !== '.' ? sourceRelPath : basename(dir) || 'root')
        : (sourceRelPath !== '.' ? sourceRelPath + '/' + mod.path : mod.path);
      const savedHash = config.modules[configKey]?.sourceHash;
      if (savedHash && savedHash === currentHash) {
        console.log(chalk.dim(`  [${i + 1}/${modules.length}] ${mod.name} — unchanged, skipping`));
        skipped++;
        // Still analyze for project-level docs
        const analysis = analyzeModule(mod, modules);
        analysis.dirBasename = basename(dir) || 'Core';
        allAnalyses.push(analysis);
        continue;
      }
      // Hash mismatch — source changed, regenerate
      console.log(chalk.dim(`  [${i + 1}/${modules.length}] ${mod.name} — source changed, regenerating`));
    }

    // Check for cancellation between modules
    if (signal && signal.aborted) {
      console.log(chalk.yellow('  Generation cancelled.'));
      return { generated, skipped, cancelled: true };
    }

    console.log(chalk.cyan(`  [${i + 1}/${modules.length}] ${mod.name}`));

    // Static analysis
    const analysis = analyzeModule(mod, modules);
    analysis.dirBasename = basename(dir) || 'Core';
    allAnalyses.push(analysis);

    // ── 1. reference.md (always generated — merged overview + API reference) ─
    let reference = generateReference(analysis);

    // Add AI narrative if API key is available
    if (apiKey) {
      try {
        console.log(chalk.dim('    Generating AI summary...'));
        let aiSummary = await callClaudeOverview(apiKey, model, analysis, reference);
        if (aiSummary) {
          // Strip any leading H1 heading the AI may have generated (avoid duplicate title)
          aiSummary = aiSummary.replace(/^#\s+.*\n+/, '').trim();
          // Insert AI summary after the title
          const titleEnd = reference.indexOf('\n\n');
          reference = reference.slice(0, titleEnd) + '\n\n' + aiSummary + '\n' + reference.slice(titleEnd);
        }
      } catch (err) {
        console.log(chalk.yellow(`    AI summary failed: ${err.message.slice(0, 80)}`));
        console.log(chalk.dim('    Using static analysis only.'));
      }
    }

    writeFileSync(outPath, reference, 'utf8');
    generated++;

    let extraGenerated = 0;

    // ── 2. guide.md (AI-only, when API key is available) ───────────────────
    if (apiKey && !(signal && signal.aborted)) {
      try {
        console.log(chalk.dim('    Generating guide...'));
        const guideContent = await generateGuide(apiKey, model, analysis);
        if (guideContent) {
          const guidePath = join(outDirPath, 'guide.md');
          if (!existsSync(guidePath) || force) {
            writeFileSync(guidePath, guideContent, 'utf8');
            extraGenerated++;
          }
        }
      } catch (err) {
        console.log(chalk.yellow(`    Guide generation failed: ${err.message.slice(0, 80)}`));
      }
    }

    if (extraGenerated > 0) {
      console.log(chalk.dim(`    + ${extraGenerated} doc(s): guide`));
    }

    // Update config with module metadata
    const relOutDir = outDirPath.startsWith(markopoloDir)
      ? outDirPath.slice(markopoloDir.length + 1)
      : outDirPath;
    // Module key: full relative path from project root (e.g. "src/ui" not just "ui")
    var moduleKey = mod.path === '_root'
      ? (sourceRelPath !== '.' ? sourceRelPath : basename(dir) || 'root')
      : (sourceRelPath !== '.' ? sourceRelPath + '/' + mod.path : mod.path);
    config.modules[moduleKey] = {
      sourcePath: moduleKey,
      docsPath: relOutDir,
      generatedAt: new Date().toISOString(),
      sourceHash: computeModuleHash(mod.files),
      aiEnhanced: !!apiKey,
      model: apiKey ? model : null,
      files: mod.files.map(f => ({ path: f.relativePath, loc: f.size })),
    };

    // Enhance reference.md with AI (API section descriptions)
    if (apiKey && !(signal && signal.aborted)) {
      try {
        console.log(chalk.dim('    Enhancing docs with AI...'));
        const staticDocs = {
          reference: readFileSync(join(outDirPath, 'reference.md'), 'utf8'),
        };
        const enhanced = await enhanceModuleDocs(apiKey, model, analysis, staticDocs);
        if (enhanced.reference) {
          writeFileSync(join(outDirPath, 'reference.md'), enhanced.reference, 'utf8');
          console.log(chalk.dim('    Enhanced reference.md'));
        }
      } catch (err) {
        console.log(chalk.yellow(`    AI enhancement failed: ${err.message.slice(0, 80)}`));
      }
    }
  }

  // Clean up doc directories for modules whose source no longer exists (Fix B)
  const activeModuleDirs = new Set();
  for (const mod of modules) {
    const rootDir = sourceRelPath !== '.' ? sourceRelPath : (basename(dir) || 'core');
    const modSubdir = mod.path === '_root' ? rootDir : rootDir + '/' + mod.path;
    activeModuleDirs.add(modSubdir);
  }
  for (const [moduleKey, modConfig] of Object.entries(config.modules)) {
    if (!modConfig.docsPath) continue;
    const docsAbsPath = modConfig.docsPath.startsWith('/')
      ? modConfig.docsPath
      : join(markopoloDir, modConfig.docsPath);
    // Check if the source directory for this module still exists
    const sourcePath = modConfig.sourcePath || moduleKey;
    const sourceAbsPath = join(projectRoot, sourcePath);
    if (!existsSync(sourceAbsPath) && existsSync(docsAbsPath)) {
      rmSync(docsAbsPath, { recursive: true });
      delete config.modules[moduleKey];
      console.log(chalk.dim(`  Removed stale docs for deleted module: ${moduleKey}`));
    }
  }

  // Project-level docs — only generate when there are multiple modules
  if (allAnalyses.length > 1) {
    mkdirSync(outDir, { recursive: true });
    const projectName = basename(dir) || 'project';

    // index.md
    const indexPath = join(outDir, 'index.md');
    if (!existsSync(indexPath) || force) {
      const indexContent = generateProjectIndex(allAnalyses, projectName);
      writeFileSync(indexPath, indexContent, 'utf8');
      console.log(chalk.dim('  + index.md'));
    }

    // architecture.md — merged architecture + how-it-works into single doc
    const archPath = join(outDir, 'architecture.md');
    if (!existsSync(archPath) || force) {
      const archContent = generateProjectArchitecture(allAnalyses);
      writeFileSync(archPath, archContent, 'utf8');
      console.log(chalk.dim('  + architecture.md'));
    }

    // flows.md — cross-cutting feature flows across module boundaries
    const flowsPath = join(outDir, 'flows.md');
    if (!existsSync(flowsPath) || force) {
      const flowsContent = generateProjectFlows(allAnalyses);
      if (flowsContent) {
        writeFileSync(flowsPath, flowsContent, 'utf8');
        console.log(chalk.dim('  + flows.md'));
      }
    }

    // Enhance project-level docs with AI
    if (apiKey && !(signal && signal.aborted)) {
      try {
        console.log(chalk.dim('  Enhancing project docs with AI...'));
        const staticProjectDocs = {
          architecture: readFileSync(join(outDir, 'architecture.md'), 'utf8'),
        };
        const enhanced = await enhanceProjectDocs(apiKey, model, allAnalyses, staticProjectDocs);
        if (enhanced.architecture) {
          writeFileSync(join(outDir, 'architecture.md'), enhanced.architecture, 'utf8');
          console.log(chalk.dim('  Enhanced architecture.md'));
        }
      } catch (err) {
        console.log(chalk.yellow(`  Project AI enhancement failed: ${err.message.slice(0, 80)}`));
      }
    }
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log('');
  if (generated > 0) {
    const docCount = apiKey ? '1-2' : '1';
    console.log(chalk.green(`  Done — ${generated} module(s) x ${docCount} docs + project docs in ${elapsed}s`));
  }
  if (skipped > 0) {
    console.log(chalk.dim(`  ${skipped} module(s) already had docs (use --force to regenerate)`));
  }
  if (generated === 0 && skipped > 0) {
    console.log(chalk.green(`  All modules already documented`));
  }
  // Save config
  writeConfig(markopoloDir, config);

  // Copy project README into output dir if it exists
  const readmeSrc = join(dir, 'README.md');
  const readmeDest = join(outDir, 'README.md');
  if (existsSync(readmeSrc) && !existsSync(readmeDest)) {
    copyFileSync(readmeSrc, readmeDest);
    console.log(chalk.dim('  Copied README.md'));
  }

  console.log(chalk.dim(`  Output: ${outDir}`));
  console.log(chalk.dim(`  Run: markopolo ${outDir}`));
  console.log('');
}
