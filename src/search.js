import Fuse from 'fuse.js';
import { slugify } from './scanner.js';

let fuse = null;
let fileData = [];
let fileTocs = {};

// Find the nearest heading above a given position in raw text
function findNearestHeading(raw, matchStart) {
  const lines = raw.slice(0, matchStart).split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(/^#{1,3}\s+(.+)/);
    if (m) return slugify(m[1].trim());
  }
  return null;
}

/** Builds a Fuse.js search index from documentation files, weighting titles, section headings, and content. */
export function buildIndex(files) {
  fileTocs = {};
  fileData = files.map((f) => {
    fileTocs[f.path] = f.toc;
    return {
      path: f.path,
      title: f.title,
      raw: f.raw,
      sections: f.toc.map((t) => ({ text: t.text, id: t.id })),
    };
  });

  fuse = new Fuse(fileData, {
    includeScore: true,
    includeMatches: true,
    threshold: 0.5,
    ignoreLocation: true,
    minMatchCharLength: 2,
    keys: [
      { name: 'title', weight: 0.4 },
      { name: 'sections.text', weight: 0.3 },
      { name: 'raw', weight: 0.3 },
    ],
  });
}

/** Performs fuzzy search across indexed documentation files, returning ranked results with match snippets. */
export function search(query) {
  if (!fuse || !query) return [];

  const results = fuse.search(query, { limit: 20 });

  return results.map((r) => {
    const matches = [];
    if (r.matches) {
      for (const m of r.matches) {
        const text = typeof m.value === 'string' ? m.value : '';
        const indices = m.indices?.[0];
        let snippet = text;
        if (indices && text.length > 200) {
          const start = Math.max(0, indices[0] - 60);
          const end = Math.min(text.length, indices[1] + 100);
          snippet = (start > 0 ? '...' : '') + text.slice(start, end) + (end < text.length ? '...' : '');
        } else if (text.length > 200) {
          snippet = text.slice(0, 200) + '...';
        }

        // Determine heading ID to scroll to
        let headingId = null;
        if (m.key === 'sections.text') {
          // Match is a section heading — find its ID from the toc
          const toc = fileTocs[r.item.path] || [];
          const tocItem = toc.find((t) => t.text === m.value);
          if (tocItem) headingId = tocItem.id;
        } else if (m.key === 'raw' && indices) {
          headingId = findNearestHeading(r.item.raw, indices[0]);
        }

        matches.push({
          section: m.key === 'sections.text' ? m.value : m.key,
          text: snippet,
          headingId,
        });
      }
    }

    return {
      path: r.item.path,
      title: r.item.title,
      score: Math.round((1 - (r.score || 0)) * 100) / 100,
      matches,
    };
  });
}
