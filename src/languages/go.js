/** Analyzes Go source code, extracting imports, functions with receivers, struct/interface types, and error patterns. */
export function analyze(source, filePath) {
  const lines = source.split('\n');
  const loc = lines.filter((l) => l.trim() && !l.trim().startsWith('//')).length;

  const exports = [];
  const imports = [];
  const functions = [];
  const classes = [];
  const errors = [];
  const envVars = [];

  // Extract environment variable references
  const envPatterns = [
    /os\.Getenv\(\s*"(\w+)"\s*\)/g,
    /os\.LookupEnv\(\s*"(\w+)"\s*\)/g,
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

  let inImportBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const ln = i + 1;
    let m;

    if (line.trim() === 'import (') { inImportBlock = true; continue; }
    if (inImportBlock && line.trim() === ')') { inImportBlock = false; continue; }
    if (inImportBlock) {
      m = line.trim().match(/(?:(\w+)\s+)?"([^"]+)"/);
      if (m) imports.push({ source: m[2], specifiers: [m[1] || m[2].split('/').pop()], line: ln });
      continue;
    }

    m = line.match(/^import\s+"([^"]+)"/);
    if (m) imports.push({ source: m[1], specifiers: [m[1].split('/').pop()], line: ln });

    m = line.match(/^func\s+(?:\((\w+)\s+\*?(\w+)\)\s+)?(\w+)\s*\(([^)]*)\)(?:\s*(.+?))?\s*\{/);
    if (!m) m = line.match(/^func\s+(?:\((\w+)\s+\*?(\w+)\)\s+)?(\w+)\s*\(([^)]*)\)/);
    if (m) {
      const name = m[3];
      const isExported = name[0] === name[0].toUpperCase() && name[0] !== name[0].toLowerCase();
      const fn = {
        name, params: m[4], line: ln, receiver: m[2] || null, isAsync: false, isExported,
        docstring: null, paramTypes: [], returnType: null, body: null, bodyTruncated: false,
        docParams: [], docReturns: null,
      };
      // Parse return type from the part after params and before {
      if (m[5]) {
        const retStr = m[5].replace(/\{$/, '').trim();
        if (retStr) fn.returnType = retStr;
      }
      extractGoDoc(lines, i, fn);
      extractGoParamTypes(fn);
      if (!skipBody) {
        extractGoBody(lines, i, fn);
      }
      functions.push(fn);
      if (isExported) exports.push({ name, kind: 'func', line: ln });
    }

    m = line.match(/^type\s+(\w+)\s+(struct|interface)/);
    if (m) {
      const isExported = m[1][0] === m[1][0].toUpperCase();
      const cls = { name: m[1], kind: m[2], extends: null, line: ln, isExported, docstring: null };
      extractGoDoc(lines, i, cls);
      classes.push(cls);
      if (isExported) exports.push({ name: m[1], kind: m[2], line: ln });
    }

    if (/\breturn\s+.*err/.test(line) || /errors\.New/.test(line) || /fmt\.Errorf/.test(line)) {
      errors.push({ type: 'error-return', line: ln });
    }
    if (/\bpanic\s*\(/.test(line)) errors.push({ type: 'panic', line: ln });
  }

  const branches = (source.match(/\b(if|else|switch|case|for|select)\b/g) || []).length;
  const complexity = loc > 500 || branches > 50 ? 'high' : loc > 150 || branches > 20 ? 'medium' : 'low';

  return { exports, imports, functions, classes, errors, envVars, loc, complexity, language: 'go' };
}

/**
 * Extract Go doc comments (// blocks) immediately before a func/type declaration.
 */
function extractGoDoc(lines, declIndex, target) {
  const commentLines = [];
  for (let j = declIndex - 1; j >= 0; j--) {
    const trimmed = lines[j].trim();
    if (trimmed.startsWith('//')) {
      commentLines.unshift(trimmed.replace(/^\/\/\s?/, ''));
    } else if (trimmed === '') {
      // Allow one blank line between comment and declaration — but in Go convention,
      // doc comments must be directly above. Stop at blanks.
      break;
    } else {
      break;
    }
  }
  if (commentLines.length === 0) return;
  target.docstring = commentLines.join(' ').trim() || null;
}

/**
 * Extract Go parameter types from params like "name string, age int"
 */
function extractGoParamTypes(fn) {
  if (!fn.params || !fn.params.trim()) return;
  const paramTypes = [];
  // Go params: "name type, name type" or "name, name2 type"
  const parts = fn.params.split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    // Could be "name type" or "name *type" or just "type" (unnamed)
    const tokens = trimmed.split(/\s+/);
    if (tokens.length >= 2) {
      const name = tokens[0];
      const type = tokens.slice(1).join(' ');
      paramTypes.push({ name, type, defaultValue: null });
    }
  }
  fn.paramTypes = paramTypes;
}

/**
 * Extract Go function body by tracking brace depth.
 */
function extractGoBody(lines, fnIndex, fn) {
  let depth = 0;
  let foundOpen = false;
  const bodyLines = [];

  for (let j = fnIndex; j < lines.length; j++) {
    const line = lines[j];
    for (const ch of line) {
      if (ch === '{') { depth++; foundOpen = true; }
      else if (ch === '}') depth--;
    }
    if (foundOpen) bodyLines.push(line);
    if (foundOpen && depth === 0) break;
  }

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

/** Supported file extension: .go */
export const extensions = ['.go'];
