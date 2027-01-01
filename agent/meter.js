// Per-search context: cost meter + cancel switch + search style.
//
// A search runs through dozens of nested calls (discovery, enrichment, AI
// agents). Instead of threading a "meter" and a "stop" flag through every
// signature, the running search is stored in an AsyncLocalStorage: any Serper
// or AI request made anywhere inside it can
//   • be COUNTED against that search (credits, AI requests/tokens, cache hits);
//   • be REFUSED / ABORTED the instant the user presses Stop (or the lead
//     target is reached) — no new request starts, in-flight ones are cut off.
const { AsyncLocalStorage } = require('async_hooks');

const als = new AsyncLocalStorage();

function newMeter() {
  return { serperRequests: 0, serperCredits: 0, freeSearches: 0, aiRequests: 0, aiTokens: 0, cacheHits: 0, skippedFree: 0, memoryHits: 0, savedCredits: 0 };
}

// mode: 'efficient' | 'thorough'. saver: only map views and what is free or remembered,
// no paid look-up of single businesses (the safety limit, see db/tiers.js). ceiling: a
// search that has used this many credits goes on as a saver, so none can run away.
// free: the owner's third style. Nothing is paid for, not even a map view.
// onSpend(usd): called for every paid request. spent(): what this customer has cost this
// month. From `stop` on a search may pay for its first map view only, from `most` on for nothing.
function createContext({ searchId, mode, onChange, onSpend, spent = () => 0, stop = Infinity, most = Infinity, fresh = false, saver = false, free = false, ceiling = Infinity }) {
  const ac = new AbortController();
  let timer = null;
  const ctx = {
    searchId, mode: mode === 'efficient' ? 'efficient' : 'thorough', free: !!free, fresh: !!fresh && !free, saver: !!(saver || free), ceiling,
    meter: newMeter(), ac,
    overLimit(path) {
      if (this.free) return true;
      if (stop === Infinity && most === Infinity) return false;
      const s = spent();
      return s >= most || (s >= stop && !(path === '/maps' && !this.meter.serperCredits));
    },
    spend(usd) { if (usd > 0 && onSpend) { try { onSpend(usd); } catch (_) {} } },
    efficient() { return this.mode === 'efficient'; },
    cancelled() { return ac.signal.aborted; },
    cancel() { try { ac.abort(); } catch (_) {} },
    // Throttled "something changed" signal (live cost line in the browser).
    touch() {
      if (!onChange || timer) return;
      timer = setTimeout(() => { timer = null; try { onChange(ctx.snapshot()); } catch (_) {} }, 700);
      if (timer.unref) timer.unref();
    },
    flush() { if (timer) { clearTimeout(timer); timer = null; } try { onChange && onChange(ctx.snapshot()); } catch (_) {} },
    snapshot() { return costOf(ctx.meter); },
  };
  return ctx;
}

const num = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) && n >= 0 ? n : d; };
// Credits and tokens are the real numbers, the prices turn them into money (for the "≈ $"
// shown to the owner and for the safety limit).
//   Serper: $1 per 1,000 credits on the smallest pack.
//   DeepSeek flash: $0.15 per million tokens read, $0.60 written, double at busy hours: about $0.20 together.
// Override with SERPER_PRICE_PER_CREDIT / AI_PRICE_PER_M_TOKENS.
const creditPrice = () => num(process.env.SERPER_PRICE_PER_CREDIT, 0.001), tokenPrice = () => num(process.env.AI_PRICE_PER_M_TOKENS, 0.2);
function costOf(m) {
  const usd = m.serperCredits * creditPrice() + (m.aiTokens / 1e6) * tokenPrice();
  return { ...m, usd: Math.round(usd * 10000) / 10000 };
}

const current = () => als.getStore() || null;
const runWith = (ctx, fn) => als.run(ctx, fn);

function addSerper(credits, free) {
  const c = current(); if (!c) return;
  if (free) c.meter.freeSearches += 1;
  else { c.meter.serperRequests += 1; c.meter.serperCredits += credits; c.spend(credits * creditPrice()); }
  c.touch();
}
function addAI(tokens) {
  const c = current(); if (!c) return;
  c.meter.aiRequests += 1; c.meter.aiTokens += tokens || 0; c.spend((tokens || 0) / 1e6 * tokenPrice()); c.touch();
}
// A request answered from memory: 0 credits; `credits` = what it would have cost.
function addMemoryHit(credits) { const c = current(); if (c) { c.meter.memoryHits += 1; c.meter.savedCredits += credits || 0; c.touch(); } }
const isFresh = () => { const c = current(); return !!(c && c.fresh); };
function addCacheHit() { const c = current(); if (c) { c.meter.cacheHits += 1; c.touch(); } }
function addSkippedFree() { const c = current(); if (c) { c.meter.skippedFree += 1; c.touch(); } }
const isEfficient = () => { const c = current(); return !!(c && c.mode === 'efficient'); };
const isSaver = () => { const c = current(); return !!(c && (c.saver || c.meter.serperCredits >= c.ceiling || c.overLimit())); };
const isFree = () => { const c = current(); return !!(c && c.free); };
const isOverLimit = path => { const c = current(); return !!(c && c.overLimit(path)); };
const isCancelled = () => { const c = current(); return !!(c && c.cancelled()); };

module.exports = { createContext, current, runWith, addSerper, addAI, addCacheHit, addMemoryHit, isFresh, addSkippedFree, isEfficient, isSaver, isFree, isOverLimit, isCancelled, costOf, newMeter };
