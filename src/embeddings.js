import { chunkDocument, splitWithOverlap } from './chunker.js';
export { chunkDocument, splitWithOverlap };

let pipeline = null;
let loadFailed = false;

async function getEmbedder() {
  if (loadFailed) return null;
  if (pipeline) return pipeline;

  try {
    const { pipeline: createPipeline } = await import('@huggingface/transformers');
    pipeline = await createPipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', {
      dtype: 'fp32',
    });
    return pipeline;
  } catch (err) {
    loadFailed = true;
    console.warn('  Warning: Could not load embedding model:', err.message);
    console.warn('  Falling back to keyword search for chat context.');
    return null;
  }
}

export async function embedText(text) {
  const embedder = await getEmbedder();
  if (!embedder) return null;

  const result = await embedder(text, { pooling: 'mean', normalize: true });
  return Array.from(result.data);
}

export async function buildEmbeddingIndex(files, vectorStore, onProgress) {
  let processed = 0;
  for (const file of files) {
    const chunks = chunkDocument(file);
    for (const chunk of chunks) {
      const embedding = await embedText(chunk.text);
      if (!embedding) return false; // model failed to load
      chunk.embedding = embedding;
      vectorStore.add(chunk);
    }
    processed++;
    if (onProgress) onProgress(processed, files.length);
  }
  return true;
}

/** Removes stale embeddings for a file and regenerates chunks and vectors for the updated content. */
export async function updateEmbeddingIndex(file, vectorStore) {
  vectorStore.remove(file.path);
  const chunks = chunkDocument(file);
  for (const chunk of chunks) {
    const embedding = await embedText(chunk.text);
    if (!embedding) return;
    chunk.embedding = embedding;
    vectorStore.add(chunk);
  }
}

export function isAvailable() {
  return !loadFailed;
}
