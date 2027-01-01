// Main agent orchestrator.
//
// What costs money is asked last, and only as often as the search still needs it:
//   1. findCandidates   one step at a time: a paid map view (20 places with phone and
//                       website), then free maps, then more views if it is still short.
//   2. freeCheck        does it have a website after all? The free map and the addresses its
//                       name would have, all candidates at once, no credits.
//   3. processBusiness  the survivors, best first: 1 paid look-up each (Thorough: up to 3),
//                       plus the AI check in AI searches.
// It stops the moment the wanted number of leads is there.

const { scanBusinesses, enrichBusiness, secondLook, socialsAmong, aboutKey, isChain, isAreaEcho } = require('./serper-places');
const { findBusinessesPlaces } = require('./places-api');
const { findBusinessesOSM } = require('./osm');
const { findInstagram } = require('./instagram');
const { findPhone } = require('./phone-agent');
const { aiEnrich } = require('./ai-enrich');
const { siteAmong, listedSite, queue } = require('./own-site');
const { freeCheck, siteOfHandle, whereIs } = require('./free-check');
const { aiCheckBusiness } = require('./ai-extract');
const { isNameless } = require('./identity');
const memory = require('./memory');
const { tiktokFromResults } = require('./tiktok');
const { withTimeout, delay, getCountryCode, isTollFreeNumber, cleanUrl, verifyHandle } = require('./util');
const { q, rememberBusiness, nameKey, getBusinessCache, putBusinessCache } = require('../db');
const { v4: uuid } = require('uuid');

const DELAY = parseInt(process.env.SCRAPE_DELAY_MS || '300', 10);
const BUSINESS_BUDGET_MS = 180000; // per-business hard cap — generous so the FREE
// search fallback (throttled ~3s/req, 10-20s per fetch) never silently truncates
// a lookup; with a healthy Serper key steps return in 1-3s and this is never hit

const activeSearches = new Map();
// Returns true if the search was running in THIS process.
// Flipping `stopped` ends the search loop within ~150 ms; cancelling the
// context also aborts every Serper/AI request already in flight and refuses to
// start new ones — so nothing keeps spending credits after Stop.
function stopSearch(searchId) {
  const s = activeSearches.get(searchId);
  if (!s) return false;
  s.stopped = true;
  if (s.ctx) s.ctx.cancel();
  return true;
}

// Resolves the moment shouldStop() flips true. Raced against the workers so
// clicking Stop is honored even while (uninterruptible) network calls are
// still in flight — the abandoned call's result is just discarded when it
// eventually resolves.
//
// The returned promise carries a .cancel() the caller MUST call once the
// race is over, win or lose: a search that finishes normally (the common
// case — most searches are never stopped) means shouldStop() never becomes
// true, so the setInterval below would otherwise poll every 200ms FOREVER —
// one permanently-live timer leaked per search, for the life of the process.
function waitForStop(shouldStop, intervalMs = 200) {
  let timer;
  const promise = new Promise(resolve => {
    timer = setInterval(() => {
      if (shouldStop()) { clearInterval(timer); resolve(true); }
    }, intervalMs);
    if (timer.unref) timer.unref();
  });
  promise.cancel = () => clearInterval(timer); // safe to call even if already cleared
  return promise;
}

// Wraps the search in its context (meter + cancel switch + style) and saves
// what it cost when it ends, however it ends.
async function runSearch(searchConfig, broadcast) {
  const meter = require('./meter');
  const free = searchConfig.mode === 'free', mode = free || searchConfig.mode === 'efficient' ? 'efficient' : 'thorough'; // free: the owner's third style, 0 credits
  const wanted = searchConfig.limit_count || 20, ceiling = mode === 'efficient' ? 8 + 2.5 * wanted : 12 + 5 * wanted; // about twice a normal search
  const ctx = meter.createContext({ ceiling, searchId: searchConfig.id, mode, free, fresh: !!searchConfig.fresh, saver: !!searchConfig.saver,
    onSpend: usd => { if (searchConfig.user_id) q.addSearchCost.run({ user_id: searchConfig.user_id, usd }); }, // counted at once, so two searches side by side see each other
    spent: () => (q.getSearchCost.get(searchConfig.user_id) || {}).usd || 0, stop: searchConfig.stopAt, most: searchConfig.mostAt,
    onChange: (cost) => broadcast({ type: 'search_cost', searchId: searchConfig.id, mode: searchConfig.mode, cost }) });
  try {
    await meter.runWith(ctx, () => runSearchInner(searchConfig, broadcast, ctx));
    return { aiFailed: !!ctx.aiTried && !ctx.aiAnswered };
  } finally {
    ctx.flush();
    try { q.saveSearchMeter.run({ id: searchConfig.id, ...ctx.meter }); } catch (_) {}
  }
}

