/**
 * Extracts a structural summary of source code using static analysis results.
 * Replaces blind source.slice(0, N) truncation with targeted extraction of
 * imports, exported function signatures, JSDoc comments, and key patterns.
 */

/**
 * Extract a semantically meaningful summary of source code within a character budget.
 *
 * Uses the static analysis result (functions, exports, classes, imports) to pick out
 * the most important parts of the source rather than just taking the first N characters.
 *
 * @param {string} source - Full source code
 * @param {object} analysisResult - Analysis from a language analyzer (has functions, exports, classes, imports, etc.)
 * @param {number} [maxChars=2000] - Maximum characters in the output
 * @returns {string} Extracted summary of the source
 */
export function extractSourceSummary(source, analysisResult, maxChars = 2000) {
  if (!source) return '';

  // If the source fits within budget, return it whole
  if (source.length <= maxChars) return source;

  // If no analysis data, fall back to simple truncation
  if (!analysisResult || (!analysisResult.functions?.length && !analysisResult.classes?.length && !analysisResult.exports?.length)) {
    return source.slice(0, maxChars);
  }

  const lines = source.split('\n');
  const sections = [];

  // 1. Extract imports (first block of import/require lines)
  const importLines = extractImportBlock(lines);
  if (importLines) {
    sections.push(importLines);
  }

  // 2. Extract exported function/class signatures with their JSDoc comments
  const exportedNames = new Set((analysisResult.exports || []).map((e) => e.name));

  // Collect classes first (they often contain the most important structure)
  for (const cls of (analysisResult.classes || [])) {
    if (!cls.isExported && !exportedNames.has(cls.name)) continue;
    const block = extractSignatureBlock(lines, cls.line - 1, { isClass: true });
    if (block) sections.push(block);
  }

  // Collect exported functions with JSDoc
  for (const fn of (analysisResult.functions || [])) {
    if (!fn.isExported && !exportedNames.has(fn.name)) continue;
    const block = extractSignatureBlock(lines, fn.line - 1, { isClass: false });
    if (block) sections.push(block);
  }

  // 3. Extract route definitions and other structural patterns
  const routeLines = extractRouteDefinitions(lines);
  if (routeLines) {
    sections.push(routeLines);
  }

  // 4. If we have room, add non-exported but significant functions (with JSDoc)
  for (const fn of (analysisResult.functions || [])) {
    if (fn.isExported || exportedNames.has(fn.name)) continue;
    if (!fn.docstring) continue; // only include non-exported if they have docs
    const block = extractSignatureBlock(lines, fn.line - 1, { isClass: false });
    if (block) sections.push(block);
  }

  // Assemble within budget
  return assembleSections(sections, maxChars);
}

/**
 * Extract the import block from the top of the file.
 * Includes all contiguous import/require lines (and blank lines between them).
 */
function extractImportBlock(lines) {
  const importLines = [];
  let foundImport = false;
  let blankStreak = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();

    if (trimmed.startsWith('import ') || trimmed.startsWith('const ') && trimmed.includes('require(') ||
        trimmed.startsWith('from ') || trimmed.startsWith('} from ')) {
      foundImport = true;
      blankStreak = 0;
      importLines.push(lines[i]);
    } else if (foundImport && trimmed === '') {
      blankStreak++;
      if (blankStreak > 1) break; // Two blank lines ends the import block
      importLines.push(lines[i]);
    } else if (foundImport && !trimmed.startsWith('//') && !trimmed.startsWith('*') && !trimmed.startsWith('/*')) {
      break;
    } else if (!foundImport && (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*') || trimmed.startsWith("'use") || trimmed.startsWith('"use'))) {
      // Skip leading comments, blank lines, 'use strict' before imports
      importLines.push(lines[i]);
    } else if (foundImport) {
      // Could be a multi-line import continuation
      if (trimmed.startsWith('{') || trimmed.endsWith(',') || trimmed.endsWith('from')) {
        importLines.push(lines[i]);
      } else {
        break;
      }
    } else {
      break;
    }
  }

  // Trim trailing blank lines
  while (importLines.length > 0 && importLines[importLines.length - 1].trim() === '') {
    importLines.pop();
  }

  return importLines.length > 0 ? importLines.join('\n') : null;
}

/**
 * Extract a function/class signature block: the JSDoc comment above it plus
 * the signature line(s) and first few lines of body (up to the first block-level statement).
 */
