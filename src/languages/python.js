/** Analyzes Python source code, extracting imports, functions, classes, decorators, docstrings, and type hints. */
export function analyze(source, filePath) {
  const lines = source.split('\n');
  const loc = lines.filter((l) => l.trim() && !l.trim().startsWith('#')).length;

  const exports = [];
  const imports = [];
  const functions = [];
  const classes = [];
  const errors = [];
  const envVars = [];

  // Extract environment variable references
  const envPatterns = [
    /os\.environ\[['"](\w+)['"]\]/g,
    /os\.environ\.get\(\s*['"](\w+)['"]/g,
    /os\.getenv\(\s*['"](\w+)['"]/g,
  ];
  const envSeen = new Set();
  for (const pattern of envPatterns) {
    let em;
    while ((em = pattern.exec(source)) !== null) {
      if (!envSeen.has(em[1])) {
        envSeen.add(em[1]);
        const offset = em.index;
        const lineNum = source.slice(0, offset).split('\n').length;
        envVars.push({ name: em[1], line: lineNum, context: lines[lineNum - 1].trim() });
      }
    }
  }

  // Skip body extraction for very large files
  const skipBody = source.length > 50000;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const ln = i + 1;

    let m;
    m = line.match(/^from\s+([\w.]+)\s+import\s+(.+)/);
    if (m) {
      const specs = m[2].split(',').map((s) => s.trim().split(/\s+as\s+/).pop().trim()).filter(Boolean);
      imports.push({ source: m[1], specifiers: specs, line: ln });
    }

    m = line.match(/^import\s+([\w.]+)(?:\s+as\s+(\w+))?/);
    if (m && !line.includes('from')) imports.push({ source: m[1], specifiers: [m[2] || m[1]], line: ln });

    m = line.match(/^(?:async\s+)?def\s+(\w+)\s*\(([^)]*)\)(?:\s*->\s*(\S+))?\s*:/);
    if (!m) m = line.match(/^(?:async\s+)?def\s+(\w+)\s*\(([^)]*)\)/);
    if (m) {
      const isPrivate = m[1].startsWith('_');
      const fn = {
        name: m[1], params: m[2], line: ln, isAsync: line.startsWith('async'), isExported: !isPrivate,
        docstring: null, paramTypes: [], returnType: m[3] ? m[3].replace(/:$/, '').trim() : null,
        body: null, bodyTruncated: false, docParams: [], docReturns: null,
      };
      extractPyDocstring(lines, i, fn);
      extractPyParamTypes(fn);
      extractPyDefaults(fn);
      if (!skipBody) {
        extractPyBody(lines, i, fn);
      }
      functions.push(fn);
      if (!isPrivate) exports.push({ name: m[1], kind: 'function', line: ln });
    }

    m = line.match(/^class\s+(\w+)(?:\(([^)]*)\))?/);
    if (m) {
      const cls = { name: m[1], extends: m[2] || null, line: ln, isExported: !m[1].startsWith('_'), docstring: null };
      extractPyDocstring(lines, i, cls);
      classes.push(cls);
      if (!m[1].startsWith('_')) exports.push({ name: m[1], kind: 'class', line: ln });
    }

    if (/\braise\s+/.test(line)) {
      const errMatch = line.match(/raise\s+(\w+)\s*\(/);
      if (errMatch) errors.push({ type: 'raise', errorClass: errMatch[1], line: ln });
    }
    if (/\bexcept\s/.test(line)) errors.push({ type: 'except', line: ln });
  }

  const branches = (source.match(/\b(if|elif|else|for|while|try|except)\b/g) || []).length;
  const complexity = loc > 500 || branches > 50 ? 'high' : loc > 150 || branches > 20 ? 'medium' : 'low';

  return { exports, imports, functions, classes, errors, envVars, loc, complexity, language: 'python' };
}

/**
 * Extract triple-quote docstring immediately after a def/class line.
 */
function extractPyDocstring(lines, defIndex, target) {
  // Look for triple quotes on the next non-blank line after def/class
  let docStart = -1;
  let quote = null;
  for (let j = defIndex + 1; j < lines.length; j++) {
    const trimmed = lines[j].trim();
    if (trimmed === '') continue;
    if (trimmed.startsWith('"""') || trimmed.startsWith("'''")) {
      quote = trimmed.startsWith('"""') ? '"""' : "'''";
      docStart = j;
      break;
    }
    break; // non-blank, non-docstring — no docstring
  }
  if (docStart === -1 || !quote) return;

  // Single-line docstring: """text"""
  const startLine = lines[docStart].trim();
  if (startLine.indexOf(quote, 3) !== -1) {
    const content = startLine.slice(3, startLine.lastIndexOf(quote)).trim();
    target.docstring = content || null;
    return;
  }

  // Multi-line docstring
  const docLines = [startLine.slice(3)]; // content after opening quotes
  let docEnd = -1;
  for (let j = docStart + 1; j < lines.length; j++) {
    const trimmed = lines[j].trim();
    if (trimmed.includes(quote)) {
      const before = trimmed.slice(0, trimmed.indexOf(quote)).trim();
      if (before) docLines.push(before);
      docEnd = j;
      break;
    }
    docLines.push(trimmed);
  }

  if (docEnd === -1) return;

  // Parse Google-style: description lines, then Args: section, then Returns: section
  const cleaned = docLines.map((l) => l.trim()).filter(Boolean);
  const descParts = [];
  const params = [];
  let inArgs = false;
  let inReturns = false;
  const returnParts = [];

  for (const cl of cleaned) {
    if (cl === 'Args:' || cl === 'Arguments:') { inArgs = true; inReturns = false; continue; }
    if (cl === 'Returns:' || cl === 'Return:') { inReturns = true; inArgs = false; continue; }
    // Any other section header (e.g. "Raises:", "Yields:") stops current section
    if (/^\w+:$/.test(cl)) { inArgs = false; inReturns = false; continue; }
    if (inArgs) {
      const pm = cl.match(/^\s*(\w+)\s*(?:\(([^)]*)\))?\s*:\s*(.*)/);
      if (pm) params.push({ name: pm[1], type: pm[2] || null, description: pm[3].trim() || null });
    } else if (inReturns) {
      returnParts.push(cl.trim());
    } else {
      descParts.push(cl);
    }
  }

  target.docstring = descParts.join(' ').trim() || null;
  if (params.length > 0) target.docParams = params;
  if (returnParts.length > 0) target.docReturns = returnParts.join(' ').trim();
}

/**
 * Extract Python type annotations from params string like "name: str, age: int"
 */
function extractPyParamTypes(fn) {
  if (!fn.params) return;
  const paramTypes = [];
  const parts = splitParams(fn.params);
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed || trimmed === 'self' || trimmed === 'cls') continue;
    // Match "name: Type" optionally with default
    const tm = trimmed.match(/^(\w+)\s*:\s*([^=]+?)(?:\s*=.*)?$/);
    if (tm) {
      paramTypes.push({ name: tm[1], type: tm[2].trim(), defaultValue: null });
    }
  }
  fn.paramTypes = paramTypes;
}

