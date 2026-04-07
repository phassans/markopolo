import { readFileSync, writeFileSync, existsSync } from 'fs';

const STORE_VERSION = 2;

export class VectorStore {
  constructor() {
    this.chunks = [];
    this._ready = false;
  }

  add(chunk) {
    // Pre-normalize embedding for fast cosine similarity (just dot product)
    const norm = Math.sqrt(chunk.embedding.reduce((s, v) => s + v * v, 0));
    const normalized = norm > 0 ? chunk.embedding.map((v) => v / norm) : chunk.embedding;
    this.chunks.push({
      id: chunk.id,
      text: chunk.text,
      displayText: chunk.displayText || chunk.text,
      filePath: chunk.filePath,
      headingId: chunk.headingId,
      embedding: normalized,
    });
    this._ready = true;
  }

  remove(filePath) {
    this.chunks = this.chunks.filter((c) => c.filePath !== filePath);
  }

  search(queryEmbedding, topK = 5) {
    if (this.chunks.length === 0) return [];

    // Normalize query
    const norm = Math.sqrt(queryEmbedding.reduce((s, v) => s + v * v, 0));
    const normalized = norm > 0 ? queryEmbedding.map((v) => v / norm) : queryEmbedding;

    // Compute dot product (= cosine similarity since both are normalized)
    const scored = this.chunks.map((chunk) => {
      let score = 0;
      for (let i = 0; i < normalized.length; i++) {
        score += normalized[i] * chunk.embedding[i];
      }
      return { chunk, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }

  isReady() {
    return this._ready && this.chunks.length > 0;
  }

  save(filePath) {
    const data = {
      version: STORE_VERSION,
      model: 'Xenova/all-MiniLM-L6-v2',
      chunks: this.chunks,
    };
    writeFileSync(filePath, JSON.stringify(data), 'utf8');
  }

  load(filePath) {
    if (!existsSync(filePath)) return false;
    try {
      const data = JSON.parse(readFileSync(filePath, 'utf8'));
      if (data.version !== STORE_VERSION) return false;
      this.chunks = data.chunks || [];
      this._ready = this.chunks.length > 0;
      return true;
    } catch {
      return false;
    }
  }
}
