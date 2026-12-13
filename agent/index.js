// Main agent orchestrator.
//
// Per business (strict order, every step hard-timeout-bounded so it can never
// hang — one business takes seconds, not minutes):
//   1. /places discovery  → name, coords, rating, reviews
//   2. enrich (1 /search)  → website, phone, address, Instagram hint
//   3. website analyze     → good/basic/outdated/menu_only/social/linktree/none
//   4. instagram           → verified handle + followers + bio (phone/email from bio)
//   5. linkedin            → company + owner (verified match only)
//   6. email               → IG bio / website / Hunter
//   7. phone cascade + AI score + save (skip chains & zero-contact leads)

const { findBusinessesSerper, enrichBusiness, backfillWebsitePhone, isChain, isAreaEcho } = require('./serper-places');
const { findBusinessesPlaces } = require('./places-api');
const { findBusinessesOSM } = require('./osm');
const { findInstagram } = require('./instagram');
const { findPhone: phoneAgentFind } = require('./phone-agent');
const { aiEnrich } = require('./ai-enrich');
const { findOwnSite } = require('./own-site');
const { findTikTok } = require('./tiktok');
const { withTimeout, delay, getCountryCode, isTollFreeNumber, normalizeForMatch } = require('./util');
const { q, rememberBusiness, nameKey } = require('../db');
const { v4: uuid } = require('uuid');

const DELAY = parseInt(process.env.SCRAPE_DELAY_MS || '300', 10);
const BUSINESS_BUDGET_MS = 180000; // per-business hard cap — generous so the FREE
// search fallback (throttled ~3s/req, 10-20s per fetch) never silently truncates
// a lookup; with a healthy Serper key steps return in 1-3s and this is never hit

const activeSearches = new Map();
function stopSearch(searchId) {
  const s = activeSearches.get(searchId);
  if (s) s.stopped = true;
}

// Resolves the moment shouldStop() flips true. Raced against discover() so
// clicking Stop is honored even while the (uninterruptible) Places/Serper/OSM
// network calls are still in flight — the abandoned call's result is just
// discarded when it eventually resolves, checked via shouldStop() again below.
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

