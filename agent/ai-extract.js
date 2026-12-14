// Efficient mode's AI: ONE small request that READS the search results we have
// already paid for (titles + snippets) and pulls out a phone / Instagram — no
// extra Serper searches and no multi-step agent loop. The thorough agent re-sends
// the whole growing conversation on every step (the main AI cost); this sends a
// few snippets once.
const { getAI } = require('./ai-client');
const { bestPhone, isValidPhone, getCountryCode, normalizePhone, verifyHandle } = require('./util');

const IG_RESERVED = new Set(['p', 'reel', 'reels', 'tv', 'stories', 'explore', 'accounts', 'about']);

async function aiExtractContact({ name, city, country, results }, log) {
  const ai = getAI('fast', { timeoutMs: 20000, feature: 'extract' });
  if (!ai || !results || !results.length) return null;
  const text = results.slice(0, 8).map(r => `${r.title || ''}\n${r.snippet || ''}\n${r.link || ''}`).join('\n---\n').slice(0, 3500);
  const prompt = `Business: "${name}" in ${[city, country].filter(Boolean).join(', ')}.
Below are web search results. Find THIS business's own direct phone number and Instagram handle.
Rules: use ONLY what appears in the text; ignore numbers/handles of other businesses, call centres, directories and reviewers; if unsure return null. Never invent or complete a number.
Reply with ONLY JSON: {"phone": "<number or null>", "instagram": "<handle or null>"}

${text}`;
  let resp;
  try {
    resp = await ai.client.chat.completions.create({ model: ai.model, messages: [{ role: 'user', content: prompt }], max_tokens: 100, temperature: 0 });
  } catch (e) { if (e.message !== 'cancelled' && log) log(`🧾 AI read failed: ${e.message}`); return null; }
  const m = String((resp.choices && resp.choices[0] && resp.choices[0].message.content) || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j; try { j = JSON.parse(m[0]); } catch (_) { return null; }
  const out = { phone: null, instagram: null };
  const cc = getCountryCode(country);
  const seen = text.replace(/\D/g, '');
  if (j.phone) {
    const ph = normalizePhone(bestPhone(String(j.phone)));
    const tail = ph ? ph.replace(/\D/g, '').slice(-7) : '';
    // Anti-hallucination: the digits must actually be in the text we gave it.
    if (ph && isValidPhone(ph, cc) && tail && seen.includes(tail)) out.phone = ph;
  }
  if (j.instagram) {
    const h = String(j.instagram).replace(/^@/, '').replace(/.*instagram\.com\//, '').replace(/[\/?].*$/, '');
    if (h && !IG_RESERVED.has(h.toLowerCase()) && /^[A-Za-z0-9._]{2,30}$/.test(h) && text.toLowerCase().includes(h.toLowerCase()) && verifyHandle(h, name)) out.instagram = h;
  }
  return out.phone || out.instagram ? out : null;
}

module.exports = { aiExtractContact };