function extractSignatureBlock(lines, lineIndex, { isClass = false } = {}) {
  if (lineIndex < 0 || lineIndex >= lines.length) return null;

  const result = [];

  // Walk backwards to find JSDoc block
  let jsdocStart = lineIndex;
  for (let j = lineIndex - 1; j >= 0; j--) {
    const trimmed = lines[j].trim();
    if (trimmed === '') {
      // Allow one blank line between JSDoc and function
      if (j > 0 && lines[j - 1].trim().endsWith('*/')) {
        continue;
      }
      break;
    }
    if (trimmed.startsWith('/**') || trimmed.startsWith('*') || trimmed.endsWith('*/') || trimmed.startsWith('//')) {
      jsdocStart = j;
    } else {
      break;
    }
  }

  // Add JSDoc + any decorators
  for (let j = jsdocStart; j < lineIndex; j++) {
    result.push(lines[j]);
  }

  // Add the signature line
  result.push(lines[lineIndex]);

  // For classes, grab method signatures (a few lines showing the class structure)
  if (isClass) {
    const classBody = extractClassSkeleton(lines, lineIndex);
    if (classBody) result.push(classBody);
  } else {
    // For functions, add just the opening brace context (first 2-3 body lines max)
    // This shows the function shape without dumping the whole body
    let depth = 0;
    let foundOpen = false;
    for (let j = lineIndex; j < Math.min(lineIndex + 4, lines.length); j++) {
      if (j === lineIndex) {
        // Already added the signature line
        for (const ch of lines[j]) {
          if (ch === '{') { depth++; foundOpen = true; }
          else if (ch === '}') depth--;
        }
        continue;
      }
      if (foundOpen && depth > 0) {
        result.push(lines[j]);
      }
      for (const ch of lines[j]) {
        if (ch === '{') { depth++; foundOpen = true; }
        else if (ch === '}') depth--;
      }
      if (foundOpen && depth === 0) break;
    }
  }

  return result.join('\n');
}

/**
 * Extract a skeleton of a class: constructor signature and method signatures.
 */
function extractClassSkeleton(lines, classLineIndex) {
  let depth = 0;
  let foundOpen = false;
  const methodLines = [];

  for (let j = classLineIndex; j < lines.length; j++) {
    for (const ch of lines[j]) {
      if (ch === '{') { depth++; foundOpen = true; }
      else if (ch === '}') depth--;
    }

    if (j > classLineIndex && foundOpen) {
      const trimmed = lines[j].trim();
      // Capture method signatures, constructor, getters/setters
      if (/^(async\s+)?(constructor|get\s+|set\s+|\w+)\s*\(/.test(trimmed) ||
          /^(static\s+)?(async\s+)?\w+\s*\(/.test(trimmed)) {
        // Include JSDoc above the method if present
        if (j > 0 && lines[j - 1].trim().endsWith('*/')) {
          let docStart = j - 1;
          for (let k = j - 1; k >= classLineIndex + 1; k--) {
            if (lines[k].trim().startsWith('/**')) { docStart = k; break; }
          }
          for (let k = docStart; k < j; k++) {
            methodLines.push(lines[k]);
          }
        }
        methodLines.push(lines[j]);
      }
    }

    if (foundOpen && depth === 0) {
      methodLines.push('}');
      break;
    }
  }

  return methodLines.length > 0 ? methodLines.join('\n') : null;
}

/**
 * Extract route definitions (Express-style app.get/post/put/delete/use patterns).
 */
function extractRouteDefinitions(lines) {
  const routePattern = /\b(?:app|router|server)\.(get|post|put|patch|delete|use|all)\s*\(\s*['"\/]/;
  const routeLines = [];

  for (let i = 0; i < lines.length; i++) {
    if (routePattern.test(lines[i])) {
      // Include a comment line above if present
      if (i > 0 && lines[i - 1].trim().startsWith('//')) {
        routeLines.push(lines[i - 1]);
      }
      routeLines.push(lines[i]);
    }
  }

  if (routeLines.length === 0) return null;
  return '// Route definitions:\n' + routeLines.join('\n');
}

/**
 * Assemble extracted sections within a character budget.
 * Prioritizes earlier sections (imports first, then exported functions, then the rest).
 */
function assembleSections(sections, maxChars) {
  const parts = [];
  let totalLen = 0;
  const separator = '\n\n// ...\n\n';
  const sepLen = separator.length;

  for (const section of sections) {
    const needed = section.length + (parts.length > 0 ? sepLen : 0);
    if (totalLen + needed > maxChars) {
      // Try to fit a truncated version of this section
      const remaining = maxChars - totalLen - (parts.length > 0 ? sepLen : 0);
      if (remaining > 100) {
        // Truncate at last complete line within budget
        const truncated = truncateAtLine(section, remaining);
        if (truncated) {
          parts.push(truncated);
        }
      }
      break;
    }
    parts.push(section);
    totalLen += needed;
  }

  return parts.join(separator);
}

/**
 * Truncate text at the last complete line within maxLen characters.
 */
function truncateAtLine(text, maxLen) {
  if (text.length <= maxLen) return text;
  const truncated = text.slice(0, maxLen);
  const lastNewline = truncated.lastIndexOf('\n');
  if (lastNewline > 0) {
    return truncated.slice(0, lastNewline);
  }
  return truncated;
}
