import { callClaudeJSON } from './ai-client.js';
import { extractSourceSummary } from './source-summary.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Insert text after a markdown heading line.
 * Skips past any non-empty lines immediately following the heading (e.g. underlines),
 * then inserts at the first blank line.
 */
export function spliceAfterHeading(markdown, heading, text) {
  if (!text) return markdown;
  const lines = markdown.split('\n');
  const idx = lines.findIndex((l) => l.trim() === heading || l.trim().startsWith(heading));
  if (idx === -1) return markdown;

  let insertIdx = idx + 1;
  while (insertIdx < lines.length && lines[insertIdx].trim() !== '') insertIdx++;

  lines.splice(insertIdx, 0, '', text, '');
  return lines.join('\n');
}

/**
 * Insert text before a markdown heading line.
 */
export function spliceBeforeHeading(markdown, heading, text) {
  if (!text) return markdown;
  const lines = markdown.split('\n');
  const idx = lines.findIndex((l) => l.trim() === heading || l.trim().startsWith(heading));
  if (idx === -1) return markdown;

  lines.splice(idx, 0, text, '');
  return lines.join('\n');
}

/**
 * Get source excerpts from the top files by export count.
 */
export function getSourceExcerpts(analysis, { maxFiles = 3, maxCharsPerFile = 2000 } = {}) {
  const files = [...(analysis.files || [])];
  files.sort((a, b) => ((b.exports || []).length) - ((a.exports || []).length));

  return files
    .filter((f) => f.source)
    .slice(0, maxFiles)
    .map((f) => {
      const summary = extractSourceSummary(f.source || '', f, maxCharsPerFile);
      return `=== ${f.path} ===\n${summary}`;
    })
    .join('\n\n');
}

/**
 * Check if a description looks like a camelCase-to-words fallback.
 * These are typically 1-5 capitalized words with no punctuation.
 * e.g., "Build embedding index", "Scan directory", "Embed text"
 */
function isFallbackDescription(desc) {
  if (!desc) return false;
  const trimmed = desc.trim();
  // Real docstrings tend to have punctuation, be longer, or start with verbs+articles
  // Fallbacks: short, no period, no comma, just title-cased words
  if (trimmed.endsWith('.') || trimmed.endsWith(')') || trimmed.includes(',')) return false;
  if (trimmed.length > 80) return false;
  const words = trimmed.split(/\s+/);
  if (words.length > 5) return false;
  // All words are simple (no special chars, no articles/prepositions longer phrases)
  return words.length >= 1 && words.length <= 5;
}

/**
 * Replace a fallback description for a function in the markdown.
 * Looks for `#### funcName` heading, then the code block, then the description line.
 * Only replaces if the current description looks like a camelCase-derived fallback.
 */
function replaceFallbackDescription(md, funcName, newDesc) {
  const lines = md.split('\n');
  const headingPattern = `##### ${funcName}`;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() !== headingPattern) continue;
    // Found the heading — skip past the code block (``` ... ```)
    let j = i + 1;
    let inCodeBlock = false;
    while (j < lines.length) {
      if (lines[j].trim().startsWith('```')) {
        if (inCodeBlock) { j++; break; } // end of code block
        inCodeBlock = true;
      }
      j++;
    }
    // Skip blank lines after code block
    while (j < lines.length && lines[j].trim() === '') j++;
    // j should now point at the description line
    if (j < lines.length && isFallbackDescription(lines[j].trim())) {
      lines[j] = newDesc;
      return lines.join('\n');
    }
    break;
  }
  return md;
}

// ── Per-Doc Enhancement Functions ────────────────────────────────────────────

/**
 * Split reference markdown into API file sections per `### filename` heading
 * (within the `## API Reference` section).
 * Returns [{ filename, content }] where content is the full section text.
 */