async function runSearchInner(searchConfig, broadcast, ctx) {
  const { id: searchId, user_id: userId, category, location, country, radius_km, limit_count, lat, lng, no_website_only, neighborhood, zip, city, aiMode, excludeNames } = searchConfig;
  const place = city || location, cityLabel = /^-?[\d.]+\s*,\s*-?[\d.]+$/.test(place) ? '' : place; // for the look-ups: a pin without a name is no city
  const targetCount = limit_count || 20;
  const isResearch = Array.isArray(excludeNames) && excludeNames.length > 0;

  const state = { stopped: false, finished: false, timeUp: false, ctx };
  activeSearches.set(searchId, state);
  const shouldStop = () => state.stopped || state.timeUp;
  // No search runs forever: with a slow source one could hold the customer's
  // screen for hours. When time is up it ends with what it has found.
  const minutes = Math.min(45, 10 + targetCount * (aiMode ? 0.8 : 0.5));
  const timer = setTimeout(() => { state.timeUp = true; ctx.cancel(); }, minutes * 60000);
  // Workers still winding down after Stop / after the target was reached must
  // not log, save or broadcast anything any more.
  const halted = () => shouldStop() || state.finished;
  const log = (msg, level = 'info') => { if (!state.finished || level === 'error') broadcast({ type: 'agent_log', searchId, level, message: msg }); };

  const markStopped = (leadsFound) => {
    state.finished = true;
    q.updateSearchStatus.run({ id: searchId, status: 'stopped', leads_found: leadsFound });
    broadcast({ type: 'agent_log', searchId, level: 'warn', message: '■ Search stopped by user.' });
    broadcast({ type: 'search_stopped', searchId, total: leadsFound });
  };

  log(`🚀 ${isResearch ? 'Researching' : 'Starting search'}: "${category}" in ${location}${country ? ', ' + country : ''}${isResearch ? ` (excluding ${excludeNames.length} already found)` : ''}`, 'success');
  let leadsFound = 0, failedInARow = 0, failed = []; // failed: could not be looked up, the search service did not answer
  const dead = () => failedInARow >= 5;              // it is gone: no use asking about everybody else

  // ── The waiting list ──
  const info = { seen: 0, withSite: 0, excluded: 0, answered: false };
  const source = findCandidates({ category, city: cityLabel, neighborhood, zip, country, lat, lng, radius_km, limit_count: targetCount, no_website_only, excludeNames, shouldStop: halted, info, log });
  const pool = [], busy = new Set();   // waiting, best first / being looked up
  let open = true, scanning = false, admitted = 0, failure = null;
  let sleepers = [];                   // workers with nothing to do right now
  const changed = () => { const all = sleepers; sleepers = []; for (const wake of all) wake(); };
  const nap = () => new Promise(wake => sleepers.push(wake));

  // A business with a phone number or a social page on its listing nearly always becomes a
  // lead. One without costs the same look-up and rarely does, so those wait till the end.
  const reachable = b => !!(b.phone || b.spare || b.instagramHint || b.tiktokHint || b.website);
  const chance = b => (b.out ? 0 : reachable(b) || b.email || b.facebook ? (b.checked ? 0.85 : 0.65) : 0.3);
  // On Google first, then from the free maps (first those the map is sure of and that have a number of
  // their own, no call centre); in each group those already looked up for another search first (free).
  // One that may have a website comes later.
  const rank = b => (reachable(b) ? 0 : b.email || b.facebook ? 20 : 30) + (b.possibleWebsite ? 5 : 0) + (b.known ? 0 : 1)
    + (b.extra ? (b.sure ? 2 : 4) + (!b.phone ? 6 : isTollFreeNumber(b.phone, getCountryCode(country)) ? 3 : 0) : 0);
  const expected = list => [...list].reduce((n, b) => n + chance(b), 0);
  const sort = () => pool.sort((a, b) => rank(a) - rank(b) || (a.dist ?? 1e9) - (b.dist ?? 1e9));

  const forget = (biz, reason, hadWebsite) => {
    log(`⏭️  Skipping ${biz.name} — ${reason}`, 'info');
    rememberBusiness(userId, category, cityLabel, biz, hadWebsite);
  };
  const checking = queue(8);
  const admit = (list) => {
    if (list.length && !admitted) log(`📋 Found ${list.length} businesses. Starting enrichment...`, 'success');
    for (const biz of list) {
      admitted++; pool.push(biz);
      biz.known = !ctx.fresh && memory.knows('/search', aboutKey('main', biz));
      biz.check = checking(async () => (halted() ? null : withTimeout(freeCheck(biz, { location: cityLabel, neighborhood, country }), 25000, null))).then((r) => {
        biz.checked = true;
        if (halted()) return;
        if (r && (r.chain || (r.website && no_website_only))) {
          biz.out = true; ctx.meter.skippedFree++; ctx.touch();
          if (pool.includes(biz)) pool.splice(pool.indexOf(biz), 1);
          forget(biz, r.chain ? 'part of a chain or a bigger organisation' : `already has a website (${r.website})`, !r.chain);
        } else if (r) {
          if (r.website) biz.website = r.website;
          biz.possibleWebsite = r.possible; biz.spare = r.phone; biz.triedHandle = r.handle; biz.latin = r.latin;
          biz.email = r.email; biz.facebook = r.facebook;
          if (r.instagram && !biz.instagramHint) biz.instagramHint = { handle: r.instagram, url: `https://www.instagram.com/${r.instagram}/` };
          if (r.tiktok && !biz.tiktokHint) biz.tiktokHint = r.tiktok;
          sort();
        }
        changed();
      });
    }
    sort();
  };
  // One more step of the source, in the background while others are looked up.
  const scan = async () => {
    scanning = true;
    try {
      const step = await source.next();
      if (step.done) open = false; else if (!halted()) admit(step.value.map(b => ({ ...b, instagramHint: b.instagramHint || null, searchedCategory: b.searchedCategory || category })));
    } catch (e) { open = false; failure = e; }
    scanning = false; changed();
  };
  // How many more look-ups may start without risking one too many.
  const wanted = () => targetCount - leadsFound - Math.ceil(expected(busy) - 0.01);
  const enough = () => expected(pool.filter(reachable)) + expected(busy) >= targetCount - leadsFound;
  const take = () => {
    if (wanted() <= 0) return null;
    const may = b => reachable(b) || (!open && !scanning);
    let i = pool.findIndex(b => may(b) && b.checked); // its free checks are done
    if (i < 0) i = pool.findIndex(may);
    return i < 0 ? null : pool.splice(i, 1)[0];
  };

  try {
    // Several businesses are checked at the same time (default 3) — each one
    // mostly waits on web requests, so this is ~3x faster than one by one.
    // Each business's log lines are buffered and printed together, so the live
    // log stays readable instead of interleaving three businesses.
    const CONCURRENCY = Math.max(1, Math.min(5, parseInt(process.env.SEARCH_CONCURRENCY, 10) || 3));
    const finishRun = () => { state.finished = true; ctx.cancel(); changed(); }; // target reached: cut off the other workers' in-flight requests
    const lookAt = async (biz) => {
      await biz.check;
      if (halted() || biz.out) return;
      log(`\n🔎 Analyzing: ${biz.name}`, 'info');
      broadcast({ type: 'agent_step', searchId, step: 'analyzing', businessName: biz.name });
      const lines = [];
      const bizLog = (msg, level = 'info') => { if (!halted()) lines.push([msg, level]); };

      // Overall hard cap per business — if anything drags, we move on.
      let lead = null;
      try {
        lead = await withTimeout(processBusiness(biz, { location: cityLabel, neighborhood, country, no_website_only, aiMode }, bizLog, halted), aiMode ? 150000 : BUSINESS_BUDGET_MS, null);
      } catch (e) {
        if (halted()) return;
        log(`⚠️  ${biz.name}: ${e.message}`, 'warn');
      }
      if (halted()) return; // stopped / finished while this business was in flight → discard everything
      if (lines.length) log(`— ${biz.name} —\n` + lines.map(([m]) => m.trim()).filter(Boolean).join('\n'), 'info');

      if (!lead) { log(`⏭️  Skipped ${biz.name} (timed out or no data)`, 'warn'); return; }
      // Another worker may have reached the target while this one was busy:
      // don't save an extra lead, and don't remember it (it stays findable).
      if (!lead.skip && leadsFound >= targetCount) return;
      // Remember it either way (saved lead OR deliberately skipped) so a later
      // "find more" scan of this area never spends time on it again.
      if (lead.transient && biz.enrichFailed) {
        failedInARow++;
        if (failed.push(biz) >= 3 && failedInARow >= 3 && !aiMode && !ctx.saver) {
          // Better a list with a note on it than nothing. (An AI search has nothing to read then, and is given back.)
          log('💡 Google look-ups are not answering right now, so this search goes on with quick checks only. Look a business up on Google before you write to it.', 'warn');
          ctx.saver = true;
        }
        if (ctx.saver) { for (const b of failed) { b.enrichFailed = false; pool.push(b); } failed = []; failedInARow = 0; sort(); }
        else log(`⏭️  Skipping ${biz.name} — ${lead.reason}`, 'info');
        return;
      }
      failedInARow = 0;
      if (lead.transient) { log(`⏭️  Skipping ${biz.name} — ${lead.reason}`, 'info'); return; }
      if (lead.skip) { forget(biz, lead.reason, /already has a website/.test(lead.reason || '')); return; }
      rememberBusiness(userId, category, cityLabel, biz, false);

      for (const k of ['website', 'possibleWebsite', 'photoUrl', 'mapsUrl', 'instagramUrl', 'tiktokUrl', 'facebookUrl']) lead[k] = cleanUrl(lead[k]);
      const leadId = uuid();
      q.insertLead.run(toRow(leadId, searchId, cityLabel, category, lead));
      leadsFound++;
      log(`🏆 Score ${lead.aiScore}/10 — ${lead.name} saved`, lead.aiScore >= 7 ? 'success' : 'info');
      broadcast({ type: 'lead_found', searchId, lead: { id: leadId, ...lead, city: cityLabel, searchId } });
      if (leadsFound >= targetCount) { log(`🎯 Reached target of ${targetCount} leads.`, 'success'); finishRun(); return; }
      await delay(DELAY);
    };
    const worker = async () => {
      for (;;) {
        if (halted() || dead() || leadsFound >= targetCount) return;
        if (open && !scanning && !enough()) scan();
        const biz = take();
        if (biz) {
          busy.add(biz);
          try { await lookAt(biz); } finally { busy.delete(biz); changed(); }
        } else if (!scanning && !busy.size) {
          if (!open) return;           // nothing left to look at
          await scan();                // only long shots are waiting: ask for something better first
        } else if (!open && !scanning && !pool.length) return;
        else await nap();
      }
    };
    // Race the workers against Stop: pressing Stop ends the search within
    // ~150 ms even while businesses are mid-lookup (their requests are aborted
    // and their results discarded) — it no longer waits for them to finish.
    const stopWatcher = waitForStop(shouldStop, 150);
    try { await Promise.race([Promise.all(Array.from({ length: CONCURRENCY }, worker)), stopWatcher]); }
    finally { stopWatcher.cancel(); }
    if (state.stopped) { markStopped(leadsFound); return; }
    if (!leadsFound && failure) throw failure;
    if (!leadsFound && failed.length) throw new Error('the search service was unavailable');
    if (dead()) log('⚠️  The search service stopped answering, so this search ends early.', 'warn');
    if (state.timeUp) {
      if (!admitted) throw new Error('the search took too long');
      log('⏱️ Time limit reached. Finishing with what was found so far.', 'warn');
    }
    const nothing = !admitted && !info.withSite;
    if (nothing) log(isResearch ? '❌  No NEW businesses found within this radius — everything nearby was already in your list. Try increasing the radius.' : '❌  No businesses found. Try a different category or location.', 'error');
    else if (!admitted) log(`🌐 All ${info.withSite} found nearby already show a website on Google Maps`);
    state.finished = true;

    q.updateSearchStatus.run({ id: searchId, status: 'done', leads_found: leadsFound });
    if (!nothing) broadcast({ type: 'agent_log', searchId, level: 'success', message: `\n✅ Search complete — ${leadsFound} leads saved` });
    broadcast({ type: 'search_complete', searchId, total: leadsFound, researchMode: isResearch, ...(nothing ? { noNewResults: isResearch } : {}) });
  } catch (err) {
    log(err.plain ? `❌ ${err.message}` : `❌ The search failed: ${err.message}`, 'error');
    q.updateSearchStatus.run({ id: searchId, status: 'error', leads_found: leadsFound });
    broadcast({ type: 'search_error', searchId, error: err.message, plain: !!err.plain });
  } finally {
    clearTimeout(timer);
    activeSearches.delete(searchId);
    source.return().catch(() => {}); // no further steps
  }
}