/**
 * Merge Python default parameter values into paramTypes as `defaultValue`.
 */
function extractPyDefaults(fn) {
  if (!fn.params) return;
  const parts = splitParams(fn.params);
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    // Match "name=value" or "name: type = value"
    const dm = trimmed.match(/^(\w+)(?:\s*:\s*[^=]+)?\s*=\s*(.+)$/);
    if (dm) {
      const name = dm[1];
      const defaultVal = dm[2].trim();
      // Find existing paramTypes entry and set defaultValue
      const existing = fn.paramTypes.find((p) => p.name === name);
      if (existing) {
        existing.defaultValue = defaultVal;
      } else {
        // No type annotation but has a default — add to paramTypes
        fn.paramTypes.push({ name, type: null, defaultValue: defaultVal });
      }
    }
  }
}

/**
 * Split parameter string by commas, respecting brackets.
 */
function splitParams(params) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of params) {
    if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

/**
 * Extract Python function body by tracking indentation.
 */
function extractPyBody(lines, defIndex, fn) {
  // The def line has some indentation; body lines must be indented more
  const defIndent = lines[defIndex].match(/^(\s*)/)[1].length;
  const bodyLines = [];

  for (let j = defIndex + 1; j < lines.length; j++) {
    const line = lines[j];
    // Blank lines within the body are ok
    if (line.trim() === '') { bodyLines.push(line); continue; }
    const indent = line.match(/^(\s*)/)[1].length;
    if (indent <= defIndent) break;
    bodyLines.push(line);
  }

  // Trim trailing blank lines
  while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1].trim() === '') bodyLines.pop();

  if (bodyLines.length > 0) {
    const body = bodyLines.join('\n');
    if (body.length > 2000) {
      fn.body = body.slice(0, 2000);
      fn.bodyTruncated = true;
    } else {
      fn.body = body;
    }
  }
}

/** Supported file extension: .py */
export const extensions = ['.py'];
