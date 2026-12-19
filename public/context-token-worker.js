import { countTokens } from '/vendor/tokenizer/encoding/o200k_base.js';

// Treat protocol markers pasted into prompts as text, not control tokens.
const options = { disallowedSpecial: new Set() };
self.onmessage = ({ data: { id, segments } }) => {
  try {
    const counts = {};
    for (const [key, text] of segments) {
      counts[key] = (counts[key] || 0) + countTokens(text, options);
    }
    self.postMessage({ id, counts });
  } catch {
    self.postMessage({ id, counts: null });
  }
};