// ── Where candidates come from ───────────────────────────────────────────────

// Hands over lists of businesses, one step at a time. The next step is only taken while the
// search still needs more, so nobody pays for a list that is thrown away.
async function* findCandidates({ category, city, neighborhood, zip, country, lat, lng, radius_km, limit_count: want, no_website_only, log, excludeNames, shouldStop, info }) {
  // "Research this area" support: drop anything already found in an earlier
  // round for this same spot BEFORE it is looked up — that both keeps the list
  // additive-only and avoids paying again for a business we already have.
  // nameKey is Unicode-aware (Arabic/Chinese/accented names survive); the old
  // normalizeForMatch stripped every non-ASCII letter so such names never matched.
  const excludeSet = new Set((excludeNames || []).map(nameKey).filter(Boolean));
  const exclude = name => excludeSet.has(nameKey(name));
  const dropExcluded = (list) => {
    const kept = list.filter(b => !exclude(b.name)), dropped = list.length - kept.length;
    if (dropped) log(`🔁 Research mode: skipped ${dropped} already-found business${dropped > 1 ? 'es' : ''}.`);
    info.seen += list.length; info.excluded += dropped;
    return kept;
  };

  // 1. Google Places API (PRIMARY when a key is set) — returns the authoritative
  //    phone + website straight from Google Maps (the data you see in the app).
  //    It returns the nearest/top-ranked N, so the already known ones are asked for on top.
  if (process.env.GOOGLE_PLACES_API_KEY && !require('./meter').isFree()) {
    try {
      const b = dropExcluded(await findBusinessesPlaces({ category, city, neighborhood, zip, country, lat: lat || null, lng: lng || null, radius_km: radius_km || 5, limit: Math.min(want + excludeSet.size, 150), log }));
      info.answered = true;
      if (b.length) { yield b; return; }
    } catch (e) { log(`⚠️  Google Places failed (${e.message}) — falling back.`, 'warn'); }
  }
  if (shouldStop()) return;

  // 2. Google Maps views through Serper, with the free maps in between.
  try {
    const scan = { seen: 0, withSite: 0, excluded: 0, answered: false };
    try {
      for await (const list of scanBusinesses({ category, city, neighborhood, zip, country, lat, lng, radiusKm: radius_km || 10, limit: want, noWebsiteOnly: !!no_website_only, exclude, thrifty: require('./meter').isSaver(), info: scan, log })) yield list;
    } finally {
      for (const k of ['seen', 'withSite', 'excluded']) info[k] += scan[k];
      info.answered = info.answered || scan.answered;
    }
    if (info.seen) return;
  } catch (e) { log(`⚠️  Serper Places failed: ${e.message}`, 'warn'); }
  if (shouldStop()) return;

  // 3. OpenStreetMap (last resort). Unlike the other two paths, OSM does no
  //    chain filtering of its own — apply the same isChain gate here so a
  //    Starbucks never reaches the pipeline through this route.
  log('⚠️  Falling back to OpenStreetMap...', 'warn');
  try {
    const loc = [neighborhood, city].filter(Boolean).join(', ') || zip || city;
    const raw = await findBusinessesOSM({ category, location: loc, country, lat: lat || null, lng: lng || null, radius_km: radius_km || 5, limit: want * 2 + excludeSet.size, noWebsiteOnly: false, log });
    info.answered = true;
    const b = dropExcluded(raw.filter(x => {
      if (isChain(x.name, category)) { log(`⏭️  Chain skipped: ${x.name}`); return false; }
      if (isAreaEcho(x.name, `${neighborhood || ''} ${zip || ''} ${city || ''} ${country || ''}`)) { log(`⏭️  Map label skipped: ${x.name}`); return false; }
      return true;
    }).slice(0, want * 2 + excludeSet.size)); // extras are free: the loop stops at the target, and skips (website/no contact) need replacements
    if (b.length) yield b;
  } catch (e) {
    if (e.plain && !info.answered) throw e;
    log(`⚠️  OpenStreetMap also failed: ${e.message}`, 'warn');
  }

  if (!info.answered && !shouldStop()) throw new Error('no search source answered');
}

