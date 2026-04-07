import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, extensions } from '../../../src/languages/go.js';

describe('go analyzer', () => {
  it('has correct extensions', () => {
    assert.deepEqual(extensions, ['.go']);
  });

  describe('imports', () => {
    it('detects import blocks', () => {
      const source = 'import (\n\t"fmt"\n\t"net/http"\n)';
      const result = analyze(source, 'test.go');
      assert.equal(result.imports.length, 2);
      assert.ok(result.imports.some((i) => i.source === 'fmt'));
      assert.ok(result.imports.some((i) => i.source === 'net/http'));
    });

    it('detects single-line imports', () => {
      const result = analyze('import "os"', 'test.go');
      assert.equal(result.imports.length, 1);
      assert.equal(result.imports[0].source, 'os');
    });

    it('detects aliased imports', () => {
      const source = 'import (\n\tpb "google.golang.org/protobuf"\n)';
      const result = analyze(source, 'test.go');
      assert.equal(result.imports.length, 1);
      assert.ok(result.imports[0].specifiers.includes('pb'));
    });
  });

  describe('functions', () => {
    it('detects exported functions (capitalized)', () => {
      const result = analyze('func NewServer(port int) *Server {\n}', 'test.go');
      const fn = result.functions.find((f) => f.name === 'NewServer');
      assert.ok(fn);
      assert.equal(fn.isExported, true);
    });

    it('detects unexported functions (lowercase)', () => {
      const result = analyze('func helper() {\n}', 'test.go');
      const fn = result.functions.find((f) => f.name === 'helper');
      assert.ok(fn);
      assert.equal(fn.isExported, false);
    });

    it('detects methods with receivers', () => {
      const result = analyze('func (s *Server) Start() error {\n}', 'test.go');
      const fn = result.functions.find((f) => f.name === 'Start');
      assert.ok(fn);
      assert.equal(fn.receiver, 'Server');
    });

    it('exports only capitalized functions', () => {
      const source = 'func Exported() {}\nfunc internal() {}';
      const result = analyze(source, 'test.go');
      assert.ok(result.exports.some((e) => e.name === 'Exported'));
      assert.ok(!result.exports.some((e) => e.name === 'internal'));
    });

    it('has isAsync set to false', () => {
      const result = analyze('func helper() {\n}', 'test.go');
      const fn = result.functions.find((f) => f.name === 'helper');
      assert.equal(fn.isAsync, false);
    });
  });

  describe('types', () => {
    it('detects struct types', () => {
      const result = analyze('type Server struct {\n\tPort int\n}', 'test.go');
      assert.ok(result.classes.some((c) => c.name === 'Server' && c.kind === 'struct'));
    });

    it('detects interface types', () => {
      const result = analyze('type Handler interface {\n\tHandle()\n}', 'test.go');
      assert.ok(result.classes.some((c) => c.name === 'Handler' && c.kind === 'interface'));
    });

    it('exports capitalized types', () => {
      const result = analyze('type Server struct {}', 'test.go');
      assert.ok(result.exports.some((e) => e.name === 'Server'));
    });

    it('does not export lowercase types', () => {
      const result = analyze('type internal struct {}', 'test.go');
      assert.ok(!result.exports.some((e) => e.name === 'internal'));
    });

    it('has extends: null on types', () => {
      const result = analyze('type Server struct {}', 'test.go');
      const cls = result.classes.find((c) => c.name === 'Server');
      assert.equal(cls.extends, null);
    });
  });

  describe('errors', () => {
    it('detects error returns', () => {
      const result = analyze('return err', 'test.go');
      assert.ok(result.errors.some((e) => e.type === 'error-return'));
    });

    it('detects errors.New', () => {
      const result = analyze('errors.New("fail")', 'test.go');
      assert.ok(result.errors.some((e) => e.type === 'error-return'));
    });

    it('detects fmt.Errorf', () => {
      const result = analyze('fmt.Errorf("fail: %v", err)', 'test.go');
      assert.ok(result.errors.some((e) => e.type === 'error-return'));
    });

    it('detects panic', () => {
      const result = analyze('panic("crash")', 'test.go');
      assert.ok(result.errors.some((e) => e.type === 'panic'));
    });
  });

  describe('complexity', () => {
    it('returns low for simple code', () => {
      const result = analyze('var x = 1', 'test.go');
      assert.equal(result.complexity, 'low');
    });

    it('sets language to go', () => {
      const result = analyze('package main', 'test.go');
      assert.equal(result.language, 'go');
    });
  });

  describe('doc comment extraction', () => {
    it('extracts single-line doc comment', () => {
      const source = '// NewServer creates a new server.\nfunc NewServer(port int) *Server {\n}';
      const result = analyze(source, 'test.go');
      const fn = result.functions.find((f) => f.name === 'NewServer');
      assert.ok(fn);
      assert.equal(fn.docstring, 'NewServer creates a new server.');
    });

    it('extracts multi-line doc comment', () => {
      const source = '// NewServer creates a new server.\n// It accepts a port number.\nfunc NewServer(port int) *Server {\n}';
      const result = analyze(source, 'test.go');
      const fn = result.functions.find((f) => f.name === 'NewServer');
      assert.ok(fn);
      assert.ok(fn.docstring.includes('NewServer creates a new server.'));
      assert.ok(fn.docstring.includes('It accepts a port number.'));
    });

    it('extracts doc comment from type', () => {
      const source = '// Server represents a web server.\ntype Server struct {\n}';
      const result = analyze(source, 'test.go');
      const cls = result.classes.find((c) => c.name === 'Server');
      assert.ok(cls);
      assert.equal(cls.docstring, 'Server represents a web server.');
    });

    it('returns null docstring when no comment', () => {
      const result = analyze('func plain() {\n}', 'test.go');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.equal(fn.docstring, null);
    });

    it('ignores comments separated by blank line', () => {
      const source = '// This is unrelated.\n\nfunc plain() {\n}';
      const result = analyze(source, 'test.go');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.equal(fn.docstring, null);
    });
  });

  describe('type annotation extraction', () => {
    it('extracts parameter types', () => {
      const source = 'func NewServer(port int, host string) *Server {\n}';
      const result = analyze(source, 'test.go');
      const fn = result.functions.find((f) => f.name === 'NewServer');
      assert.ok(fn);
      assert.equal(fn.paramTypes.length, 2);
      assert.equal(fn.paramTypes[0].name, 'port');
      assert.equal(fn.paramTypes[0].type, 'int');
      assert.equal(fn.paramTypes[0].defaultValue, null);
      assert.equal(fn.paramTypes[1].name, 'host');
      assert.equal(fn.paramTypes[1].type, 'string');
      assert.equal(fn.paramTypes[1].defaultValue, null);
    });

    it('extracts return type', () => {
      const source = 'func Start() error {\n}';
      const result = analyze(source, 'test.go');
      const fn = result.functions.find((f) => f.name === 'Start');
      assert.ok(fn);
      assert.equal(fn.returnType, 'error');
    });

    it('extracts pointer return type', () => {
      const source = 'func NewServer(port int) *Server {\n}';
      const result = analyze(source, 'test.go');
      const fn = result.functions.find((f) => f.name === 'NewServer');
      assert.ok(fn);
      assert.equal(fn.returnType, '*Server');
    });

    it('returns empty paramTypes for no-arg functions', () => {
      const result = analyze('func noArgs() {\n}', 'test.go');
      const fn = result.functions.find((f) => f.name === 'noArgs');
      assert.deepEqual(fn.paramTypes, []);
    });

    it('returns null returnType when no return type', () => {
      const result = analyze('func noReturn() {\n}', 'test.go');
      const fn = result.functions.find((f) => f.name === 'noReturn');
      assert.equal(fn.returnType, null);
    });
  });

  describe('environment variable references', () => {
    it('detects os.Getenv()', () => {
      const source = 'port := os.Getenv("PORT")';
      const result = analyze(source, 'test.go');
      assert.ok(result.envVars.some((v) => v.name === 'PORT'));
    });

    it('detects os.LookupEnv()', () => {
      const source = 'val, ok := os.LookupEnv("DATABASE_URL")';
      const result = analyze(source, 'test.go');
      assert.ok(result.envVars.some((v) => v.name === 'DATABASE_URL'));
    });

    it('deduplicates env vars', () => {
      const source = 'a := os.Getenv("PORT")\nb := os.Getenv("PORT")';
      const result = analyze(source, 'test.go');
      const portCount = result.envVars.filter((v) => v.name === 'PORT').length;
      assert.equal(portCount, 1);
    });

    it('returns empty array when no env vars', () => {
      const result = analyze('var x = 1', 'test.go');
      assert.deepEqual(result.envVars, []);
    });

    it('includes line number and context', () => {
      const source = 'port := os.Getenv("PORT")';
      const result = analyze(source, 'test.go');
      const env = result.envVars.find((v) => v.name === 'PORT');
      assert.ok(env);
      assert.equal(env.line, 1);
      assert.equal(env.context, 'port := os.Getenv("PORT")');
    });
  });

  describe('function body extraction', () => {
    it('extracts brace-delimited function body', () => {
      const source = 'func hello() {\n\tfmt.Println("hi")\n}';
      const result = analyze(source, 'test.go');
      const fn = result.functions.find((f) => f.name === 'hello');
      assert.ok(fn.body);
      assert.ok(fn.body.includes('fmt.Println'));
      assert.equal(fn.bodyTruncated, false);
    });

    it('extracts multi-line function body', () => {
      const source = 'func process() {\n\tx := 1\n\ty := 2\n\treturn x + y\n}';
      const result = analyze(source, 'test.go');
      const fn = result.functions.find((f) => f.name === 'process');
      assert.ok(fn.body);
      assert.ok(fn.body.includes('x := 1'));
      assert.ok(fn.body.includes('return x + y'));
    });

    it('handles nested braces', () => {
      const source = 'func handler() {\n\tif true {\n\t\tfmt.Println("yes")\n\t}\n}';
      const result = analyze(source, 'test.go');
      const fn = result.functions.find((f) => f.name === 'handler');
      assert.ok(fn.body);
      assert.ok(fn.body.includes('if true'));
      assert.ok(fn.body.includes('fmt.Println'));
    });
  });

  describe('schema normalization', () => {
    it('functions always have docstring, docParams, docReturns, isAsync, bodyTruncated', () => {
      const result = analyze('func plain() {\n}', 'test.go');
      const fn = result.functions.find((f) => f.name === 'plain');
      assert.equal(fn.docstring, null);
      assert.deepEqual(fn.docParams, []);
      assert.equal(fn.docReturns, null);
      assert.equal(fn.isAsync, false);
      assert.equal(fn.bodyTruncated, false);
    });

    it('types always have extends: null', () => {
      const result = analyze('type Server struct {}', 'test.go');
      const cls = result.classes.find((c) => c.name === 'Server');
      assert.equal(cls.extends, null);
    });
  });
});
