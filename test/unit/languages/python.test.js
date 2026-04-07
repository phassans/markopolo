import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, extensions } from '../../../src/languages/python.js';

describe('python analyzer', () => {
  it('has correct extensions', () => {
    assert.deepEqual(extensions, ['.py']);
  });

  describe('imports', () => {
    it('detects from-import statements', () => {
      const result = analyze('from flask import Flask, request', 'test.py');
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].source, 'flask');
      assert.ok(result.imports[0].specifiers.includes('Flask'));
      assert.ok(result.imports[0].specifiers.includes('request'));
    });

    it('detects plain import statements', () => {
      const result = analyze('import os', 'test.py');
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].source, 'os');
    });

    it('detects import with alias', () => {
      const result = analyze('import json as j', 'test.py');
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].source, 'json');
    });
  });

  describe('functions', () => {
    it('detects regular functions', () => {
      const result = analyze('def hello(name):\n    return name', 'test.py');
      assert.ok(result.functions.some((f) => f.name === 'hello'));
    });

    it('detects async functions', () => {
      const result = analyze('async def fetch(url):\n    pass', 'test.py');
      const fn = result.functions.find((f) => f.name === 'fetch');
      assert.ok(fn);
      assert.equal(fn.isAsync, true);
    });

    it('marks private functions as not exported', () => {
      const result = analyze('def _helper():\n    pass', 'test.py');
      const fn = result.functions.find((f) => f.name === '_helper');
      assert.ok(fn);
      assert.equal(fn.isExported, false);
    });

    it('exports public functions', () => {
      const result = analyze('def public_func():\n    pass', 'test.py');
      assert.ok(result.exports.some((e) => e.name === 'public_func'));
    });

    it('does not export private functions', () => {
      const result = analyze('def _private():\n    pass', 'test.py');
      assert.ok(!result.exports.some((e) => e.name === '_private'));
    });
  });

  describe('classes', () => {
    it('detects class declarations', () => {
      const result = analyze('class Server:\n    pass', 'test.py');
      assert.ok(result.classes.some((c) => c.name === 'Server'));
    });

    it('detects class with base class', () => {
      const result = analyze('class App(Flask):\n    pass', 'test.py');
      const cls = result.classes.find((c) => c.name === 'App');
      assert.ok(cls);
      assert.equal(cls.extends, 'Flask');
    });

    it('marks private classes as not exported', () => {
      const result = analyze('class _Internal:\n    pass', 'test.py');
      const cls = result.classes.find((c) => c.name === '_Internal');
      assert.ok(cls);
      assert.equal(cls.isExported, false);
    });
  });

  describe('errors', () => {
    it('detects raise statements', () => {
      const result = analyze('raise ValueError("bad")', 'test.py');
      assert.ok(result.errors.some((e) => e.type === 'raise' && e.errorClass === 'ValueError'));
    });

    it('detects except blocks', () => {
      const result = analyze('except ValueError as e:', 'test.py');
      assert.ok(result.errors.some((e) => e.type === 'except'));
    });
  });

  describe('complexity', () => {
    it('returns low for simple code', () => {
      const result = analyze('x = 1', 'test.py');
      assert.equal(result.complexity, 'low');
    });

    it('counts LOC excluding comments and blank lines', () => {
      const source = '# comment\nx = 1\n\ny = 2\n';
      const result = analyze(source, 'test.py');
      assert.equal(result.loc, 2);
    });

    it('sets language to python', () => {
      const result = analyze('x = 1', 'test.py');
      assert.equal(result.language, 'python');
    });
  });

  describe('docstring extraction', () => {
    it('extracts single-line docstring from function', () => {
      const source = 'def hello(name):\n    """Say hello to someone."""\n    return name';
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'hello');
      assert.ok(fn);
      assert.equal(fn.docstring, 'Say hello to someone.');
    });

    it('extracts multi-line docstring', () => {
      const source = 'def hello(name):\n    """\n    Say hello.\n    This is great.\n    """\n    return name';
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'hello');
      assert.ok(fn);
      assert.ok(fn.docstring.includes('Say hello.'));
    });

    it('extracts Google-style Args from docstring', () => {
      const source = 'def greet(name, age):\n    """Greet someone.\n\n    Args:\n        name (str): The name\n        age (int): The age\n    """\n    pass';
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'greet');
      assert.ok(fn);
      assert.equal(fn.docParams.length, 2);
      assert.equal(fn.docParams[0].name, 'name');
      assert.equal(fn.docParams[0].type, 'str');
      assert.equal(fn.docParams[0].description, 'The name');
    });

    it('extracts Google-style Returns from docstring', () => {
      const source = 'def greet(name):\n    """Greet someone.\n\n    Returns:\n        A greeting string.\n    """\n    pass';
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'greet');
      assert.ok(fn);
      assert.equal(fn.docReturns, 'A greeting string.');
    });

    it('extracts docstring from class', () => {
      const source = 'class Server:\n    """A web server."""\n    pass';
      const result = analyze(source, 'test.py');
      const cls = result.classes.find((c) => c.name === 'Server');
      assert.ok(cls);
      assert.equal(cls.docstring, 'A web server.');
    });

    it('returns null docstring when no docstring present', () => {
      const result = analyze('def plain():\n    pass', 'test.py');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.equal(fn.docstring, null);
    });

    it('handles single-quote docstrings', () => {
      const source = "def hello():\n    '''Say hello.'''\n    pass";
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'hello');
      assert.equal(fn.docstring, 'Say hello.');
    });
  });

  describe('type annotation extraction', () => {
    it('extracts parameter type hints', () => {
      const source = 'def greet(name: str, age: int):\n    pass';
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'greet');
      assert.ok(fn);
      assert.equal(fn.paramTypes.length, 2);
      assert.equal(fn.paramTypes[0].name, 'name');
      assert.equal(fn.paramTypes[0].type, 'str');
      assert.equal(fn.paramTypes[0].defaultValue, null);
      assert.equal(fn.paramTypes[1].name, 'age');
      assert.equal(fn.paramTypes[1].type, 'int');
      assert.equal(fn.paramTypes[1].defaultValue, null);
    });

    it('extracts return type hint', () => {
      const source = 'def fetch() -> str:\n    pass';
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'fetch');
      assert.ok(fn);
      assert.equal(fn.returnType, 'str');
    });

    it('returns empty paramTypes when no annotations', () => {
      const result = analyze('def plain(a, b):\n    pass', 'test.py');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.deepEqual(fn.paramTypes, []);
    });

    it('returns null returnType when no return annotation', () => {
      const result = analyze('def plain():\n    pass', 'test.py');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.equal(fn.returnType, null);
    });

    it('skips self parameter', () => {
      const source = 'def method(self, name: str):\n    pass';
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'method');
      assert.equal(fn.paramTypes.length, 1);
      assert.equal(fn.paramTypes[0].name, 'name');
    });
  });

  describe('default parameter values', () => {
    it('extracts default values into paramTypes', () => {
      const source = "def serve(port=3000, host='localhost'):\n    pass";
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'serve');
      assert.ok(fn);
      assert.equal(fn.paramTypes.length, 2);
      assert.equal(fn.paramTypes[0].name, 'port');
      assert.equal(fn.paramTypes[0].defaultValue, '3000');
      assert.equal(fn.paramTypes[1].name, 'host');
      assert.equal(fn.paramTypes[1].defaultValue, "'localhost'");
    });

    it('extracts defaults with type annotations', () => {
      const source = 'def serve(port: int = 8080):\n    pass';
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'serve');
      assert.equal(fn.paramTypes.length, 1);
      assert.equal(fn.paramTypes[0].name, 'port');
      assert.equal(fn.paramTypes[0].type, 'int');
      assert.equal(fn.paramTypes[0].defaultValue, '8080');
    });

    it('returns empty paramTypes when no types and no defaults', () => {
      const result = analyze('def plain(a, b):\n    pass', 'test.py');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.deepEqual(fn.paramTypes, []);
    });
  });

  describe('environment variable references', () => {
    it('detects os.environ bracket access', () => {
      const source = "port = os.environ['PORT']";
      const result = analyze(source, 'test.py');
      assert.ok(result.envVars.some((v) => v.name === 'PORT'));
    });

    it('detects os.environ.get()', () => {
      const source = "port = os.environ.get('PORT', 8080)";
      const result = analyze(source, 'test.py');
      assert.ok(result.envVars.some((v) => v.name === 'PORT'));
    });

    it('detects os.getenv()', () => {
      const source = "db = os.getenv('DATABASE_URL')";
      const result = analyze(source, 'test.py');
      assert.ok(result.envVars.some((v) => v.name === 'DATABASE_URL'));
    });

    it('deduplicates env vars', () => {
      const source = "a = os.getenv('PORT')\nb = os.environ['PORT']";
      const result = analyze(source, 'test.py');
      const portCount = result.envVars.filter((v) => v.name === 'PORT').length;
      assert.equal(portCount, 1);
    });

    it('returns empty array when no env vars', () => {
      const result = analyze('x = 1', 'test.py');
      assert.deepEqual(result.envVars, []);
    });

    it('includes line number and context', () => {
      const source = "port = os.environ['PORT']";
      const result = analyze(source, 'test.py');
      const env = result.envVars.find((v) => v.name === 'PORT');
      assert.ok(env);
      assert.equal(env.line, 1);
      assert.equal(env.context, "port = os.environ['PORT']");
    });
  });

  describe('function body extraction', () => {
    it('extracts indented function body', () => {
      const source = 'def hello(name):\n    x = 1\n    return x';
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'hello');
      assert.ok(fn.body);
      assert.ok(fn.body.includes('x = 1'));
      assert.ok(fn.body.includes('return x'));
      assert.equal(fn.bodyTruncated, false);
    });

    it('stops at dedent', () => {
      const source = 'def first():\n    return 1\n\ndef second():\n    return 2';
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'first');
      assert.ok(fn.body);
      assert.ok(!fn.body.includes('return 2'));
    });

    it('returns null body when no body lines', () => {
      // Top-level def with nothing after — edge case
      const source = 'def empty():';
      const result = analyze(source, 'test.py');
      const fn = result.functions.find((f) => f.name === 'empty');
      assert.equal(fn.body, null);
    });
  });

  describe('schema normalization', () => {
    it('functions always have docstring, docParams, docReturns, bodyTruncated', () => {
      const result = analyze('def plain():\n    pass', 'test.py');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.equal(fn.docstring, null);
      assert.deepEqual(fn.docParams, []);
      assert.equal(fn.docReturns, null);
      assert.equal(fn.bodyTruncated, false);
    });
  });
});
