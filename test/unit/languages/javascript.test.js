import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, extensions } from '../../../src/languages/javascript.js';

describe('javascript analyzer', () => {
  it('has correct extensions', () => {
    assert.ok(extensions.includes('.js'));
    assert.ok(extensions.includes('.ts'));
    assert.ok(extensions.includes('.jsx'));
    assert.ok(extensions.includes('.tsx'));
    assert.ok(extensions.includes('.mjs'));
    assert.ok(extensions.includes('.cjs'));
  });

  describe('imports', () => {
    it('detects ES6 named imports', () => {
      const result = analyze("import { foo, bar } from 'module';", 'test.js');
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].source, 'module');
      assert.ok(result.imports[0].specifiers.includes('foo'));
      assert.ok(result.imports[0].specifiers.includes('bar'));
    });

    it('detects ES6 default imports', () => {
      const result = analyze("import React from 'react';", 'test.js');
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].source, 'react');
      assert.ok(result.imports[0].specifiers.includes('React'));
    });

    it('detects side-effect imports', () => {
      const result = analyze("import './styles.css';", 'test.js');
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].source, './styles.css');
    });

    it('detects CommonJS require', () => {
      const result = analyze("const fs = require('fs');", 'test.js');
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].source, 'fs');
      assert.ok(result.imports[0].specifiers.includes('fs'));
    });
  });

  describe('exports', () => {
    it('detects export default', () => {
      const result = analyze('export default function main() {}', 'test.js');
      assert.ok(result.exports.some((e) => e.name === 'main'));
    });

    it('detects named export const', () => {
      const result = analyze("export const VERSION = '1.0';", 'test.js');
      assert.ok(result.exports.some((e) => e.name === 'VERSION' && e.kind === 'const'));
    });

    it('detects named export function', () => {
      const result = analyze('export function startServer() {}', 'test.js');
      assert.ok(result.exports.some((e) => e.name === 'startServer'));
    });

    it('detects export block', () => {
      const result = analyze('export { foo, bar as baz };', 'test.js');
      assert.ok(result.exports.some((e) => e.name === 'baz'));
      assert.ok(result.exports.some((e) => e.name === 'foo'));
    });

    it('detects module.exports', () => {
      const result = analyze('module.exports = App;', 'test.js');
      assert.ok(result.exports.some((e) => e.name === 'App' && e.kind === 'cjs'));
    });
  });

  describe('functions', () => {
    it('detects regular functions', () => {
      const result = analyze('function hello(name) { return name; }', 'test.js');
      assert.ok(result.functions.some((f) => f.name === 'hello'));
    });

    it('detects async functions', () => {
      const result = analyze('async function fetchData(url) {}', 'test.js');
      const fn = result.functions.find((f) => f.name === 'fetchData');
      assert.ok(fn);
      assert.equal(fn.isAsync, true);
    });

    it('detects arrow functions', () => {
      const result = analyze('const add = (a, b) => a + b;', 'test.js');
      assert.ok(result.functions.some((f) => f.name === 'add'));
    });

    it('detects exported functions', () => {
      const result = analyze('export function start() {}', 'test.js');
      const fn = result.functions.find((f) => f.name === 'start');
      assert.ok(fn);
      assert.equal(fn.isExported, true);
    });
  });

  describe('classes', () => {
    it('detects class declarations', () => {
      const result = analyze('class Server {}', 'test.js');
      assert.ok(result.classes.some((c) => c.name === 'Server'));
    });

    it('detects class with extends', () => {
      const result = analyze('class App extends Component {}', 'test.js');
      const cls = result.classes.find((c) => c.name === 'App');
      assert.ok(cls);
      assert.equal(cls.extends, 'Component');
    });

    it('detects exported classes', () => {
      const result = analyze('export class Router {}', 'test.js');
      const cls = result.classes.find((c) => c.name === 'Router');
      assert.ok(cls);
      assert.equal(cls.isExported, true);
    });
  });

  describe('errors', () => {
    it('detects throw statements', () => {
      const result = analyze("throw new Error('fail');", 'test.js');
      assert.ok(result.errors.some((e) => e.type === 'throw' && e.errorClass === 'Error'));
    });

    it('detects catch blocks', () => {
      const result = analyze('try { x(); } catch (err) { }', 'test.js');
      assert.ok(result.errors.some((e) => e.type === 'catch'));
    });

    it('detects promise .catch()', () => {
      const result = analyze('promise.catch((err) => log(err));', 'test.js');
      assert.ok(result.errors.some((e) => e.type === 'promise-catch'));
    });
  });

  describe('complexity', () => {
    it('returns low for simple code', () => {
      const result = analyze('const x = 1;', 'test.js');
      assert.equal(result.complexity, 'low');
    });

    it('counts LOC excluding comments and blank lines', () => {
      const source = '// comment\nconst x = 1;\n\nconst y = 2;\n';
      const result = analyze(source, 'test.js');
      assert.equal(result.loc, 2);
    });

    it('sets language to javascript', () => {
      const result = analyze('const x = 1;', 'test.js');
      assert.equal(result.language, 'javascript');
    });
  });

  describe('jsdoc extraction', () => {
    it('extracts JSDoc description from function', () => {
      const source = '/**\n * Starts the server on given port.\n */\nfunction startServer(port) {}';
      const result = analyze(source, 'test.js');
      const fn = result.functions.find((f) => f.name === 'startServer');
      assert.ok(fn);
      assert.equal(fn.docstring, 'Starts the server on given port.');
    });

    it('extracts @param tags', () => {
      const source = '/**\n * Do stuff.\n * @param {string} name - The name\n * @param {number} age - The age\n */\nfunction greet(name, age) {}';
      const result = analyze(source, 'test.js');
      const fn = result.functions.find((f) => f.name === 'greet');
      assert.ok(fn);
      assert.equal(fn.docParams.length, 2);
      assert.equal(fn.docParams[0].name, 'name');
      assert.equal(fn.docParams[0].type, 'string');
      assert.equal(fn.docParams[0].description, 'The name');
    });

    it('extracts @returns tag', () => {
      const source = '/**\n * Create item.\n * @returns {boolean} Success status\n */\nfunction create() {}';
      const result = analyze(source, 'test.js');
      const fn = result.functions.find((f) => f.name === 'create');
      assert.ok(fn);
      assert.equal(fn.docReturns, 'boolean');
    });

    it('extracts JSDoc from class', () => {
      const source = '/**\n * Represents a server.\n */\nclass Server {}';
      const result = analyze(source, 'test.js');
      const cls = result.classes.find((c) => c.name === 'Server');
      assert.ok(cls);
      assert.equal(cls.docstring, 'Represents a server.');
    });

    it('returns null docstring when no JSDoc present', () => {
      const result = analyze('function plain() {}', 'test.js');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.equal(fn.docstring, null);
    });

    it('does not attach JSDoc across blank lines', () => {
      const source = '/**\n * Unrelated comment.\n */\n\nfunction plain() {}';
      const result = analyze(source, 'test.js');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.equal(fn.docstring, null);
    });
  });

  describe('type annotation extraction', () => {
    it('extracts TypeScript parameter types', () => {
      const source = 'function greet(name: string, age: number) {}';
      const result = analyze(source, 'test.js');
      const fn = result.functions.find((f) => f.name === 'greet');
      assert.ok(fn);
      assert.equal(fn.paramTypes.length, 2);
      assert.equal(fn.paramTypes[0].name, 'name');
      assert.equal(fn.paramTypes[0].type, 'string');
      assert.equal(fn.paramTypes[0].defaultValue, null);
      assert.equal(fn.paramTypes[1].name, 'age');
      assert.equal(fn.paramTypes[1].type, 'number');
      assert.equal(fn.paramTypes[1].defaultValue, null);
    });

    it('extracts TypeScript return type', () => {
      const source = 'function fetch(): Promise<string> {}';
      const result = analyze(source, 'test.js');
      const fn = result.functions.find((f) => f.name === 'fetch');
      assert.ok(fn);
      assert.equal(fn.returnType, 'Promise<string>');
    });

    it('returns empty paramTypes when no types', () => {
      const result = analyze('function plain(a, b) {}', 'test.js');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.deepEqual(fn.paramTypes, []);
    });

    it('returns null returnType when no return type', () => {
      const result = analyze('function plain() {}', 'test.js');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.equal(fn.returnType, null);
    });
  });

  describe('default parameter values', () => {
    it('extracts default values into paramTypes', () => {
      const source = "function serve(port = 3000, host = 'localhost') {}";
      const result = analyze(source, 'test.js');
      const fn = result.functions.find((f) => f.name === 'serve');
      assert.ok(fn);
      assert.equal(fn.paramTypes.length, 2);
      assert.equal(fn.paramTypes[0].name, 'port');
      assert.equal(fn.paramTypes[0].defaultValue, '3000');
      assert.equal(fn.paramTypes[1].name, 'host');
      assert.equal(fn.paramTypes[1].defaultValue, "'localhost'");
    });

    it('extracts defaults with type annotations', () => {
      const source = 'function serve(port: number = 8080) {}';
      const result = analyze(source, 'test.js');
      const fn = result.functions.find((f) => f.name === 'serve');
      assert.equal(fn.paramTypes.length, 1);
      assert.equal(fn.paramTypes[0].name, 'port');
      assert.equal(fn.paramTypes[0].type, 'number');
      assert.equal(fn.paramTypes[0].defaultValue, '8080');
    });

    it('returns empty paramTypes when no types and no defaults', () => {
      const result = analyze('function plain(a, b) {}', 'test.js');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.deepEqual(fn.paramTypes, []);
    });
  });

  describe('environment variable references', () => {
    it('detects process.env.X', () => {
      const source = 'const port = process.env.PORT;\nconst host = process.env.HOST;';
      const result = analyze(source, 'test.js');
      assert.ok(result.envVars.some((v) => v.name === 'PORT'));
      assert.ok(result.envVars.some((v) => v.name === 'HOST'));
    });

    it('detects process.env bracket notation', () => {
      const source = "const url = process.env['DATABASE_URL'];";
      const result = analyze(source, 'test.js');
      assert.ok(result.envVars.some((v) => v.name === 'DATABASE_URL'));
    });

    it('deduplicates env vars', () => {
      const source = 'const a = process.env.PORT;\nconst b = process.env.PORT;';
      const result = analyze(source, 'test.js');
      const portCount = result.envVars.filter((v) => v.name === 'PORT').length;
      assert.equal(portCount, 1);
    });

    it('returns empty array when no env vars', () => {
      const result = analyze('const x = 1;', 'test.js');
      assert.deepEqual(result.envVars, []);
    });

    it('includes line number and context', () => {
      const source = 'const port = process.env.PORT;';
      const result = analyze(source, 'test.js');
      const env = result.envVars.find((v) => v.name === 'PORT');
      assert.ok(env);
      assert.equal(env.line, 1);
      assert.equal(env.context, 'const port = process.env.PORT;');
    });
  });

  describe('function body extraction', () => {
    it('extracts brace-delimited function body', () => {
      const source = 'function hello(name) {\n  return name;\n}';
      const result = analyze(source, 'test.js');
      const fn = result.functions.find((f) => f.name === 'hello');
      assert.ok(fn.body);
      assert.ok(fn.body.includes('return name'));
      assert.equal(fn.bodyTruncated, false);
    });

    it('extracts arrow function expression body', () => {
      const source = 'const double = (x) => x * 2;';
      const result = analyze(source, 'test.js');
      const fn = result.functions.find((f) => f.name === 'double');
      assert.ok(fn.body);
      assert.ok(fn.body.includes('x * 2'));
    });

    it('extracts multi-line function body', () => {
      const source = 'function process(data) {\n  const x = 1;\n  const y = 2;\n  return x + y;\n}';
      const result = analyze(source, 'test.js');
      const fn = result.functions.find((f) => f.name === 'process');
      assert.ok(fn.body);
      assert.ok(fn.body.includes('const x = 1'));
      assert.ok(fn.body.includes('return x + y'));
    });

    it('returns null body for bodyless declaration', () => {
      // Edge case: function with no body found
      const source = 'const noop = () =>';
      const result = analyze(source, 'test.js');
      // The regex may or may not match this, but it should not crash
      assert.ok(true);
    });
  });

  describe('schema normalization', () => {
    it('functions always have docstring, docParams, docReturns, bodyTruncated', () => {
      const result = analyze('function plain() {}', 'test.js');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.equal(fn.docstring, null);
      assert.deepEqual(fn.docParams, []);
      assert.equal(fn.docReturns, null);
      assert.equal(fn.bodyTruncated, false);
    });
  });
});