async function runSearch(searchConfig, broadcast) {
  const { id: searchId, user_id: userId, category, location, country, radius_km, limit_count, lat, lng, no_website_only, neighborhood, zip, city, aiMode, excludeNames } = searchConfig;
  const cityLabel = city || location; // display/enrichment city
  const targetCount = limit_count || 20;
  const isResearch = Array.isArray(excludeNames) && excludeNames.length > 0;

  const state = { stopped: false };
  activeSearches.set(searchId, state);
  const shouldStop = () => state.stopped;
  const log = (msg, level = 'info') => broadcast({ type: 'agent_log', searchId, level, message: msg });

  const markStopped = (leadsFound) => {
    q.updateSearchStatus.run({ id: searchId, status: 'stopped', leads_found: leadsFound });
    log('■ Search stopped by user.', 'warn');
    broadcast({ type: 'search_stopped', searchId, total: leadsFound });
  };

  log(`🚀 ${isResearch ? 'Researching' : 'Starting search'}: "${category}" in ${location}${country ? ', ' + country : ''}${isResearch ? ` (excluding ${excludeNames.length} already found)` : ''}`, 'success');
  let leadsFound = 0;

  try {
    const stopWatcher = waitForStop(shouldStop);
    let businesses;
    try {
      businesses = await Promise.race([
        discover({ category, city: cityLabel, neighborhood, zip, country, lat, lng, radius_km, limit_count, log, excludeNames, shouldStop }),
        stopWatcher.then(() => null), // null = "gave up waiting", not "found zero"
      ]);
    } finally {
      stopWatcher.cancel(); // must run whether the race resolved OR discover() threw
    }

    if (businesses === null || shouldStop()) { markStopped(0); return; }

    if (!businesses.length) {
      if (isResearch) {
        log(`❌  No NEW businesses found within this radius — everything nearby was already in your list. Try increasing the radius.`, 'error');
      } else {
        log('❌  No businesses found. Try a different category or location.', 'error');
      }
      q.updateSearchStatus.run({ id: searchId, status: 'done', leads_found: 0 });
      broadcast({ type: 'search_complete', searchId, total: 0, researchMode: isResearch, noNewResults: isResearch });
      return;
    }

    log(`📋 Found ${businesses.length} businesses. Starting enrichment...`, 'success');

    // Several businesses are checked at the same time (default 3) — each one
    // mostly waits on web requests, so this is ~3x faster than one by one.
    // Each business's log lines are buffered and printed together, so the live
    // log stays readable instead of interleaving three businesses.
    const CONCURRENCY = Math.max(1, Math.min(5, parseInt(process.env.SEARCH_CONCURRENCY, 10) || 3));
    let next = 0;
    let stopped = false;
    const worker = async () => {
      for (;;) {
        if (shouldStop()) { stopped = true; return; }
        if (leadsFound >= targetCount) return;
        const biz = businesses[next++];
        if (!biz) return;

        log(`\n🔎 Analyzing: ${biz.name}`, 'info');
        broadcast({ type: 'agent_step', searchId, step: 'analyzing', businessName: biz.name });
        const lines = [];
        const bizLog = (msg, level = 'info') => lines.push([msg, level]);

        // Overall hard cap per business — if anything drags, we move on.
        const lead = await withTimeout(processBusiness(biz, { location: cityLabel, country, category, no_website_only, aiMode }, bizLog, shouldStop), aiMode ? 150000 : BUSINESS_BUDGET_MS, null);
        if (lines.length) log(`— ${biz.name} —\n` + lines.map(([m]) => m.trim()).filter(Boolean).join('\n'), 'info');

        if (!lead) { log(`⏭️  Skipped ${biz.name} (timed out or no data)`, 'warn'); continue; }
        // Another worker may have reached the target while this one was busy:
        // don't save an extra lead, and don't remember it (it stays findable).
        if (!lead.skip && leadsFound >= targetCount) return;
        // Remember it either way (saved lead OR deliberately skipped) so a later
        // "find more" scan of this area never spends time on it again.
        if (!lead.transient) rememberBusiness(userId, category, cityLabel, biz, !!lead.skip && /already has a website/.test(lead.reason || ''));
        if (lead.skip) { log(`⏭️  Skipping ${biz.name} — ${lead.reason}`, 'info'); continue; }

        const leadId = uuid();
        q.insertLead.run(toRow(leadId, searchId, cityLabel, category, lead));
        leadsFound++;
        log(`🏆 Score ${lead.aiScore}/10 — ${lead.name} saved`, lead.aiScore >= 7 ? 'success' : 'info');
        broadcast({ type: 'lead_found', searchId, lead: { id: leadId, ...lead, city: cityLabel, searchId } });
        if (leadsFound >= targetCount) { log(`🎯 Reached target of ${targetCount} leads.`, 'success'); return; }
        await delay(DELAY);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    if (stopped || shouldStop()) { markStopped(leadsFound); return; }

    q.updateSearchStatus.run({ id: searchId, status: 'done', leads_found: leadsFound });
    log(`\n✅ Search complete — ${leadsFound} leads saved`, 'success');
    broadcast({ type: 'search_complete', searchId, total: leadsFound, researchMode: isResearch });
  } catch (err) {
    log(`❌ Fatal error: ${err.message}`, 'error');
    q.updateSearchStatus.run({ id: searchId, status: 'error', leads_found: leadsFound });
    broadcast({ type: 'search_error', searchId, error: err.message });
  } finally {
    activeSearches.delete(searchId);
  }
}

// ── Discovery with fallbacks ─────────────────────────────────────────────────

async function discover({ category, city, neighborhood, zip, country, lat, lng, radius_km, limit_count, log, excludeNames, shouldStop = () => false }) {
  const tag = b => b.map(x => ({ ...x, instagramHint: x.instagramHint || null, searchedCategory: x.searchedCategory || category }));

  // "Research this area" support: drop anything already found in an earlier
  // round for this same spot BEFORE it reaches enrichment — that both keeps
  // the list additive-only and avoids re-spending Serper credits re-checking
  // a business we already have. If a whole path's results turn out to be
  // entirely-already-seen, fall through to the next path (a wider net may
  // still turn up something genuinely new nearby) instead of stopping.
  // nameKey is Unicode-aware (Arabic/Chinese/accented names survive); the old
  // normalizeForMatch stripped every non-ASCII letter so such names never matched.
  const excludeSet = new Set((excludeNames || []).map(nameKey).filter(Boolean));
  // The finders return the NEAREST/top-ranked N. If we only ask for N and N of
  // them are already known, a repeat scan would show nothing new even though
  // plenty more exist further down the list. So ask for N + (known count),
  // capped, and let dropExcluded() remove the known ones.
  const want = limit_count || 20;
  const fetchLimit = Math.min(want + excludeSet.size, 150);
  const dropExcluded = (list) => {
    if (!excludeSet.size) return list;
    const kept = list.filter(b => !excludeSet.has(nameKey(b.name)));
    const dropped = list.length - kept.length;
    if (dropped) log(`🔁 Research mode: skipped ${dropped} already-found business${dropped > 1 ? 'es' : ''}.`);
    return kept;
  };

  // 1. Google Places API (PRIMARY when a key is set) — returns the authoritative
  //    phone + website straight from Google Maps (the data you see in the app),
  //    which Serper does not expose. This is what makes the numbers correct.
  if (process.env.GOOGLE_PLACES_API_KEY) {
    try {
      const b = dropExcluded(await findBusinessesPlaces({ category, city, neighborhood, zip, country, lat: lat || null, lng: lng || null, radius_km: radius_km || 5, limit: fetchLimit, log }));
      if (b.length) return tag(b);
    } catch (e) { log(`⚠️  Google Places failed (${e.message}) — falling back.`, 'warn'); }
  }

  if (shouldStop()) return [];

  // 2. Serper /places — neighborhood in `q`, ll pin + locality filter (free path,
  //    but Google Maps phone/website are not available here).
  try {
    const b = dropExcluded(await findBusinessesSerper({ category, city, neighborhood, zip, country, lat, lng, radiusKm: radius_km || 10, limit: fetchLimit, log }));
    if (b.length) return tag(b);
  } catch (e) { log(`⚠️  Serper Places failed: ${e.message}`, 'warn'); }

  if (shouldStop()) return [];

  // 3. OpenStreetMap (last resort). Unlike the other two paths, OSM does no
  //    chain filtering of its own — apply the same isChain gate here so a
  //    Starbucks never reaches the pipeline through this route.
  log('⚠️  Falling back to OpenStreetMap...', 'warn');
  try {
    const loc = [neighborhood, city].filter(Boolean).join(', ') || zip || city;
    const raw = await findBusinessesOSM({ category, location: loc, country, lat: lat || null, lng: lng || null, radius_km: radius_km || 5, limit: (want || 30) * 2 + excludeSet.size, noWebsiteOnly: false, log });
    const filtered = raw.filter(x => {
      if (isChain(x.name, category)) { log(`⏭️  Chain skipped: ${x.name}`); return false; }
      if (isAreaEcho(x.name, `${neighborhood || ''} ${zip || ''} ${city || ''} ${country || ''}`)) { log(`⏭️  Map label skipped: ${x.name}`); return false; }
      return true;
    }).slice(0, want * 2 + excludeSet.size); // extras are free: the loop stops at the target, and skips (website/no contact) need replacements
    const b = dropExcluded(filtered);
    if (b.length) return tag(b);
  } catch (e) { log(`⚠️  OpenStreetMap also failed: ${e.message}`, 'warn'); }

  return [];
}

// ── Per-business pipeline ────────────────────────────────────────────────────

// Lean per-business pipeline — only what the goal needs (phone, Instagram,
// location, website yes/no). No AI website grading, AI scoring, LinkedIn, or
// paid email lookups. Costs ~1-2 Serper calls/business + the phone fallback
// only when a number is still missing.
async function processBusiness(biz, { location, country, no_website_only, aiMode }, log, shouldStop) {
  let ig = { handle: null, followers: null, posts: null, postsPerMonth: null, lastPost: null, bio: null, phoneFromBio: null, emailFromBio: null, url: null };
  let tiktok = { handle: null, url: null };
  let possibleWebsite = null;
  const hasSite = () => ({ skip: true, reason: `already has a website (${biz.website})` });

  // Order matters for speed and AI cost: the CHEAP checks come first (1-2
  // search credits, no AI), so a business that turns out to have a website is
  // dropped in seconds — AI research used to run first and spend up to 90 s and
  // 8 AI requests on businesses that were then skipped for having a site.

  // 1 — enrich (Places-discovered businesses already have authoritative data).
  if (!biz.fromPlaces) {
    await withTimeout(enrichBusiness(biz, location, country, log), 30000, biz);
    // Search service down / out of credit: we could not actually check this
    // business, so say so instead of saving it as a confident "no website".
    if (biz.enrichFailed) return { skip: true, transient: true, reason: 'could not check it right now (search service unavailable) — will be retried next scan' };
  }
  if (shouldStop()) return null;
  if (no_website_only && biz.website) return hasSite();

  // 1b — backfill: a second name+city query catches a website/phone the first missed.
  if (!biz.fromPlaces && (!biz.website || !biz.phone)) {
    await withTimeout(backfillWebsitePhone(biz, location, country, log), 25000, biz);
  }
  if (shouldStop()) return null;
  if (no_website_only && biz.website) return hasSite();

  // 1c — an own website Google Maps doesn't show (e.g. found through the
  // business's email address on a directory). Directory/map listings don't count.
  if (!biz.website && (biz._results || []).length) {
    const own = await withTimeout(findOwnSite(biz.name, biz._results, log), 20000, { confirmed: null, possible: null });
    if (own.confirmed) {
      biz.website = own.confirmed;
      if (no_website_only) return hasSite();
    } else possibleWebsite = own.possible;
  }
  if (shouldStop()) return null;

  // 2 — Instagram (the bio is where small businesses keep their phone).
  ig = await withTimeout(
    findInstagram({ name: biz.name, city: location, country, websiteUrl: biz.website, hint: biz.instagramHint }, log),
    30000, ig);
  if (ig.handle) log(`📸 @${ig.handle} — ${ig.followers?.toLocaleString() || '?'} followers`);
  if (!biz.phone && ig.phoneFromBio) biz.phone = ig.phoneFromBio;
  if (shouldStop()) return null;

  // 2a — TikTok handle (a quick targeted search, strictly name-verified).
  tiktok = await withTimeout(findTikTok({ name: biz.name, city: location, country, hint: biz.tiktokHint }, log), 25000, tiktok);
  if (shouldStop()) return null;

  // 3 — AI only to fill what is still missing.
  const isTollFree = biz.phone && isTollFreeNumber(biz.phone, getCountryCode(country));
  const needPhone = !biz.phone || isTollFree;
  // AI research only when there is still no direct phone — the contact that
  // matters most. Instagram/TikTok are already searched above without AI;
  // running the AI agent just for a missing Instagram made every contractor
  // (most have none) cost minutes and many AI requests.
  if (aiMode && needPhone) {
    log('🤖 AI deep research for the missing phone…');
    const r = await withTimeout(
      aiEnrich({ name: biz.name, city: location, country, website: biz.website, instagramHandle: ig.handle || biz.instagramHint?.handle }, log),
      45000, null);
    if (r) {
      // Never overwrite a number taken straight off the Google Maps panel.
      if (r.phone && (needPhone && !biz.phoneFromMaps)) { biz.phone = r.phone; log(`📞 ${r.phone}`); }
      if (r.website && !biz.website) biz.website = r.website;
      if (r.instagram && !ig.handle) { ig.handle = r.instagram; ig.url = `https://www.instagram.com/${r.instagram}/`; log(`📸 @${ig.handle}`); }
      if (r.tiktok && !tiktok.handle) { tiktok = { handle: r.tiktok, url: `https://www.tiktok.com/@${r.tiktok}` }; log(`🎵 @${r.tiktok}`); }
    }
    if (no_website_only && biz.website) return hasSite();
  } else if (!aiMode && needPhone) {
    log('📞 Looking for a direct number…');
    const found = await withTimeout(
      phoneAgentFind({ name: biz.name, city: location, country, website: biz.website, instagramHandle: ig.handle || biz.instagramHint?.handle }, log),
      45000, null);
    if (found) { biz.phone = found; log(`📞 Found: ${found}`); }
  }
  if (shouldStop()) return null;

  const phone = biz.phone || ig.phoneFromBio || null;

  // 4 — website: a real own-domain found during enrichment means they already
  //     have a site (no extra fetch / no AI). That's the only disqualifier.
  const hasWebsite = !!biz.website;
  log(hasWebsite ? `🌐 Has a website: ${biz.website}` : '🚫 No website found');
  if (no_website_only && hasWebsite) {
    return { skip: true, reason: `already has a website (${biz.website})` };
  }

  // 5 — email straight from the IG bio (free); 6 — must be reachable somehow.
  const email = ig.emailFromBio || null;
  if (!(phone || email || ig.handle || tiktok.handle || biz.website)) {
    return { skip: true, reason: 'no contact info found' };
  }

  // 7 — simple, free score: no website + reachable = hottest lead.
  const aiScore = hasWebsite ? 4 : (phone ? 9 : (ig.handle || tiktok.handle ? 7 : 6));
  const marketingScore = (ig.handle ? (ig.followers && ig.followers > 5000 ? 6 : 4) : 0) + (tiktok.handle ? 3 : 0) || 2;
  const bits = [hasWebsite ? 'Already has a website' : 'No website — prime candidate to build one'];
  if (phone) bits.push('reachable by phone');
  if (ig.handle) bits.push(`on Instagram${ig.followers ? ` (${ig.followers.toLocaleString()} followers)` : ''}`);
  if (tiktok.handle) bits.push('on TikTok');

  return {
    name: biz.name, category: biz.category, address: biz.address, phone,
    website: biz.website, websiteStatus: hasWebsite ? 'good' : 'none',
    websiteSummary: hasWebsite ? 'Has a website.' : 'No website found.',
    rating: biz.rating, reviewCount: biz.reviewCount,
    instagramHandle: ig.handle, instagramFollowers: ig.followers, instagramPosts: ig.posts,
    instagramPostsPerMonth: ig.postsPerMonth, instagramLastPost: ig.lastPost,
    instagramBio: ig.bio, instagramUrl: ig.url,
    tiktokHandle: tiktok.handle, tiktokUrl: tiktok.url,
    linkedinCompanyUrl: null, ownerName: null, ownerLinkedinUrl: null,
    email, ownerPhone: null,
    aiScore, marketingScore, aiReasoning: bits.join('; '), outreachMessage: null,
    mapsUrl: biz.mapsUrl, lat: biz.lat, lng: biz.lng, photoUrl: biz.photoUrl || null,
    possibleWebsite: hasWebsite ? null : possibleWebsite,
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
    tiktok_handle: lead.tiktokHandle || null, tiktok_url: lead.tiktokUrl || null,
    linkedin_company_url: lead.linkedinCompanyUrl || null,
    linkedin_owner_name: lead.ownerName || null, linkedin_owner_url: lead.ownerLinkedinUrl || null,
    email: lead.email || null, owner_email: null, owner_phone: lead.ownerPhone || null,
    ai_score: lead.aiScore || 0, marketing_score: lead.marketingScore || 0,
    ai_reasoning: lead.aiReasoning || null, outreach_message: lead.outreachMessage || null,
    maps_url: lead.mapsUrl || null, lat: lead.lat || null, lng: lead.lng || null, photo_url: lead.photoUrl || null,
    possible_website: lead.possibleWebsite || null,
  };
}

module.exports = { runSearch, stopSearch };
