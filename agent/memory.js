// "Home area memory": remembers raw search data so repeat work costs nothing.
//
//  • Serper replies. Map views are keyed by the request, business lookups by the
//    business (its Google Maps id), so a customer who typed the area in another way
//    still gets the remembered answer. Shared between customers (it is public
//    business data; nothing about the user is stored). Map positions are rounded to
//    ~100 m so a slightly different pin at home is still "the same place".
//  • Area data (geocoding, reverse geocoding) and the free website checks.
//
// Freshness is handled by the callers: stale memory is re-verified for the few
// leads that will actually be shown (see processBusiness), and a fresh request
// always overwrites what is stored, so popular areas stay current by themselves.
//
// Replies are kept packed, which takes a quarter of the room.
//
// Disable entirely with SERPER_MEMORY=off.
const crypto = require('crypto');
const { deflateRawSync, inflateRawSync } = require('zlib');

const DAY = 864e5;
const days = (name, def) => { const n = parseFloat(process.env[name]); return (Number.isFinite(n) && n > 0 ? n : def) * DAY; };
const ttlFor = (path) => (path === '/search' ? days('MEMORY_LOOKUP_DAYS', 45) : days('MEMORY_MAP_DAYS', 21));
const AREA_TTL = () => days('MEMORY_AREA_DAYS', 90);
const enabled = () => String(process.env.SERPER_MEMORY || '').toLowerCase() !== 'off';

const r3 = (n) => Math.round(Number(n) * 1000) / 1000;
// Canonical form of a request body: sorted keys, `ll: "@lat,lng,zoom"` rounded.
function canonical(body) {
  const out = {};
  for (const k of Object.keys(body || {}).sort()) {
    let v = body[k];
    if (k === 'll' && typeof v === 'string') {
      const m = v.match(/^@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(.+)$/);
      if (m) v = `@${r3(m[1])},${r3(m[2])},${m[3]}`;
    }
    if (typeof v === 'string') v = v.trim().toLowerCase().replace(/\s+/g, ' ');
    out[k] = v;
  }
  return out;
}
const keyFor = (path, body, about) => crypto.createHash('sha1').update(path + '\n' + (about ? 'about ' + about : JSON.stringify(canonical(body)))).digest('hex');

const pack = data => deflateRawSync(JSON.stringify(data));
const unpack = data => JSON.parse(typeof data === 'string' ? data : inflateRawSync(data)); // older ones are plain text

const db = () => require('../db').db;

// → { data, ageMs, credits } | null
function getSerper(path, body, about) {
  if (!enabled()) return null;
  // Answers from before lookups were kept per business are still found by their request.
  for (const key of about ? [keyFor(path, body, about), keyFor(path, body)] : [keyFor(path, body)]) {
    try {
      const r = db().prepare('SELECT data, fetched_at, credits FROM serper_cache WHERE cache_key = ?').get(key);
      const ageMs = r ? Date.now() - r.fetched_at : 0;
      if (!r || ageMs > ttlFor(path)) continue;
      db().prepare('UPDATE serper_cache SET hits = hits + 1 WHERE cache_key = ?').run(key);
      return { data: unpack(r.data), ageMs, credits: r.credits || 1 };
    } catch (_) {}
  }
  return null;
}

// Is a look-up of this business remembered? (Then asking again is free.)
function knows(path, about) {
  if (!enabled() || !about) return false;
  try { return !!db().prepare('SELECT 1 FROM serper_cache WHERE cache_key = ? AND fetched_at > ?').get(keyFor(path, null, about), Date.now() - ttlFor(path)); } catch (_) { return false; }
}

