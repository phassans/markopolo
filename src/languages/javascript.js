/** Analyzes JavaScript/TypeScript source code, extracting ES6 imports, exports, classes, functions, JSDoc comments, and type annotations. */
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
    /process\.env\.(\w+)/g,
    /process\.env\[['"](\w+)['"]\]/g,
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

    // Imports
    let m;
    m = line.match(/^import\s+(?:(\{[^}]+\})|(\w+))(?:\s*,\s*(?:(\{[^}]+\})|(\w+)))?\s+from\s+['"]([^'"]+)['"]/);
    if (m) {
      const specifiers = [];
      if (m[1]) specifiers.push(...m[1].replace(/[{}]/g, '').split(',').map((s) => s.trim()).filter(Boolean));
      if (m[2]) specifiers.push(m[2]);
      if (m[3]) specifiers.push(...m[3].replace(/[{}]/g, '').split(',').map((s) => s.trim()).filter(Boolean));
      if (m[4]) specifiers.push(m[4]);
      imports.push({ source: m[5], specifiers, line: ln });
    }

    // import * as name from '...'
    m = line.match(/^import\s+\*\s+as\s+(\w+)\s+from\s+['"]([^'"]+)['"]/);
    if (m) imports.push({ source: m[2], specifiers: [m[1]], line: ln });

    m = line.match(/^import\s+['"]([^'"]+)['"]/);
    if (m) imports.push({ source: m[1], specifiers: [], line: ln });

    m = line.match(/(?:const|let|var)\s+(\w+)\s*=\s*require\s*\(\s*['"]([^'"]+)['"]\s*\)/);
    if (m) imports.push({ source: m[2], specifiers: [m[1]], line: ln });

    // Exports
    m = line.match(/^export\s+default\s+(function|class|const|let|var)?\s*(\w+)?/);
    if (m) exports.push({ name: m[2] || 'default', kind: m[1] || 'default', line: ln });

    m = line.match(/^export\s+(const|let|var|function|class|async\s+function|enum|type|interface)\s+(\w+)/);
    if (m) exports.push({ name: m[2], kind: m[1].replace('async ', ''), line: ln });

    m = line.match(/^export\s+\{([^}]+)\}/);
    if (m) {
      m[1].split(',').forEach((s) => {
        const name = s.trim().split(/\s+as\s+/).pop().trim();
        if (name) exports.push({ name, kind: 'named', line: ln });
      });
    }

    m = line.match(/^module\.exports\s*=\s*(\w+)?/);
    if (m) exports.push({ name: m[1] || 'module.exports', kind: 'cjs', line: ln });

    // Functions
    m = line.match(/^(?:export\s+)?(?:(async)\s+)?function\s+(\w+)\s*\(([^)]*)\)/);
    if (m) {
      const fn = {
        name: m[2], params: m[3], line: ln, isAsync: !!m[1], isExported: line.startsWith('export'),
        docstring: null, paramTypes: [], returnType: null, body: null, bodyTruncated: false,
        docParams: [], docReturns: null,
      };
      extractJSDoc(lines, i, fn);
      extractJSParamTypes(fn);
      extractJSDefaults(fn);
      extractJSReturnType(line, fn);
      if (!skipBody) {
        extractJSBody(lines, i, fn);
      }
      functions.push(fn);
    }

    m = line.match(/^(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*(?:(async)\s+)?\(?([^)=]*)\)?\s*=>/);
    if (m) {
      const fn = {
        name: m[1], params: m[3], line: ln, isAsync: !!m[2], isExported: line.startsWith('export'),
        docstring: null, paramTypes: [], returnType: null, body: null, bodyTruncated: false,
        docParams: [], docReturns: null,
      };
      extractJSDoc(lines, i, fn);
      extractJSParamTypes(fn);
      extractJSDefaults(fn);
      if (!skipBody) {
        extractJSBody(lines, i, fn);
      }
      functions.push(fn);
    }

    // Classes
    m = line.match(/^(?:export\s+)?(?:default\s+)?class\s+(\w+)(?:\s+extends\s+(\w+))?/);
    if (m) {
      const cls = { name: m[1], extends: m[2] || null, line: ln, isExported: line.startsWith('export'), docstring: null };
      extractJSDoc(lines, i, cls);
      classes.push(cls);
    }

    // Error handling
    if (/\bthrow\s+new\s+(\w+)/.test(line)) {
      const errMatch = line.match(/throw\s+new\s+(\w+)\s*\(([^)]*)\)/);
      if (errMatch) errors.push({ type: 'throw', errorClass: errMatch[1], line: ln });
    }
    if (/\bcatch\s*\(/.test(line)) errors.push({ type: 'catch', line: ln });
    if (/\.catch\s*\(/.test(line)) errors.push({ type: 'promise-catch', line: ln });
  }

  // Branches for complexity
  const branches = (source.match(/\b(if|else|switch|case|\?|&&|\|\|)\b/g) || []).length;
  const complexity = loc > 500 || branches > 50 ? 'high' : loc > 150 || branches > 20 ? 'medium' : 'low';

  return { exports, imports, functions, classes, errors, envVars, loc, complexity, language: 'javascript' };
}

