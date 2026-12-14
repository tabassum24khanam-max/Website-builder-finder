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

// mode: 'efficient' | 'thorough'
function createContext({ searchId, mode, onChange, fresh = false }) {
  const ac = new AbortController();
  let timer = null;
  const ctx = {
    searchId, mode: mode === 'efficient' ? 'efficient' : 'thorough', fresh: !!fresh,
    meter: newMeter(), ac,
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
// Prices are only used for the "≈ $" estimate; credits and tokens are the real numbers.
//   Serper: ~$1 per 1,000 credits on the cheaper packs.  DeepSeek flash: ≈ $0.05 per million tokens
//   (blended; matches the Dec 11 bill: $3.89 / 76M tokens).  Override with SERPER_PRICE_PER_CREDIT / AI_PRICE_PER_M_TOKENS.
function costOf(m) {
  const usd = m.serperCredits * num(process.env.SERPER_PRICE_PER_CREDIT, 0.001) + (m.aiTokens / 1e6) * num(process.env.AI_PRICE_PER_M_TOKENS, 0.05);
  return { ...m, usd: Math.round(usd * 10000) / 10000 };
}

const current = () => als.getStore() || null;
const runWith = (ctx, fn) => als.run(ctx, fn);

function addSerper(credits, free) {
  const c = current(); if (!c) return;
  if (free) c.meter.freeSearches += 1;
  else { c.meter.serperRequests += 1; c.meter.serperCredits += credits; }
  c.touch();
}
function addAI(tokens) {
  const c = current(); if (!c) return;
  c.meter.aiRequests += 1; c.meter.aiTokens += tokens || 0; c.touch();
}
// A request answered from memory: 0 credits; `credits` = what it would have cost.
function addMemoryHit(credits) { const c = current(); if (c) { c.meter.memoryHits += 1; c.meter.savedCredits += credits || 0; c.touch(); } }
const isFresh = () => { const c = current(); return !!(c && c.fresh); };
function addCacheHit() { const c = current(); if (c) { c.meter.cacheHits += 1; c.touch(); } }
function addSkippedFree() { const c = current(); if (c) { c.meter.skippedFree += 1; c.touch(); } }
const isEfficient = () => { const c = current(); return !!(c && c.mode === 'efficient'); };
const isCancelled = () => { const c = current(); return !!(c && c.cancelled()); };

module.exports = { createContext, current, runWith, addSerper, addAI, addCacheHit, addMemoryHit, isFresh, addSkippedFree, isEfficient, isCancelled, costOf, newMeter };
