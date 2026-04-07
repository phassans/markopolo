import { existsSync, readFileSync, writeFileSync, mkdirSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { createHash } from 'crypto';

const PROJECT_MARKERS = ['.git', 'package.json', 'go.mod', 'Cargo.toml', 'pyproject.toml', 'pom.xml'];

const DEFAULT_CONFIG = {
  version: 1,
  modules: {},
  settings: {},
};

/**
 * Walk up from startDir looking for project root markers.
 * Returns the directory containing the marker, or startDir if none found.
 */
export function findProjectRoot(startDir) {
  let check = startDir;
  while (check !== dirname(check)) {
    if (PROJECT_MARKERS.some(m => existsSync(join(check, m)))) {
      return check;
    }
    check = dirname(check);
  }
  return startDir;
}

/**
 * Returns the .markopolo directory path for a given project root.
 */
export function getMarkopoloDir(projectRoot) {
  return join(projectRoot, '.markopolo');
}

/**
 * Read .markopolo/config.json. Returns parsed object or default config.
 */
export function readConfig(markopoloDir) {
  const configPath = join(markopoloDir, 'config.json');
  if (!existsSync(configPath)) {
    return { ...DEFAULT_CONFIG, modules: {}, settings: {} };
  }
  try {
    const raw = readFileSync(configPath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return { ...DEFAULT_CONFIG, modules: {}, settings: {} };
  }
}

/**
 * Write config.json to the .markopolo directory. Creates the directory if needed.
 */
export function writeConfig(markopoloDir, config) {
  if (!existsSync(markopoloDir)) {
    mkdirSync(markopoloDir, { recursive: true });
  }
  const configPath = join(markopoloDir, 'config.json');
  writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
}

/**
 * Compute a hash from an array of file objects (with path property).
 * Uses mtime + size from stat calls to create a simple content hash.
 */
export function computeModuleHash(files) {
  const hash = createHash('sha256');
  for (const file of files) {
    try {
      const filePath = file.absolutePath || file.path;
      const st = statSync(filePath);
      hash.update(`${filePath}:${st.mtimeMs}:${st.size}\n`);
    } catch {
      // File may have been deleted — skip it
      hash.update(`${file.path || file.absolutePath}:missing\n`);
    }
  }
  return hash.digest('hex');
}

/**
 * Find module keys in a config that match a given relative path.
 * Matches on exact, parent (relPath contains module), and child (relPath is inside module).
 * relPath should be relative to project root, or '_root' for the project root itself.
 * Returns array of matching module keys.
 */
export function findMatchingModules(config, relPath) {
  const moduleKeys = Object.keys(config.modules || {});
  const matches = [];
  for (const key of moduleKeys) {
    // Exact match: path is a documented module
    if (key === relPath) {
      matches.push(key);
      continue;
    }
    // Parent match: path contains documented modules (e.g. "src" contains "src/ui")
    if (key.startsWith(relPath + '/')) {
      matches.push(key);
      continue;
    }
    // Child match: path is inside a documented module (e.g. "src/ui/components" inside "src/ui")
    if (relPath.startsWith(key + '/')) {
      matches.push(key);
      continue;
    }
  }
  return matches;
}