function splitApiMdByFile(md) {
  const lines = md.split('\n');
  const sections = [];
  let current = null;
  let inApiSection = false;

  for (let i = 0; i < lines.length; i++) {
    // Detect the start of the API Reference section
    if (lines[i].match(/^## API Reference$/)) {
      inApiSection = true;
      continue;
    }
    // A new ## heading after API Reference means we left that section
    if (inApiSection && /^## /.test(lines[i]) && !lines[i].match(/^## API Reference$/)) {
      break;
    }
    if (!inApiSection) continue;

    const match = lines[i].match(/^### (.+)$/);
    if (match) {
      if (current) {
        current.content = current.lines.join('\n');
        sections.push(current);
      }
      current = { filename: match[1].trim(), lines: [lines[i]], startLine: i };
    } else if (current) {
      current.lines.push(lines[i]);
    }
  }
  if (current) {
    current.content = current.lines.join('\n');
    sections.push(current);
  }

  return sections;
}

/**
 * Get source code for a specific file from the analysis.
 */
function getSourceForFile(analysis, filename) {
  for (const f of (analysis.files || [])) {
    const fName = (f.path || '').split('/').pop();
    if (fName === filename && f.source) {
      return extractSourceSummary(f.source, f, 3000);
    }
  }
  return '';
}

/**
 * Enhance function descriptions for a single file section.
 */
async function enhanceApiFileSection(apiKey, model, analysis, section) {
  const systemPrompt = `You are a technical writer. Describe each exported function in 1 sentence.
Output as JSON: { "functionDescriptions": { "funcName": "description" } }
Never invent functions not listed. Be specific about what each function does and returns.`;

  const source = getSourceForFile(analysis, section.filename);

  const userPrompt = `Describe these functions from ${section.filename}:

API SECTION:
${section.content}

SOURCE CODE:
${source}

Respond with JSON:
{
  "functionDescriptions": {
    "functionName": "One sentence: what this function does, what it returns, why you'd call it"
  }
}`;

  const result = await callClaudeJSON(apiKey, model, systemPrompt, userPrompt, 512);
  return result?.functionDescriptions || {};
}

async function enhanceApi(apiKey, model, analysis, staticApiMd) {
  const funcCount = (staticApiMd.match(/^##### /gm) || []).length;

  // Step 1: Get module intro + file summaries (always one call, small budget)
  const introSystemPrompt = `You are a technical writer adding brief contextual summaries to an API reference.
You will receive the static API reference (signatures, params, types) and source code.
Write ONLY what is asked — a module intro and per-file summaries. Output as JSON.
Never invent functions or parameters not present in the static reference.
Never write usage examples. Be specific — reference actual function names.`;

  const sourceSamples = getSourceExcerpts(analysis, { maxFiles: 3, maxCharsPerFile: 2000 });

  const introUserPrompt = `Add narrative context to this API reference.

MODULE: ${analysis.name} (${analysis.path})
DEPENDENCIES: ${(analysis.externalDeps || []).join(', ') || 'none'}

STATIC API REFERENCE:
${staticApiMd}

SOURCE CODE (top files):
${sourceSamples}

Respond with JSON:
{
  "moduleIntro": "2-3 sentences about this module's API surface",
  "fileSummaries": {
    "filename.js": "1 sentence about what this file provides"
  }
}`;

  const introResult = await callClaudeJSON(apiKey, model, introSystemPrompt, introUserPrompt, 512);

  let md = staticApiMd;

  // Merge intro + file summaries
  if (introResult) {
    if (introResult.moduleIntro) {
      const lines = md.split('\n');
      // Find the H1 title line (skip past frontmatter if present)
      let titleIdx = lines.findIndex((l) => /^#\s+/.test(l));
      if (titleIdx === -1) titleIdx = 0;
      lines.splice(titleIdx + 1, 0, '', introResult.moduleIntro);
      md = lines.join('\n');
    }
    if (introResult.fileSummaries) {
      for (const [filename, summary] of Object.entries(introResult.fileSummaries)) {
        md = spliceAfterHeading(md, `### ${filename}`, `> ${summary}`);
      }
    }
  }

  // Step 2: Get function descriptions
  if (funcCount <= 10) {
    // Small module: single call for all functions
    const descSystemPrompt = `You are a technical writer. Describe each exported function in 1 sentence.
Output as JSON: { "functionDescriptions": { "funcName": "description" } }
Never invent functions not listed. Be specific about what each function does and returns.`;

    const descUserPrompt = `Describe these functions.

MODULE: ${analysis.name}

STATIC API REFERENCE:
${staticApiMd}

SOURCE CODE (top files):
${sourceSamples}

Respond with JSON:
{
  "functionDescriptions": {
    "functionName": "One sentence: what this function does, what it returns, why you'd call it"
  }
}`;

    const descResult = await callClaudeJSON(apiKey, model, descSystemPrompt, descUserPrompt, 768);
    if (descResult?.functionDescriptions) {
      for (const [funcName, aiDesc] of Object.entries(descResult.functionDescriptions)) {
        md = replaceFallbackDescription(md, funcName, aiDesc);
      }
    }
  } else {
    // Large module: batch by file section
    const fileSections = splitApiMdByFile(staticApiMd);
    const batchPromises = fileSections.map((section) =>
      enhanceApiFileSection(apiKey, model, analysis, section)
    );
    const batchResults = await Promise.allSettled(batchPromises);

    for (const result of batchResults) {
      if (result.status !== 'fulfilled' || !result.value) continue;
      for (const [funcName, aiDesc] of Object.entries(result.value)) {
        md = replaceFallbackDescription(md, funcName, aiDesc);
      }
    }
  }

  return md;
}

async function enhanceArchitecture(apiKey, model, allAnalyses, staticArchitectureMd, staticHowItWorksMd) {
  const systemPrompt = `You are a software architect describing a codebase's structure.
You will receive the static architecture doc (dependency graph, module profiles, language breakdown) and project context.
Describe the actual architecture visible in the data. Output as JSON.`;

  const userPrompt = `Describe this project's architecture.

STATIC ARCHITECTURE:
${staticArchitectureMd}

PROJECT CONTEXT:
${staticHowItWorksMd}

Respond with JSON:
{
  "overview": "3-5 sentences about the architectural pattern and structure",
  "moduleDescriptions": {
    "moduleName": "1-2 sentences about this module's role and responsibility"
  },
  "circularDepAdvice": "sentence about circular deps, or null if none"
}`;

  const result = await callClaudeJSON(apiKey, model, systemPrompt, userPrompt, 768);
  if (!result) return null;

  let md = staticArchitectureMd;

  // Insert overview after title before "## Module Dependency Graph"
  if (result.overview) {
    md = spliceBeforeHeading(md, '## Module Dependency Graph', result.overview);
  }

  // Insert module descriptions into each module profile
  if (result.moduleDescriptions) {
    for (const [modName, desc] of Object.entries(result.moduleDescriptions)) {
      md = spliceAfterHeading(md, `### ${modName}`, `> ${desc}`);
    }
  }

  // Insert circular dep advice after "## Circular Dependencies"
  if (result.circularDepAdvice) {
    md = spliceAfterHeading(md, '## Circular Dependencies', result.circularDepAdvice);
  }

  return md;
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Enhance all per-module docs with AI narratives.
 * Enhances the reference.md (merged overview + API reference) with function
 * descriptions, module intros, and file summaries.
 *
 * @param {string} apiKey
 * @param {string} model
 * @param {object} analysis - Module analysis from analyzeModule()
 * @param {{ reference: string }} staticDocs
 * @returns {Promise<{ reference: string|null }>}
 */
export async function enhanceModuleDocs(apiKey, model, analysis, staticDocs) {
  const results = await Promise.allSettled([
    enhanceApi(apiKey, model, analysis, staticDocs.reference),
  ]);

  return {
    reference: results[0].status === 'fulfilled' ? results[0].value : null,
  };
}

/**
 * Enhance project-level docs with AI narratives.
 * Now only enhances architecture.md (how-it-works content is merged into architecture).
 *
 * @param {string} apiKey
 * @param {string} model
 * @param {object[]} allAnalyses
 * @param {{ architecture: string }} staticDocs
 * @returns {Promise<{ architecture: string|null }>}
 */
export async function enhanceProjectDocs(apiKey, model, allAnalyses, staticDocs) {
  const results = await Promise.allSettled([
    enhanceArchitecture(apiKey, model, allAnalyses, staticDocs.architecture, ''),
  ]);

  return {
    architecture: results[0].status === 'fulfilled' ? results[0].value : null,
  };
}