// Only successful, non-empty answers are remembered (an empty/failed answer may
// be a blip — never freeze it in).
function putSerper(path, body, data, credits, about) {
  if (!enabled() || !data) return;
  const useful = path === '/search' ? ((data.organic || []).length || data.knowledgeGraph) : (data.places || []).length;
  if (!useful || data._free) return;
  try {
    const clean = { ...data }; delete clean._free; delete clean._ageMs;
    db().prepare(`INSERT INTO serper_cache (cache_key, path, data, fetched_at, credits, hits) VALUES (?, ?, ?, ?, ?, 0)
      ON CONFLICT(cache_key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at, credits = excluded.credits`)
      .run(keyFor(path, body, about), path, pack(clean), Date.now(), credits || 1);
  } catch (_) {}
}

// ── Area memory (geocoding, query wording) ──────────────────────────────────
const areaKey = (parts) => crypto.createHash('sha1').update(parts.map(p => String(p == null ? '' : p).trim().toLowerCase().replace(/\s+/g, ' ')).join('|')).digest('hex');

// Run fn() unless a recent answer is remembered; remembers what fn returns.
async function remember(parts, fn, { fresh = false, ttlMs = null, count = true } = {}) {
  if (!enabled()) return fn();
  const key = areaKey(parts);
  const meter = require('./meter');
  const ctx = meter.current();
  const bypass = fresh || (ctx && ctx.fresh);
  if (!bypass) {
    try {
      const r = db().prepare('SELECT data, fetched_at FROM area_cache WHERE cache_key = ?').get(key);
      if (r && Date.now() - r.fetched_at <= (ttlMs || AREA_TTL())) { if (count) meter.addMemoryHit(0); return JSON.parse(r.data); }
    } catch (_) {}
  }
  const val = await fn();
  if (val !== null && val !== undefined) {
    try { db().prepare('INSERT INTO area_cache (cache_key, data, fetched_at) VALUES (?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at').run(key, JSON.stringify(val), Date.now()); } catch (_) {}
  }
  return val;
}

// Housekeeping: drop expired rows, keep the tables bounded.
function purge() {
  try {
    const d = db();
    d.prepare("DELETE FROM serper_cache WHERE (path = '/search' AND fetched_at < ?) OR (path != '/search' AND fetched_at < ?)").run(Date.now() - ttlFor('/search'), Date.now() - ttlFor('/maps'));
    d.prepare('DELETE FROM area_cache WHERE fetched_at < ?').run(Date.now() - AREA_TTL());
    const n = d.prepare('SELECT COUNT(*) AS n FROM serper_cache').get().n;
    // The disk is small and shared with the customers' accounts: the memory stops at a quarter
    // of it, and makes way when it is nearly full. Freed space is used again by the database.
    const size = d.prepare('SELECT COALESCE(SUM(octet_length(data)), 0) AS n FROM serper_cache').get().n;
    const { totalMb, freeMb } = require('../db').storage(), asked = parseFloat(process.env.MEMORY_MAX_MB);
    const most = (asked > 0 ? asked : Math.min(200, (totalMb || 800) / 4)) * 1e6, missing = freeMb === null ? 0 : (60 - freeMb) * 1e6;
    const max = missing > 0 ? Math.max(0, Math.min(most, size - missing)) : most;
    if (size > max) d.prepare('DELETE FROM serper_cache WHERE cache_key IN (SELECT cache_key FROM serper_cache ORDER BY fetched_at ASC LIMIT ?)').run(Math.ceil(n * (1 - 0.8 * max / size)));
  } catch (e) { console.error('Memory clean-up failed:', e.message); }
}

function stats() {
  try {
    const s = db().prepare('SELECT COUNT(*) AS entries, COALESCE(SUM(hits), 0) AS hits, COALESCE(SUM(hits * credits), 0) AS saved FROM serper_cache').get();
    const a = db().prepare('SELECT COUNT(*) AS n FROM area_cache').get();
    return { entries: s.entries, hits: s.hits, creditsSaved: Math.round(s.saved), areaEntries: a.n };
  } catch (_) { return { entries: 0, hits: 0, creditsSaved: 0, areaEntries: 0 }; }
}

module.exports = { getSerper, putSerper, knows, remember, purge, stats, keyFor, canonical, enabled };
