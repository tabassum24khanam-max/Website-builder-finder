// TikTok finder — same philosophy as the Instagram finder: a natural Google
// search ("Name City tiktok") and STRICT name verification, so we never attach
// the wrong account. A wrong handle is worse than none.

const { serper, verifyHandle, handleIn, getCountryCode, cleanSearchName } = require('./util');

async function findTikTok({ name, city, country, hint }, log) {
  if (hint) return { handle: hint.replace(/^@/, ''), url: `https://www.tiktok.com/@${hint.replace(/^@/, '')}` };
  // Works keyless — serper() degrades to the free DDG/Bing engine.
  const apiKey = process.env.SERPER_API_KEY;

  const loc = [city, country].filter(Boolean).join(' ');
  // Retry with a second phrasing when the first query surfaces nothing — the
  // same adaptive behavior a human researcher uses.
  const queries = [
    `${cleanSearchName(name) || name} ${loc} tiktok`,
    `${cleanSearchName(name) || name} ${city || ''} tiktok account`.replace(/\s+/g, ' ').trim(),
  ];
  for (const q of queries) {
    const hit = await findTikTokOnce(q, name, country, apiKey, log, loc).catch(() => null);
    if (hit) return hit;
  }
  return { handle: null, url: null };
}

async function findTikTokOnce(q, name, country, apiKey, log, area) {
  const data = await serper('/search', {
    q, gl: getCountryCode(country), hl: 'en', num: 10,
  }, apiKey, 9000).catch(() => null);
  if (!data) return null;
  return tiktokFromResults(data.organic || [], name, log, area);
}

// Picks THIS business's TikTok handle out of already-fetched search results
// (no request). Used directly by Efficient mode on the single lookup it makes.
function tiktokFromResults(organic, name, log, area = '') {
  for (const r of (organic || [])) {
    const handle = handleIn(r, 'tiktok');
    if (!handle) continue;
    // STRICT: the HANDLE itself must match the business name. (Snippet matching is
    // unsafe on TikTok — a reviewer's video about the cafe mentions its name but
    // the handle is the reviewer's, e.g. @quicktourguy for "Seven Beans".)
    if (!verifyHandle(handle, name, area)) continue;
    if (log) log(`🎵 TikTok: @${handle}`);
    return { handle, url: `https://www.tiktok.com/@${handle}` };
  }
  return null; // miss → caller tries the next query phrasing
}

module.exports = { findTikTok, tiktokFromResults };
