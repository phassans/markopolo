import { slugify } from '../scanner.js';
import { search } from '../search.js';
import { embedText, isAvailable as embeddingsAvailable } from '../embeddings.js';

/**
 * Register the AI chat route on the Express app.
 *
 * @param {import('express').Express} app
 * @param {object} deps
 * @param {() => string} deps.getApiKey
 * @param {() => Array} deps.getFiles
 * @param {import('../vectorstore.js').VectorStore} deps.vectorStore
 * @param {string} deps.model
 */
export function registerChatRoute(app, deps) {
  const { getApiKey, getFiles, vectorStore, model } = deps;

  app.post('/api/chat', async (req, res) => {
    const apiKey = getApiKey();
    if (!apiKey) {
      return res.status(400).json({ error: 'AI not configured. Pass --api-key or set ANTHROPIC_API_KEY.' });
    }

    const { question, history } = req.body;
    if (!question) return res.status(400).json({ error: 'question required' });

    const files = getFiles();

    // Build an enriched search query: current question + recent user messages for context
    let searchQuery = question;
    if (history && Array.isArray(history) && history.length > 0) {
      const recentUserMsgs = history
        .filter(m => m.role === 'user')
        .slice(-2)
        .map(m => m.content)
        .join(' ');
      if (recentUserMsgs) {
        searchQuery = recentUserMsgs + ' ' + question;
      }
    }

    // --- Reciprocal Rank Fusion retrieval ---
    const RRF_K = 60;
    const rrfMap = new Map();

    // Semantic search: embed the question and find similar chunks
    if (vectorStore.isReady() && embeddingsAvailable()) {
      try {
        const queryEmbedding = await embedText(searchQuery);
        if (queryEmbedding) {
          const semanticResults = vectorStore.search(queryEmbedding, 10);
          let rank = 1;
          for (const { chunk, score } of semanticResults) {
            if (score < 0.3) continue;
            const rrfScore = 1 / (RRF_K + rank);
            const mapKey = `${chunk.filePath}#${chunk.headingId}`;
            const existing = rrfMap.get(mapKey);
            if (existing) {
              existing.rrfScore += rrfScore;
            } else {
              rrfMap.set(mapKey, {
                id: chunk.id,
                displayText: chunk.displayText || chunk.text,
                filePath: chunk.filePath,
                headingId: chunk.headingId,
                rrfScore,
              });
            }
            rank++;
          }
        }
      } catch {
        // Semantic search failed — keyword search below will handle it
      }
    }

    // Keyword search: supplement with Fuse.js results and add RRF scores
    const searchResults = search(searchQuery);
    let kwRank = 1;
    for (const result of searchResults.slice(0, 10)) {
      const file = files.find((f) => f.path === result.path);
      if (!file) continue;

      const sections = file.raw.split(/(?=^#{1,3}\s)/m);
      const queryLower = searchQuery.toLowerCase();

      for (const section of sections) {
        const sectionLower = section.toLowerCase();
        const queryWords = queryLower.split(/\s+/).filter((w) => w.length > 3);
        const relevant = queryWords.some((w) => sectionLower.includes(w));
        if (!relevant && sections.length > 2) continue;

        const headingMatch = section.match(/^(#{1,3})\s+(.+)/);
        const headingText = headingMatch ? headingMatch[2].trim() : 'Introduction';
        const headingId = slugify(headingText);
        const mapKey = `${file.path}#${headingId}`;
        const chunkId = `${file.path}#${headingId}-kw`;
        const trimmed = section.trim().slice(0, 1500);

        const rrfScore = 1 / (RRF_K + kwRank);
        const existing = rrfMap.get(mapKey);
        if (existing) {
          existing.rrfScore += rrfScore;
        } else {
          rrfMap.set(mapKey, {
            id: chunkId,
            displayText: trimmed,
            filePath: file.path,
            headingId,
            rrfScore,
          });
        }
        kwRank++;
      }
    }

    // Fallback: if no results from Fuse/embeddings, do a direct keyword scan across all files
    if (rrfMap.size === 0 && files.length > 0) {
      const words = searchQuery.toLowerCase().split(/\s+/).filter(w => w.length > 3);
      for (const file of files) {
        const sections = file.raw.split(/(?=^#{1,3}\s)/m);
        for (const section of sections) {
          const sectionLower = section.toLowerCase();
          if (words.some(w => sectionLower.includes(w))) {
            const headingMatch = section.match(/^(#{1,3})\s+(.+)/);
            const headingText = headingMatch ? headingMatch[2].trim() : 'Introduction';
            const headingId = slugify(headingText);
            const mapKey = `${file.path}#${headingId}`;
            if (!rrfMap.has(mapKey)) {
              rrfMap.set(mapKey, {
                id: mapKey,
                displayText: section.trim().slice(0, 1500),
                filePath: file.path,
                headingId,
                rrfScore: 0.01,
              });
            }
          }
        }
        if (rrfMap.size >= 5) break;
      }
    }

    // Sort by RRF score and take top 5
    const rankedChunks = Array.from(rrfMap.values())
      .sort((a, b) => b.rrfScore - a.rrfScore)
      .slice(0, 5);

    // Set SSE headers before any potential early return
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    // Kill dangerous fallback: if zero chunks, return structured "couldn't find" message
    if (rankedChunks.length === 0) {
      const fallbackMsg = "I couldn't find any relevant documentation to answer your question. " +
        'Try rephrasing your question or checking that the relevant docs are included in the served directory.';
      res.write('data: ' + JSON.stringify({ type: 'text', text: fallbackMsg }) + '\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    // Format context blocks
    const contextBlocks = rankedChunks.map((chunk) => {
      return `--- Source: ${chunk.filePath}#${chunk.headingId} ---\n${chunk.displayText}`;
    });
    const context = contextBlocks.join('\n\n');

    const systemPrompt = `You are a documentation assistant for the user's project. You answer questions ONLY from the provided documentation context below.

RULES:
1. ONLY use information explicitly present in the documentation context. Do not use prior knowledge.
2. Cite every claim with [filename#section] matching the Source headers in the context.
3. When exact wording matters, quote directly from the source using blockquotes.
4. If the context does not contain enough information to answer, respond with:
   "I couldn't find this in the documentation. The closest related sections are: [list relevant source headers from context]."
5. Never guess, speculate, or infer beyond what the documentation explicitly states.
6. Use markdown formatting. Keep answers concise.

Documentation context:
${context}`;

    // Build messages from history — keep last 6 turns to limit tokens
    const messages = [];
    if (history && Array.isArray(history)) {
      for (const msg of history.slice(-6)) {
        messages.push({ role: msg.role, content: msg.content.slice(0, 2000) });
      }
    }
    messages.push({ role: 'user', content: question });

    // Stream from Anthropic API
    try {
      const apiRes = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 2048,
          system: systemPrompt,
          messages,
          stream: true,
        }),
      });

      if (!apiRes.ok) {
        const err = await apiRes.text();
        res.write('data: ' + JSON.stringify({ type: 'error', text: 'API error: ' + apiRes.status }) + '\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      const reader = apiRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const data = line.slice(6);
              if (data === '[DONE]') continue;
              try {
                const parsed = JSON.parse(data);
                if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
                  res.write('data: ' + JSON.stringify({ type: 'text', text: parsed.delta.text }) + '\n\n');
                }
                // message_stop handled after the stream loop
              } catch {
                // skip unparseable lines
              }
            }
          }
        }
      } catch (streamErr) {
        res.write('data: ' + JSON.stringify({ type: 'error', text: 'Stream error' }) + '\n\n');
      }

      res.write('data: [DONE]\n\n');
      res.end();
    } catch (err) {
      res.write('data: ' + JSON.stringify({ type: 'error', text: err.message }) + '\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    }
  });
}
