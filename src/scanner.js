import { glob } from 'glob';
import { readFileSync, statSync } from 'fs';
import { join, relative, basename, extname } from 'path';
import { createHash } from 'crypto';
import matter from 'gray-matter';

const DEFAULT_IGNORE = [
  'node_modules/**',
  '.git/**',
  '.markopolo/**',
  'dist/**',
  'build/**',
  '.next/**',
  'coverage/**',
  'test/**',
  'tests/**',
  '__tests__/**',
];

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .trim();
}

function extractToc(raw) {
  const toc = [];
  const lines = raw.split('\n');
  let inCodeBlock = false;

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const match = line.match(/^(#{1,3})\s+(.+)/);
    if (match) {
      toc.push({
        level: match[1].length,
        text: match[2].trim(),
        id: slugify(match[2].trim()),
      });
    }
  }
  return toc;
}

function extractTitle(raw, filePath) {
  const lines = raw.split('\n');
  for (const line of lines) {
    const match = line.match(/^#\s+(.+)/);
    if (match) return match[1].trim();
  }
  // Prettify filename
  const name = basename(filePath, extname(filePath));
  return name
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function extractDescription(raw) {
  const lines = raw.split('\n');
  let inCodeBlock = false;

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) continue;
    if (trimmed.startsWith('---')) continue;
    if (trimmed.startsWith('|')) continue;
    if (trimmed.startsWith('- [')) continue;

    return trimmed.slice(0, 160);
  }
  return '';
}

function countWords(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

function countSections(raw) {
  let count = 0;
  let inCodeBlock = false;
  for (const line of raw.split('\n')) {
    if (line.trim().startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;
    if (/^#{2,3}\s+/.test(line)) count++;
  }
  return count;
}

/** Parses a markdown file, extracting frontmatter, title, description, TOC, tags, and word count. */
export function parseFile(absolutePath, baseDir) {
  const raw = readFileSync(absolutePath, 'utf8');
  const rel = relative(baseDir, absolutePath);
  const { data: frontmatter, content } = matter(raw);
  const stat = statSync(absolutePath);

  const title = frontmatter.title || extractTitle(content, rel);
  const description = frontmatter.description || extractDescription(content);

  // Normalize tags from frontmatter
  let tags = frontmatter.tags || [];
  if (typeof tags === 'string') tags = tags.split(',').map(t => t.trim()).filter(Boolean);
  if (!Array.isArray(tags)) tags = [];

  return {
    id: createHash('sha1').update(rel).digest('hex').slice(0, 12),
    path: rel,
    absolutePath,
    title,
    description,
    frontmatter,
    tags,
    raw: content,
    fullRaw: raw,
    words: countWords(content),
    sections: countSections(content),
    mtime: stat.mtime,
    toc: extractToc(content),
  };
}

export async function scanDirectory(dir, extraIgnore = []) {
  const ignore = [...DEFAULT_IGNORE, ...extraIgnore];
  const files = await glob('**/*.{md,markdown}', {
    cwd: dir,
    ignore,
    nodir: true,
    absolute: false,
  });

  const results = [];
  for (const f of files) {
    try {
      results.push(parseFile(join(dir, f), dir));
    } catch {
      // skip files that can't be read (binary, permissions, etc.)
    }
  }

  // Sort: pinned first, then normal by mtime desc, then archived
  results.sort((a, b) => {
    const aPin = a.frontmatter.pin ? 1 : 0;
    const bPin = b.frontmatter.pin ? 1 : 0;
    const aArch = a.frontmatter.archived ? 1 : 0;
    const bArch = b.frontmatter.archived ? 1 : 0;

    if (aPin !== bPin) return bPin - aPin;
    if (aArch !== bArch) return aArch - bArch;
    return new Date(b.mtime) - new Date(a.mtime);
  });

  return results;
}

export { slugify };
