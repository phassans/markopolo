const RETRY_DELAYS = [1000, 3000, 10000];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Call Claude API with retry logic for 429 (rate limit) errors.
 * @param {string} apiKey
 * @param {string} model
 * @param {string} systemPrompt
 * @param {string} userPrompt
 * @param {number} maxTokens
 * @returns {Promise<string>}
 */
export async function callClaude(apiKey, model, systemPrompt, userPrompt, maxTokens) {
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 180000);

    try {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const err = await res.text();
        if (res.status === 429 && attempt < RETRY_DELAYS.length) {
          await sleep(RETRY_DELAYS[attempt]);
          continue;
        }
        throw new Error(`API error ${res.status}: ${err.slice(0, 200)}`);
      }

      const data = await res.json();
      return data.content?.[0]?.text || '';
    } finally {
      clearTimeout(timeout);
    }
  }
  return '';
}

/**
 * Call Claude and parse the response as JSON.
 * Returns null if JSON parsing fails (does not throw).
 * @param {string} apiKey
 * @param {string} model
 * @param {string} systemPrompt
 * @param {string} userPrompt
 * @param {number} maxTokens
 * @returns {Promise<object|null>}
 */
export async function callClaudeJSON(apiKey, model, systemPrompt, userPrompt, maxTokens) {
  const text = await callClaude(apiKey, model, systemPrompt, userPrompt, maxTokens);
  try {
    return JSON.parse(text);
  } catch {
    // Claude often wraps JSON in ```json ... ``` code fences — strip them
    const fenceMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
    if (fenceMatch) {
      try {
        return JSON.parse(fenceMatch[1]);
      } catch {
        return null;
      }
    }
    return null;
  }
}