// ── Per-business pipeline ────────────────────────────────────────────────────

// Lean per-business pipeline — only what the goal needs (phone, Instagram,
// location, website yes/no). No AI website grading, AI scoring, LinkedIn, or
// paid email lookups. The free checks are already done (see freeCheck).
async function processBusiness(biz, { location, neighborhood, country, no_website_only, aiMode }, log, shouldStop) {
  const meter = require('./meter');
  // tight: one look-up at most. saver: none at all (an AI search keeps its one, the AI reads
  // it, until the customer's safety limit is reached).
  const efficient = meter.isEfficient(), tight = () => efficient || meter.isSaver(), saver = meter.isSaver() && (!aiMode || meter.isOverLimit());
  let ig = { handle: null, followers: null, posts: null, postsPerMonth: null, lastPost: null, bio: null, phoneFromBio: null, emailFromBio: null, url: null };
  let tiktok = { handle: null, url: null };
  let possibleWebsite = biz.possibleWebsite || null;
  let cachedEmail = null;
  let cacheAgeMs = 0;
  let fromCache = false;
  let learned = false;                       // did we actually look this business up (so it is worth caching)?
  const cc = getCountryCode(country);
  const where = whereIs(biz, { location, neighborhood, country });
  const last9 = p => String(p || '').replace(/\D/g, '').slice(-9);
  const listed = biz.extra ? '' : last9(biz.phone); // the number on its own Google listing, before any other page is read
  const hasSite = () => ({ skip: true, reason: `already has a website (${biz.website})` });
  const saveCache = () => {
    if (!learned || fromCache || shouldStop() || biz.enrichFailed) return;
    putBusinessCache(biz.name, location, country, {
      website: biz.website || null, phone: biz.phone || null,
      ig: ig.handle ? { handle: ig.handle, url: ig.url, followers: ig.followers, bio: ig.bio } : null,
      tiktok: tiktok.handle || null, facebook: biz.facebook || null, possibleWebsite, email: ig.emailFromBio || biz.emailSeen || null, v: 3,
    });
  };

  // Order matters for speed and cost: the CHEAP checks come first, so a business
  // that turns out to have a website is dropped before any AI or extra search.

  // 0 — Google Maps already shows a website for it: with the "only businesses
  //     without a website" filter that settles it for FREE (no credit, no AI).
  if (no_website_only && biz.website) { meter.addSkippedFree(); return hasSite(); }

  // 0b — Efficient mode reuses what we learned in the last 30 days (0 credits).
  // Not with AI: it needs the search results themselves (they are remembered too, so still 0 credits).
  if (efficient && !aiMode) {
    let c = getBusinessCache(biz.name, location, country);
    // Saved before websites (v2) or accounts and numbers (v3) were checked well? Then they may be those of the
    // shop next door, and the business is looked up again (most often from memory, so free).
    if (c && !(c.v >= 3)) {
      const handle = c.ig && c.ig.handle, local = biz.local || { foreign: () => false, elsewhere: () => false };
      if ((handle && /[a-z]{3}/i.test(biz.name) && !verifyHandle(handle, biz.name, where.area)) || local.foreign(c.phone) || local.elsewhere(c.ig && c.ig.bio)) c = null;
      else if (c.website && !(c.v >= 2) && !(await withTimeout(siteAmong(biz, [{ title: biz.name, link: c.website }], where), 15000, {})).confirmed) c = null;
    }
    if (c) {
      fromCache = true; meter.addCacheHit();
      log('♻️ Reused recent lookup (0 credits)');
      if (!(c.v >= 3) && c.ig && String(c.tiktok).toLowerCase() === String(c.ig.handle).toLowerCase()) c.tiktok = null; // read off the Instagram result, most likely
      if (c.website) biz.website = c.website;
      if (c.phone && !biz.phone) biz.phone = c.phone;
      if (c.ig && c.ig.handle) biz.instagramHint = c.ig;
      if (c.tiktok) biz.tiktokHint = c.tiktok;
      biz.facebook = biz.facebook || c.facebook;
      possibleWebsite = c.possibleWebsite || possibleWebsite;
      cachedEmail = c.email || null;
      cacheAgeMs = c._ageMs || 0;
      if (no_website_only && biz.website) return hasSite();
    }
  }

  // 1 — ONE paid look-up (website, phone, Instagram and TikTok; the results are kept for later steps).
  if (!fromCache && !biz.fromPlaces) {
    if (!await withTimeout(enrichBusiness(biz, location, country, log, { memoryOnly: saver }), 30000, null)) biz.enrichFailed = true; // took too long: not checked
    // Search service down / out of credit: we could not actually check this
    // business, so say so instead of saving it as a confident "no website".
    if (biz.enrichFailed) return { skip: true, transient: true, reason: 'could not check it right now (search service unavailable) — will be retried next scan' };
    learned = !biz.notLooked;
  } else if (!fromCache) learned = true;
  if (shouldStop()) return null;
  if (no_website_only && biz.website) { saveCache(); return hasSite(); }
  // From a free map, and Google has never heard of it: closed, most likely.
  if (biz.extra && biz.onGoogle === false) return { skip: true, reason: 'nothing on Google about it, it may be closed' };

  // 1b — an own website Google Maps doesn't show (a result with their name in the address,
  // or their e-mail address on a directory). Its page is read first. No credits.
  const ownSite = async (results) => {
    if (biz.website || !results.length) return;
    const own = await withTimeout(siteAmong(biz, results, where, log), 20000, { confirmed: null, possible: null });
    if (own.confirmed) biz.website = own.confirmed;
    else possibleWebsite = own.possible || possibleWebsite;
  };
  if (!fromCache) await ownSite(biz._results || []);
  if (shouldStop()) return null;
  if (no_website_only && biz.website) { saveCache(); return hasSite(); }

  // 1c — Thorough: a second look-up for the Instagram, the TikTok and whatever else is missing.
  if (!biz.tiktokHint) biz.tiktokHint = (tiktokFromResults(socialsAmong(biz, biz._results), biz.name, log, where.area) || {}).handle || null;
  if (!tight() && !biz.notLooked && (!biz.instagramHint || !biz.tiktokHint)) {
    const before = (biz._results || []).length;
    await withTimeout(secondLook(biz, location, country, log), 25000, biz);
    if (shouldStop()) return null;
    await ownSite((biz._results || []).slice(before));
    if (shouldStop()) return null;
    if (no_website_only && biz.website) { saveCache(); return hasSite(); }
  }

  // 2 — Instagram and TikTok: what the look-ups showed, no searches of their own.
  ig = await withTimeout(
    findInstagram({ name: biz.name, city: location, country, websiteUrl: biz.website, hint: biz.instagramHint, noSearch: true }, log),
    30000, ig);
  if (ig.handle) log(`📸 @${ig.handle} — ${ig.followers?.toLocaleString() || '?'} followers`);
  if (!biz.phone && ig.phoneFromBio) biz.phone = ig.phoneFromBio;
  if (biz.tiktokHint) { const h = String(biz.tiktokHint).replace(/^@/, ''); tiktok = { handle: h, url: `https://www.tiktok.com/@${h}` }; }
  if (shouldStop()) return null;

  // 2a — its name there often is its web address too. Free, and only for a name not tried before.
  const addressOfHandle = async () => {
    const handle = ig.handle || tiktok.handle;
    if (biz.website || !handle || handle === biz.triedHandle) return;
    biz.triedHandle = handle;
    const own = await siteOfHandle(biz, handle, { location, neighborhood, country });
    if (own.website) { biz.website = own.website; learned = true; fromCache = false; }
    else possibleWebsite = possibleWebsite || own.possible || null;
  };
  await addressOfHandle();
  if (shouldStop()) return null;
  if (no_website_only && biz.website) { saveCache(); return hasSite(); }

  // 2b — AI deep research: one small AI request reads the results and checks everything found.
  let aiWhy = '';
  if (aiMode && (biz._results || []).length) {
    log('🤖 AI is checking this business…');
    const x = await withTimeout(aiCheckBusiness({ name: biz.name, category: biz.category, address: biz.address, city: location, country, phone: biz.phone, instagram: ig.handle, tiktok: tiktok.handle, results: biz._results }, log), 25000, null);
    if (shouldStop()) return null;
    if (x) {
      if (x.big) { log('🤖 A big brand, not a small business'); return { skip: true, reason: 'the AI says it is a big brand or chain' }; }
      if (x.website && !biz.website) { // it only saw a line of text: the page is read before the business is dropped
        const theirs = await withTimeout(listedSite(x.website, biz, where), 15000, 'maybe');
        if (shouldStop()) return null;
        if (theirs === 'no') possibleWebsite = x.website; // it speaks of somebody else, or does not open
        else { biz.website = x.website; if (no_website_only) { saveCache(); return hasSite(); } }
      }
      if (biz.phone && !x.phoneOk && last9(biz.phone) !== listed) { log(`🤖 ${biz.phone} belongs to somebody else`); biz.phone = null; biz.phoneOnGoogle = false; ig.phoneFromBio = null; }
      if (x.phone && (!biz.phone || (isTollFreeNumber(biz.phone, cc) && !isTollFreeNumber(x.phone, cc)))) { biz.phone = x.phone; log(`📞 ${x.phone}`); }
      if (ig.handle && !x.instagramOk) { log(`🤖 @${ig.handle} is somebody else`); ig = { ...ig, handle: null, url: null, followers: null, posts: null, bio: null, phoneFromBio: null, emailFromBio: null }; }
      if (x.instagram && !ig.handle) { ig.handle = x.instagram; ig.url = `https://www.instagram.com/${x.instagram}/`; log(`📸 @${x.instagram}`); }
      if (tiktok.handle && !x.tiktokOk) tiktok = { handle: null, url: null };
      if (x.tiktok && !tiktok.handle) tiktok = { handle: x.tiktok, url: `https://www.tiktok.com/@${x.tiktok}` };
      aiWhy = x.why;
      await addressOfHandle();
      if (shouldStop()) return null;
      if (no_website_only && biz.website) { saveCache(); return hasSite(); }
    }
  }

  // 3 — phone. The free map's number first, then (Thorough) one look-up for it, then the AI.
  const direct = () => !!biz.phone && !isTollFreeNumber(biz.phone, cc);
  if (!direct() && biz.spare && (!biz.phone || !isTollFreeNumber(biz.spare, cc))) { biz.phone = biz.spare; log(`📞 ${biz.phone} (free map)`); }
  if (!direct() && !tight() && !biz.notLooked) {
    log('📞 Looking for a direct number…');
    const known = { name: biz.name, city: location, country, website: biz.website, results: biz._results, local: biz.local };
    let found = await withTimeout(findPhone({ ...known, address: biz.address, cid: biz.cid, lat: biz.lat, lng: biz.lng }, log), 40000, null);
    if (shouldStop()) return null;
    if (!found && aiMode) {
      log('🤖 AI deep research for the missing phone…');
      const r = await withTimeout(aiEnrich({ ...known, instagramHandle: ig.handle }, log), 45000, null);
      if (r) {
        found = r.phone;
        if (r.website) await ownSite([{ title: biz.name, link: r.website }]);
        if (r.instagram && !ig.handle) { ig.handle = r.instagram; ig.url = `https://www.instagram.com/${r.instagram}/`; log(`📸 @${ig.handle}`); }
        if (r.tiktok && !tiktok.handle) { tiktok = { handle: r.tiktok, url: `https://www.tiktok.com/@${r.tiktok}` }; log(`🎵 @${r.tiktok}`); }
      }
      if (no_website_only && biz.website) { saveCache(); return hasSite(); }
    }
    if (found) { biz.phone = found; log(`📞 Found: ${found}`); }
  }
  if (shouldStop()) return null;
  saveCache();

  const phone = biz.phone || ig.phoneFromBio || null;

  // 4 — website: a real own-domain found during enrichment means they already
  //     have a site (no extra fetch / no AI). That's the only disqualifier.
  const hasWebsite = !!biz.website;
  log(hasWebsite ? `🌐 Has a website: ${biz.website}` : '🚫 No website found');
  if (no_website_only && hasWebsite) return hasSite();

  // 5 — email: from the IG bio, a page about them, or the free map; 6 — must be reachable somehow.
  const email = ig.emailFromBio || biz.emailSeen || cachedEmail || biz.email || null, facebook = biz.facebook || null;
  if (!(phone || email || ig.handle || tiktok.handle || facebook || biz.website)) {
    return { skip: true, transient: !!biz.notLooked, reason: 'no contact info found' };
  }

  // 6b — FRESHNESS GUARD. Memory makes repeat searches nearly free, but what it
  // remembers can be weeks old (a business may have launched a website since).
  // Only the few businesses about to be SHOWN as leads are re-checked, with one
  // fresh lookup each — instead of paying again for every candidate.
  const memAge = Math.max(biz._memAgeMs || 0, cacheAgeMs || 0);
  const VERIFY_MS = (parseFloat(process.env.VERIFY_AFTER_DAYS) > 0 ? parseFloat(process.env.VERIFY_AFTER_DAYS) : 21) * 864e5;
  if (!saver && !meter.isFresh() && memAge > VERIFY_MS && no_website_only && !biz.website && !biz.fromPlaces) {
    log(`🔄 Re-checking before showing (saved answer is ${Math.round(memAge / 864e5)} days old)…`);
    const probe = { name: biz.name, category: biz.category, cid: biz.cid, lat: biz.lat, lng: biz.lng, website: null, phone: null };
    await withTimeout(enrichBusiness(probe, location, country, () => {}, { fresh: true }), 20000, probe);
    let site = probe.enrichFailed ? null : probe.website;
    if (!site && !probe.enrichFailed && (probe._results || []).length) {
      const own = await withTimeout(siteAmong(biz, probe._results, where), 15000, { confirmed: null });
      site = own.confirmed || null;
    }
    if (site) {
      biz.website = site; learned = true; fromCache = false; saveCache();
      return { skip: true, reason: `already has a website (${site}) — found on re-check` };
    }
    if (!probe.enrichFailed) { learned = true; fromCache = false; saveCache(); } // still none: refresh the saved answer too
  }

  // 7 — simple, free score: no website + reachable = hottest lead.
  // A number read off some other page may belong to another business.
  const phoneSource = !phone ? null : biz.phoneOnGoogle || (listed && last9(phone) === listed) ? 'listing' : biz.extra && biz.notLooked ? 'map' : 'web';
  const area = [location, country, biz.address].filter(Boolean).join(' ');
  const callCentre = !!phone && isTollFreeNumber(phone, cc); // a 9200 line: a bigger company, and WhatsApp cannot reach it
  const nameless = !aiWhy && !hasWebsite && isNameless(biz.name, area);
  const unseen = biz.extra && biz.notLooked; // from a free map, and nobody looked at Google
  const aiScore = hasWebsite ? 4 : callCentre || nameless ? 5
    : phone ? (phoneSource === 'listing' ? 9 : unseen && biz.sure ? 7 : 6)
      : ig.handle || tiktok.handle ? (unseen ? 6 : 7) : 5;
  const marketingScore = Math.min(10, (ig.handle ? (ig.followers && ig.followers > 5000 ? 6 : 4) : 0) + (tiktok.handle ? 3 : 0) + (facebook ? 2 : 0)) || 2;
  const bits = [aiWhy || (hasWebsite ? 'Already has a website' : nameless ? 'No website found, but the name is too general to be sure. Look at Google first'
    : unseen && !biz.sure ? 'No website on its map listing. Look at Google first, it may have closed'
      : biz.notLooked ? 'No website on its map listing. Look at Google first to be sure' : 'No website — prime candidate to build one')];
  if (callCentre) bits.push('it uses a call-centre number, so it may be a bigger company');
  if (phone) bits.push(phoneSource === 'listing' ? 'phone number is on its Google listing' : phoneSource === 'map' ? 'phone number is on its map listing' : 'phone number came from another page, so check it first');
  if (ig.handle) bits.push(`on Instagram${ig.followers ? ` (${ig.followers.toLocaleString()} followers)` : ''}`);
  if (tiktok.handle) bits.push('on TikTok');
  if (facebook) bits.push('on Facebook');

  return {
    name: biz.name, category: biz.category, address: biz.address, phone,
    website: biz.website, websiteStatus: hasWebsite ? 'good' : 'none',
    websiteSummary: hasWebsite ? 'Has a website.' : 'No website found.',
    rating: biz.rating, reviewCount: biz.reviewCount,
    instagramHandle: ig.handle, instagramFollowers: ig.followers, instagramPosts: ig.posts,
    instagramPostsPerMonth: ig.postsPerMonth, instagramLastPost: ig.lastPost,
    instagramBio: ig.bio, instagramUrl: ig.url,
    tiktokHandle: tiktok.handle, tiktokUrl: tiktok.url, facebookUrl: facebook,
    linkedinCompanyUrl: null, ownerName: null, ownerLinkedinUrl: null,
    email, ownerPhone: null,
    aiScore, marketingScore, aiReasoning: bits.join('; '), outreachMessage: null,
    mapsUrl: biz.mapsUrl, lat: biz.lat, lng: biz.lng, photoUrl: biz.photoUrl || null,
    possibleWebsite: hasWebsite ? null : possibleWebsite, phoneSource,
  };
}