/**
 * Extract JSDoc block preceding line at index `fnIndex` and attach to target.
 */
function extractJSDoc(lines, fnIndex, target) {
  // Walk backwards from the line before the function to find a JSDoc block ending with */
  let endIdx = -1;
  for (let j = fnIndex - 1; j >= 0; j--) {
    const trimmed = lines[j].trim();
    if (trimmed === '') break; // blank line breaks association
    if (trimmed.endsWith('*/')) { endIdx = j; break; }
    break; // non-blank, non-jsdoc-end — stop
  }
  if (endIdx === -1) return;

  // Find the start of the JSDoc block
  let startIdx = -1;
  for (let j = endIdx; j >= 0; j--) {
    if (lines[j].trim().startsWith('/**')) { startIdx = j; break; }
  }
  if (startIdx === -1) return;

  // Collect the JSDoc content
  const docLines = [];
  for (let j = startIdx; j <= endIdx; j++) {
    docLines.push(lines[j]);
  }

  // Parse description: lines between /** and first @tag (or */)
  const cleaned = docLines.map((l) => l.replace(/^\s*\/?\*\*?\/?/, '').replace(/\*\/\s*$/, '').trim()).filter(Boolean);
  const descParts = [];
  const params = [];
  let returns = null;

  for (const cl of cleaned) {
    if (cl.startsWith('@param')) {
      // @param {type} name - description  OR  @param name description
      const pm = cl.match(/@param\s+(?:\{([^}]*)\}\s+)?(\w+)\s*(?:-\s*)?(.*)?/);
      if (pm) params.push({ name: pm[2], type: pm[1] || null, description: (pm[3] || '').trim() || null });
    } else if (cl.startsWith('@returns') || cl.startsWith('@return')) {
      const rm = cl.match(/@returns?\s+(?:\{([^}]*)\}\s*)?(.*)/);
      returns = rm ? (rm[1] || rm[2] || '').trim() || null : null;
    } else if (!cl.startsWith('@')) {
      descParts.push(cl);
    }
  }

  target.docstring = descParts.join(' ').trim() || null;
  if (params.length > 0) target.docParams = params;
  if (returns) target.docReturns = returns;
}

/**
 * Extract TypeScript parameter types from params string like "name: string, age: number"
 */
function extractJSParamTypes(fn) {
  if (!fn.params) return;
  const paramTypes = [];
  // Split params by comma (respecting generics)
  const parts = splitParams(fn.params);
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    // Match "name: Type" or "name?: Type"
    const tm = trimmed.match(/^(\w+)\??\s*:\s*(.+)$/);
    if (tm) {
      // Strip default value if present
      const typeStr = tm[2].replace(/\s*=\s*.*$/, '').trim();
      paramTypes.push({ name: tm[1], type: typeStr, defaultValue: null });
    }
  }
  fn.paramTypes = paramTypes;
}

/**
 * Extract return type from line like "function foo(): Promise<string> {"
 */
function extractJSReturnType(line, fn) {
  // Match "): ReturnType" pattern — after closing paren, colon, then type before {
  const rm = line.match(/\)\s*:\s*([^{=]+)/);
  if (rm) {
    fn.returnType = rm[1].trim().replace(/\s*\{?\s*$/, '').trim() || null;
  }
}

/**
 * Merge default parameter values into paramTypes as `defaultValue`.
 */
function extractJSDefaults(fn) {
  if (!fn.params) return;
  const parts = splitParams(fn.params);
  for (const part of parts) {
    const trimmed = part.trim();
    // Match "name = value" or "name: type = value"
    const dm = trimmed.match(/^(\w+)(?:\??\s*:\s*[^=]+)?\s*=\s*(.+)$/);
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
 * Split parameter string by commas, respecting angle brackets and parens.
 */
function splitParams(params) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of params) {
    if (ch === '<' || ch === '(') depth++;
    else if (ch === '>' || ch === ')') depth--;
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
 * Extract function body by tracking brace depth from the function declaration line.
 */
function extractJSBody(lines, fnIndex, fn) {
  const startLine = lines[fnIndex];
  // For arrow functions without braces (single expression), body is rest of line after =>
  if (/=>\s*[^{]/.test(startLine) && !startLine.includes('{')) {
    const am = startLine.match(/=>\s*(.+)$/);
    if (am) fn.body = am[1].trim();
    return;
  }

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

/** Supported file extensions: .js, .ts, .jsx, .tsx, .mjs, .cjs, .vue, .svelte */
export const extensions = ['.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs', '.vue', '.svelte'];
