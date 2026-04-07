import { glob } from 'glob';
import { statSync } from 'fs';
import { join, relative, extname, dirname, basename } from 'path';

const SOURCE_EXTENSIONS = [
  '.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs',
  '.py', '.go', '.rs', '.java', '.rb',
  '.c', '.cpp', '.h', '.hpp', '.cs',
  '.swift', '.kt', '.scala', '.php',
  '.vue', '.svelte',
];

const DEFAULT_IGNORE = [
  'node_modules/**', '.git/**', 'dist/**', 'build/**',
  '.next/**', 'coverage/**', '__pycache__/**', '.venv/**',
  'vendor/**', 'target/**', '*.min.js', '*.bundle.js',
  '.markopolo/**', '**/*.d.ts', '**/.*/**',
];

const TEST_IGNORE = [
  'test/**', 'tests/**', '**/*.test.*', '**/*.spec.*',
  '**/__tests__/**', '**/__mocks__/**',
];

export { SOURCE_EXTENSIONS, DEFAULT_IGNORE, TEST_IGNORE };

export async function walkSourceFiles(dir, { extraIgnore = [], includeTests = false } = {}) {
  const pattern = '**/*' + '{' + SOURCE_EXTENSIONS.join(',') + '}';
  const ignore = [...DEFAULT_IGNORE, ...extraIgnore];
  if (!includeTests) ignore.push(...TEST_IGNORE);

  const paths = await glob(pattern, {
    cwd: dir,
    ignore,
    nodir: true,
  });

  return paths.map((rel) => {
    const abs = join(dir, rel);
    const stat = statSync(abs);
    return {
      absolutePath: abs,
      relativePath: rel,
      extension: extname(rel),
      directory: dirname(rel),
      fileName: basename(rel),
      size: stat.size,
      mtime: stat.mtime,
    };
  });
}

export function groupByModule(files) {
  const modules = {};
  for (const file of files) {
    const dir = file.directory === '.' ? '_root' : file.directory;
    if (!modules[dir]) {
      modules[dir] = { name: dir, path: dir, files: [] };
    }
    modules[dir].files.push(file);
  }
  return Object.values(modules);
}