// Map a finished lead onto the DB insert parameters.
function toRow(id, searchId, city, category, lead) {
  return {
    id, search_id: searchId, name: lead.name, category: lead.category || category, city,
    address: lead.address || null, phone: lead.phone || null, website: lead.website || null,
    website_status: lead.websiteStatus || 'none', rating: lead.rating || null, review_count: lead.reviewCount || 0,
    instagram_handle: lead.instagramHandle || null, instagram_followers: lead.instagramFollowers || null,
    instagram_posts: lead.instagramPosts || null, instagram_posts_per_month: lead.instagramPostsPerMonth || null,
    instagram_last_post: lead.instagramLastPost || null, instagram_bio: lead.instagramBio || null,
    instagram_url: lead.instagramUrl || null,
    tiktok_handle: lead.tiktokHandle || null, tiktok_url: lead.tiktokUrl || null, facebook_url: lead.facebookUrl || null,
    linkedin_company_url: lead.linkedinCompanyUrl || null,
    linkedin_owner_name: lead.ownerName || null, linkedin_owner_url: lead.ownerLinkedinUrl || null,
    email: lead.email || null, owner_email: null, owner_phone: lead.ownerPhone || null,
    ai_score: lead.aiScore || 0, marketing_score: lead.marketingScore || 0,
    ai_reasoning: lead.aiReasoning || null, outreach_message: lead.outreachMessage || null,
    maps_url: lead.mapsUrl || null, lat: lead.lat || null, lng: lead.lng || null, photo_url: lead.photoUrl || null,
    possible_website: lead.possibleWebsite || null, phone_source: lead.phoneSource || null,
  };
}

module.exports = { runSearch, stopSearch };
