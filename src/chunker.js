import { slugify } from './scanner.js';
import { dirname, basename } from 'path';

export function splitWithOverlap(text, maxLen = 1000, overlap = 200) {
  if (text.length <= maxLen) return [text];
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    let end = start + maxLen;
    if (end >= text.length) {
      chunks.push(text.slice(start).trim());
      break;
    }
    let splitPoint = text.lastIndexOf('\n\n', end);
    if (splitPoint <= start) {
      const sentenceEnd = text.lastIndexOf('. ', end);
      splitPoint = sentenceEnd > start ? sentenceEnd + 1 : -1;
    }
    if (splitPoint <= start) splitPoint = end;
    chunks.push(text.slice(start, splitPoint).trim());
    const nextStart = splitPoint - overlap;
    // Ensure forward progress: always advance at least past the previous start
    start = nextStart > start ? nextStart : splitPoint;
    if (start < 0) start = 0;
  }
  return chunks.filter((c, i) => c.length > 0 && (i === 0 || c.length >= overlap));
}

/** Splits a markdown document into sections by heading level (H1-H3) for embedding indexing. */
export function chunkDocument(file) {
  const sections = file.raw.split(/(?=^#{1,3}\s)/m);
  const title = file.title || basename(file.path, '.md');
  const parentDir = dirname(file.path);
  const module = parentDir && parentDir !== '.' ? basename(parentDir) : basename(file.path, '.md');

  const results = [];
  for (const section of sections) {
    const headingMatch = section.match(/^(#{1,3})\s+(.+)/);
    const headingText = headingMatch ? headingMatch[2].trim() : 'Introduction';
    const headingId = slugify(headingText);
    const sectionText = section.trim();
    if (!sectionText) continue;

    const metadataPrefix = `Document: ${title} | Module: ${module} | Section: ${headingText}\n`;
    const subChunks = splitWithOverlap(sectionText);

    for (let i = 0; i < subChunks.length; i++) {
      const suffix = subChunks.length > 1 ? `-${i}` : '-0';
      results.push({
        id: `${file.path}#${headingId}${suffix}`,
        text: metadataPrefix + subChunks[i],
        displayText: subChunks[i],
        filePath: file.path,
        headingId,
      });
    }
  }
  return results;
}
