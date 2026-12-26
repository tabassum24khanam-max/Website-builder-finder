// Business discovery + enrichment via Serper.dev.
//
// IMPORTANT (verified against the live API): the /places endpoint returns ONLY
// title, lat/lng, rating, ratingCount, category, cid — NO website, NO phone, NO
// address. So a single /search per business is the REAL source of website /
// phone / address / Instagram, not an optional backfill.
//
// Locality is enforced two ways, because Serper interprets a bare zip/area
// loosely and will happily return cafes from another city 400km away:
//   1. an `ll` pin from a robust geocode biases results to the area, and
//   2. a HARD haversine distance filter drops anything outside the radius.

const {
  serper, withTimeout, haversineKm, normalizeForMatch, cleanUrl, isSocialOrDirectory, extractSocialHandle, tldCountryConflict,
  bestPhone, pickPhone, isTollFreeNumber, normalizePhone, parseFollowers, verifyHandle, getCountryCode, cleanSearchName, trackCost,
  whatsappPhoneFromUrl, arabicNameTokens,
} = require('./util');
const { geocodeBest } = require('./osm');
const { isAbout } = require('./identity');
const { isOffCategory, isOtherSalon } = require('./categories');

// ── Chain / franchise / SEO-spam fast filter ─────────────────────────────────
const { isChain: isChainBase } = require('./chains');

function isChain(name, category) {
  if (isChainBase(name, category)) return true;
  const pipes = (String(name || '').match(/\|/g) || []).length;
  if (pipes >= 2 && /\b(best|top|leading|premium|finest|no\.?\s*1)\b/i.test(name)) return true; // SEO-spam listing titles
  return false;
}

// A "business" whose ENTIRE name is contained in the searched area label is a
// map label, not a business — Serper Places sometimes returns the street or
// station itself ("Grove St" for a Grove Street PATH search). Left in, it gets
// enriched with whatever random phone/Instagram happens to mention that street.
function isAreaEcho(name, areaText) {
  const norm = s => String(s || '').toLowerCase()
    .replace(/\bstreet\b/g, 'st').replace(/\bavenue\b/g, 'ave').replace(/\broad\b/g, 'rd')
    .replace(/[^a-z0-9؀-ۿ]+/g, '');
  const n = norm(name), a = norm(areaText);
  return !!n && n.length >= 2 && a.includes(n);
}

// ── AI query variant generation ──────────────────────────────────────────────
// Puts the neighborhood directly into `q` (the Serper `location` param ignores
// sub-city areas) and varies the wording for coverage. Never a bare zip alone.

async function generateQueryVariants(category, areaText, country, log) {
  // Category synonyms + (in Arabic-speaking areas) Arabic phrasings, so e.g.
  // "Contracting Companies" in Riyadh also finds places listed only as
  // "مؤسسة ... للمقاولات". Works without any AI key.
  const { searchPhrases } = require('./categories');
  const phrases = searchPhrases(category, { country, areaText });
  const base = [`${category} in ${areaText}`, ...phrases.slice(1).map(p => `${p} ${areaText}`), `${category} near ${areaText}`];
  // Efficient mode: no AI-written query variants, just the first two phrasings.
  if (require('./meter').isEfficient()) return base.slice(0, 2);

  const { getAI } = require('./ai-client');
  const ai = getAI('fast', { timeoutMs: 15000, maxRetries: 1, feature: 'query-variants' });
  if (!ai) return base;

  // The AI words the queries a little differently each time, which would defeat
  // the request memory below it — so the wording itself is remembered per
  // category + area (and the AI request is saved too).
  const remembered = await require('./memory').remember(['qv', category, areaText, country], async () => {
  try {
    const prompt = `Generate 3 short Google Maps search queries to find "${category}" businesses in "${areaText}"${country ? `, ${country}` : ''}.

Rules:
- ALWAYS include the area/neighborhood name "${areaText}" inside every query (vital for local results)
- Never use a bare postal/zip code on its own — always pair it with the area or city name
- Vary the category wording with natural synonyms
- If the area is in an Arabic-speaking country, make one query in Arabic
- Each query must be 3-7 words
- Return ONLY a JSON array of strings, nothing else

Example for cafes in Ibn Khaldun, Riyadh, Saudi Arabia:
["cafes in Ibn Khaldun Riyadh", "coffee shops Ibn Khaldun district Riyadh", "مقاهي حي ابن خلدون الرياض"]`;

    const resp = await ai.client.chat.completions.create({
      model: ai.model,
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 200,
    });
    trackCost(resp);
    const text = (resp.choices[0]?.message?.content || '').trim();
    const match = text.match(/\[[\s\S]*?\]/);
    if (match) {
      const variants = JSON.parse(match[0]);
      if (Array.isArray(variants) && variants.length) {
        log(`🧠 AI search variants: ${variants.slice(0, 3).join(' | ')}`);
        return variants.slice(0, 3);
      }
    }
  } catch (e) {
    if (e.message !== 'cancelled') log(`⚠️  AI query generation failed (${e.message}) — using defaults`, 'warn');
  }
  return null;
  }, { ttlMs: 30 * 864e5 });
  if (remembered && remembered.length) return [...remembered, ...base].filter((v, i, a) => v && a.indexOf(v) === i);
  return base;
}

// ── Geocode via Serper / Google ──────────────────────────────────────────────
// The public Nominatim API blocks/throttles cloud-server IPs (e.g. Railway), so
// backend geocoding silently returned nothing in production — the search center
// became null, the distance filter was disabled, and results came from all over
// the city. Serper hits Google, which works from server IPs, so this is the
// reliable fallback. We average the top places' coords for a stable area center.
// NOTE: /places returns NOTHING for a bare place name ("Gràcia, Barcelona") — it
// needs a business-type query — so we anchor with the category (or "cafe"); the
// returned venues sit inside the requested area, so their centroid ≈ the center.
async function serperGeocode(query, gl, apiKey, log, anchor = 'cafe') {
  if (!query) return null;
  try {
    const data = await serper('/places', { q: `${anchor} ${query}`, gl, hl: 'en' }, apiKey, 8000);
    const pts = (data.places || []).filter(p => p.latitude && p.longitude).slice(0, 8);
    if (!pts.length) return null;
    const lat = pts.reduce((s, p) => s + p.latitude, 0) / pts.length;
    const lng = pts.reduce((s, p) => s + p.longitude, 0) / pts.length;
    return { lat, lng };
  } catch (e) {
    if (log) log(`⚠️  Serper geocode failed: ${e.message}`, 'warn');
    return null;
  }
}

// ── Step 1: discover businesses ──────────────────────────────────────────────

async function findBusinessesSerper({ category, city, neighborhood, zip, country, lat, lng, radiusKm = 10, limit = 20, noWebsiteOnly = false, log }) {
  const apiKey = process.env.SERPER_API_KEY;
  if (!apiKey) throw new Error('SERPER_API_KEY not set');
  const gl = getCountryCode(country);

  // ── Resolve a precise search center (the linchpin of locality) ──────────────
  let center = null, precision = 'city';
  let resolvedArea = (neighborhood || '').trim(); // best human area label for the query
  // "Al Olaya, Riyadh" already names its area. The map's own name for that spot
  // (perhaps "Al `Ulayya") next to it would only confuse Google.
  const bare = v => normalizeForMatch(String(v || '').replace(/\bdistrict\b/gi, ''));
  const areaLabel = (area, town) => {
    const typed = bare(city);
    return (bare(area) && typed.includes(bare(area))) || (bare(town) && typed.indexOf(bare(town)) > 0) ? '' : String(area || '').replace(/[`ʿʾ]/g, '');
  };
  if (lat && lng) {
    center = { lat, lng }; precision = 'precise';
    log(`📍 Using map pin: ${(+lat).toFixed(4)}, ${(+lng).toFixed(4)}`);
    // A pin alone must still produce NEIGHBORHOOD-level queries — searching
    // "cafes in Riyadh" city-wide and then distance-filtering leaves 1-2
    // stray survivors. Reverse-geocode the pin into its district label so
    // the queries target the actual area around the pin.
    if (!resolvedArea) {
      const { reverseGeocode } = require('./osm');
      const rev = await withTimeout(require('./memory').remember(['rev', Math.round(+lat * 1000), Math.round(+lng * 1000)], () => reverseGeocode(+lat, +lng)), 7000, null);
      if (rev) {
        if (!city) city = rev.city || city;
        resolvedArea = areaLabel(rev.neighborhood, rev.city);
        if (resolvedArea) log(`📍 Pin is in: ${resolvedArea}${city ? ', ' + city : ''}`);
      }
    }
  } else {
    const geo = await withTimeout(require('./memory').remember(['geo2', neighborhood, city, zip, country], () => geocodeBest({ neighborhood, city, zip, country })), 8000, null);
    if (geo) {
      center = geo.precision === 'region' ? null : { lat: geo.lat, lng: geo.lng }; precision = geo.precision;
      const a = geo.address || {};
      if (!city) city = a.city || a.town || a.state || city;
      // Pull the actual district/neighbourhood name (e.g. a zip → "Al Rawdah")
      // so the search queries target it, not the whole city.
      if (!resolvedArea) resolvedArea = areaLabel(a.neighbourhood || a.suburb || a.city_district || a.quarter || a.residential, a.city || a.town || a.state);
      log(`📍 Search center: ${geo.lat.toFixed(4)},${geo.lng.toFixed(4)} — ${(geo.display || '').slice(0, 55)} [${precision}]`);
    } else {
      // Nominatim failed (commonly throttled on cloud IPs) — geocode via Google,
      // trying progressively coarser queries so we almost always land at least a
      // city-level center (without one, the distance filter is disabled and
      // results leak in from other areas).
      const gq = [
        [neighborhood, zip, city, country].filter(Boolean).join(', '),
        [neighborhood, city, country].filter(Boolean).join(', '),
        [zip, city, country].filter(Boolean).join(', '),
        [city, country].filter(Boolean).join(', '),
      ].filter((v, i, a) => v && a.indexOf(v) === i);
      let sgeo = null, usedFirst = false;
      for (let i = 0; i < gq.length; i++) {
        sgeo = await withTimeout(serperGeocode(gq[i], gl, apiKey, log, category), 8000, null);
        if (sgeo) { usedFirst = i === 0; break; }
      }
      if (sgeo) {
        center = sgeo;
        precision = (zip || neighborhood) && usedFirst ? 'precise' : 'city';
        log(`📍 Search center (Google): ${sgeo.lat.toFixed(4)},${sgeo.lng.toFixed(4)} [${precision}]`);
      } else {
        log('⚠️  Could not geocode the location — relying on text query only.', 'warn');
      }
    }
  }

  // Human-readable area for the query text. Prefer the most specific label we
  // have (typed/resolved district → zip+city → city). Never a bare zip alone.
  const areaText =
    [resolvedArea, city].filter(Boolean).join(', ') ||
    (zip && city ? `${zip}, ${city}` : '') ||
    [city, country].filter(Boolean).join(', ') ||
    [zip, country].filter(Boolean).join(' ') ||
    country || 'this area';
  const locationLabel = [city, country].filter(Boolean).join(', ') || country || areaText;

  // Distance budget: respect the user's radius for a precise center; widen for a
  // city-level center so we don't trim far-side neighborhoods; don't filter at
  // all for a country-level guess (it would be meaningless).
  let filterKm = (radiusKm || 10) * 1.3;
  if (precision === 'city') filterKm = Math.max(filterKm, 30);
  if (precision === 'country' || !center) filterKm = Infinity;

  log(`🔍 Discovering "${category}" near ${areaText}${center && filterKm !== Infinity ? ` (≤${Math.round(filterKm)}km)` : ''}...`);

  // Capped: each query can cost up to 4 Serper credits (pages); the loop also
  // stops as soon as enough candidates are collected.
  const queries = (await withTimeout(generateQueryVariants(category, areaText, country, log), 16000, [`${category} in ${areaText}`])).slice(0, 6);

  // ── Fetch: each query × up to 4 pages, dedup, collect with distance ─────────
  const seen = new Map();
  const candidates = [];
  let answered = false; // did Google reply at all? (an empty reply is still a reply)
  const EFF = require('./meter').isEfficient();
  // Efficient: fewer candidates (every candidate later costs a lookup) and at most 2 pages per query.
  const hardCap = EFF ? Math.min(limit * 2, limit > 20 ? 80 : 40) : Math.min(limit * 3, limit > 20 ? 150 : 60); // over-fetch; enrichment will drop some
  const MAX_PAGES = EFF ? 2 : 4;
  // Places whose own listing shows a website are no use when only businesses without
  // one are wanted, nor are places outside the circle. They used to fill the list, so
  // a search for 6 came back with 2.
  const useful = c => !(noWebsiteOnly && c.biz.website) && !(center && precision === 'precise' && typeof c.biz.lat === 'number'
    && haversineKm(center.lat, center.lng, c.biz.lat, c.biz.lng) > (radiusKm || 5));
  const enough = () => candidates.filter(useful).length >= hardCap;

  // Shared collector: dedup, chain/map-label filters, candidate shape. The
  // locality filter is applied ONCE at the end against a centre we trust — so
  // a wrong geocode can never pre-drop the real local results.
  const areaEchoText = `${neighborhood || ''} ${zip || ''} ${city || ''} ${country || ''}`;
  const addPlaces = (places, { mapsAuthoritative = false } = {}) => {
    let added = 0;
    for (const p of (places || [])) {
      const name = (p.title || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      // Same Google place under another title (English vs Arabic name) — dedupe by its Maps id too.
      if (p.cid && seen.has('cid:' + p.cid)) continue;
      seen.set(key, true);
      if (p.cid) seen.set('cid:' + p.cid, true);

      // Some listings say they are closed in one of their text fields.
      const { title, ...facts } = p;
      if (/(permanently|temporarily) closed|مغلق (نهائي|مؤقت)/i.test(JSON.stringify(facts))) { log(`⏭️  Closed, skipped: ${name}`); continue; }
      if (isChain(name, category)) { log(`⏭️  Chain/listing skipped: ${name}`); continue; }
      const gLabel = p.category || p.type || (Array.isArray(p.types) ? p.types[0] : '');
      const labels = [p.category, p.type, ...(Array.isArray(p.types) ? p.types : [])].filter(Boolean).join(', ');
      if (isOffCategory(category, gLabel, name) || isOtherSalon(category, labels, name)) { log(`⏭️  Different type of business skipped: ${name} (${gLabel})`); continue; }
      if (isAreaEcho(name, areaEchoText)) { log(`⏭️  Map label skipped: ${name}`); continue; }

      // Small businesses often put an Instagram/TikTok/Linktree URL where the
      // Maps "website" field goes (they never built a real site). That's
      // first-party data straight off their own listing — trust it as a
      // social handle directly, but NEVER store it as `website` (that would
      // wrongly mark them as already having a site and skip the lead).
      const mapsWebsite = cleanUrl(p.website);
      const social = mapsWebsite && isSocialOrDirectory(mapsWebsite) ? extractSocialHandle(mapsWebsite) : null;

      candidates.push({
        dist: 9999,
        biz: {
          name,
          category: p.category || p.type || category,
          searchedCategory: category,
          address: p.address || null,
          // No listed phone but the 'website' is a wa.me link → that IS their number.
          phone: normalizePhone(p.phoneNumber || p.phone) || normalizePhone(whatsappPhoneFromUrl(p.website)),
          // /maps probe results carry the number straight off the Google Maps
          // panel — the strongest source there is; enrichment must not outvote it.
          phoneFromMaps: mapsAuthoritative && !!(p.phoneNumber || p.phone),
          // Any social/directory/WhatsApp/link-in-bio link means "no real site" —
          // not only the Instagram/TikTok ones we can turn into a handle.
          website: mapsWebsite && isSocialOrDirectory(mapsWebsite) ? null : mapsWebsite,
          rating: p.rating || null,
          reviewCount: p.ratingCount || 0,
          lat: p.latitude || null,
          lng: p.longitude || null,
          photoUrl: p.thumbnailUrl || null,
          instagramHint: social?.platform === 'instagram' ? { handle: social.handle, url: `https://www.instagram.com/${social.handle}/` } : null,
          tiktokHint: social?.platform === 'tiktok' ? social.handle : null,
          mapsUrl: p.cid
            ? `https://www.google.com/maps?cid=${p.cid}`
            : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name + ' ' + locationLabel)}`,
        },
      });
      added++;
    }
    return added;
  };

  // ── POINT-ZERO SCAN ─────────────────────────────────────────────────────────
  // The text queries below return Google's PROMINENCE ranking for an area —
  // the famous places across a whole district — which misses the small cafes
  // right around the user's pin. So with a precise centre we FIRST scan the
  // map AT the pin, like a human panning Google Maps: tight-viewport place
  // lookups centred on point zero (17z ≈ a street-level view, 15z ≈ the
  // walking ring, 13z ≈ the wider area). Their results ARE the nearest ones.
  if (center && precision === 'precise') {
    // Serper's /maps endpoint IS Google Maps panning: deterministic, strictly
    // viewport-ranked, 20 results/page, and each result carries the phone
    // number straight off the Maps panel. (/places' ll hint is flaky — it
    // sometimes serves globally-prominent junk — so /maps is the probe.)
    // A distance guard still applies: a probe's only job is the nearby ring.
    const probeKeepKm = Math.max((radiusKm || 2) * 2, 3);
    const nearOnly = (places) => (places || []).filter(p =>
      typeof p.latitude === 'number' && typeof p.longitude === 'number' &&
      haversineKm(center.lat, center.lng, p.latitude, p.longitude) <= probeKeepKm);
    // In Arabic-speaking areas, categories with an Arabic phrasing use it for
    // the middle pan — the pans alone often fill the quota, and many Gulf
    // businesses are listed only in Arabic.
    const cats = require('./categories');
    const term = cats.mapsTerm(category);
    const catInfo = cats.categoryInfo(category);
    const arTerm = catInfo && catInfo.arabic && catInfo.arabic.length && cats.isArabicMarket(country, areaText) ? catInfo.arabic[0] : null;
    // English pans keep their original order (17z, 16z p1, 16z p2); in Arabic
    // markets the Arabic pan is slotted in second so it still runs when the
    // pans fill the quota.
    const pans = EFF
      ? [['17z', 1, term], ['16z', 1, arTerm || term]]   // Efficient: 2 pans
      : [['17z', 1, term], ...(arTerm ? [['16z', 1, arTerm]] : []), ['16z', 1, term], ['16z', 2, term]];
    for (const [zoom, page, q] of pans) {
      if (enough()) break;
      try {
        // hl 'en' even for the Arabic phrase: bilingual places then come back
        // under the same title as in the English pans (no duplicate leads).
        const body = { q, hl: 'en', ll: `@${center.lat},${center.lng},${zoom}` };
        if (page > 1) body.page = page;
        const raw = await serper('/maps', body, apiKey);
        answered = true;
        const near = nearOnly(raw.places);
        if (near.length) log(`🎯 Point-zero scan ${zoom}${page > 1 ? ' p' + page : ''}: +${addPlaces(near, { mapsAuthoritative: true })} nearby (Maps panel data)`);
      } catch (e) { log(`⚠️  Point-zero scan ${zoom} failed: ${e.message}`, 'warn'); }
    }
  }

  const fetchPage = async (q, page) => {
    const baseBody = { q, location: locationLabel, gl, hl: 'en' };
    // Viewport hint: tight for a precise centre, city-wide otherwise.
    if (center) baseBody.ll = `@${center.lat},${center.lng},${precision === 'precise' ? '14z' : '12z'}`;
    let raw;
    try {
      raw = await serper('/places', page === 1 ? baseBody : { ...baseBody, page }, apiKey);
      answered = true;
    } catch (e) {
      log(`⚠️  Serper error (q="${q}" p${page}): ${e.message}`, 'warn');
      return 'stop';
    }
    const places = raw.places || [];
    if (!places.length) return 'stop';
    addPlaces(places);
    return places.length < 10 ? 'stop' : 'more'; // fewer than 10 = last page
  };

  // Categories with several phrasings (synonyms + Arabic) go breadth-first:
  // page 1 of EVERY phrasing before page 2 of any, so a business listed only in
  // Arabic ("مؤسسة ... للمقاولات") isn't crowded out by the first English query
  // filling the cap. Existing single-phrasing categories keep their original
  // depth-first behaviour unchanged.
  const { searchPhrases } = require('./categories');
  const breadthFirst = searchPhrases(category, { country, areaText }).length > 1;
  if (breadthFirst) {
    const alive = new Set(queries);
    for (let page = 1; page <= MAX_PAGES && alive.size; page++) {
      for (const q of queries) {
        if (enough()) break;
        if (!alive.has(q)) continue;
        if ((await fetchPage(q, page)) === 'stop') alive.delete(q);
      }
      if (enough()) break;
    }
  } else {
    for (const q of queries) {
      if (enough()) break;
      for (let page = 1; page <= MAX_PAGES; page++) {
        if (enough()) break;
        if ((await fetchPage(q, page)) === 'stop') break;
      }
    }
  }

  // ── OSM MERGE ───────────────────────────────────────────────────────────────
  // OpenStreetMap is a GEOGRAPHIC database: it returns everything it knows
  // inside the radius, nearest-first, immune to prominence ranking. Whatever
  // it adds that Google's ranking skipped gets phone/IG/TikTok from the same
  // per-business enrichment as everyone else.
  if (center && precision === 'precise') {
    try {
      const { findBusinessesOSM } = require('./osm');
      const osmRaw = await withTimeout(findBusinessesOSM({
        category, location: [resolvedArea, city].filter(Boolean).join(', ') || city, country,
        lat: center.lat, lng: center.lng, radius_km: Math.max(radiusKm || 2, 1), limit: 30,
        noWebsiteOnly: false, log: () => {},
      }), 25000, []);
      let added = 0;
      for (const b of (osmRaw || [])) {
        const key = (b.name || '').toLowerCase().trim();
        if (!key || seen.has(key)) continue;
        if (isChain(b.name, category) || isAreaEcho(b.name, areaEchoText)) continue;
        // Fuzzy dedupe: same normalized name core as a Google candidate → same place.
        const core = normalizeForMatch(b.name);
        if (core && candidates.some(c => normalizeForMatch(c.biz.name) === core)) continue;
        seen.set(key, true);
        // osm.js already strips a social link out of b.website and lifts it
        // into b.instagramHint/b.tiktokHint — carry those through instead of
        // dropping them (a bare cleanUrl() here would silently discard them).
        const osmWebsite = cleanUrl(b.website);
        candidates.push({
          dist: 9999,
          biz: {
            name: b.name, category: b.category || category, searchedCategory: category,
            address: b.address || null, phone: normalizePhone(b.phone),
            website: (osmWebsite && isSocialOrDirectory(osmWebsite)) ? null : osmWebsite,
            rating: null, reviewCount: 0, lat: b.lat ?? null, lng: b.lng ?? null,
            photoUrl: null, instagramHint: b.instagramHint || null, tiktokHint: b.tiktokHint || null,
            mapsUrl: b.mapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.name + ' ' + (city || ''))}`,
          },
        });
        added++;
      }
      if (added) log(`🗺️ OpenStreetMap added ${added} nearby place${added > 1 ? 's' : ''} Google's ranking missed`);
    } catch {}
  }

  if (!candidates.length && !answered) throw new Error('no answer from Google');
  if (!candidates.length) { log('⚠️  No results found.'); return []; }

  // ── Pick a TRUSTED centre, then HARD-filter to it ────────────────────────────
  // Google localises the text query ("cafe in <area>, <city>, <country>") well,
  // so the MEDIAN coordinate of the results is the true centre of the locality.
  // We trust a map pin first; then a geocode ONLY if it agrees with that median
  // (within 25km) — otherwise the geocode was wrong (e.g. "Al Rawdah" matched a
  // village 60km away) and we use the median. This is the guarantee that results
  // come from the locality, not from elsewhere.
  const lats = candidates.map(c => c.biz.lat).filter(v => typeof v === 'number').sort((a, b) => a - b);
  const lngs = candidates.map(c => c.biz.lng).filter(v => typeof v === 'number').sort((a, b) => a - b);
  const median = (lats.length && lngs.length)
    ? { lat: lats[Math.floor(lats.length / 2)], lng: lngs[Math.floor(lngs.length / 2)] } : null;

  let finalCenter = null, how = 'median';
  if (lat && lng) { finalCenter = { lat, lng }; how = 'map pin'; }
  else if (center && median && haversineKm(center.lat, center.lng, median.lat, median.lng) <= 25) { finalCenter = center; how = 'geocode'; }
  else if (median) { finalCenter = median; how = center ? 'results (geocode looked wrong)' : 'results'; }
  else if (center) { finalCenter = center; how = 'geocode'; }

  // Filter radius: tight when we targeted a sub-area (pin / zip / neighbourhood),
  // wider for a whole-city search. Never Infinity now that we always have a centre.
  const targetedArea = !!(lat && lng) || !!zip || !!(neighborhood || resolvedArea);
  // Exactly the chosen radius: "5 km" must never bring back something 7 km away.
  const filterRadius = targetedArea ? (radiusKm || 5) : 30;

  let kept = candidates;
  if (finalCenter && precision !== 'region') {
    kept = candidates.filter((c) => {
      if (typeof c.biz.lat !== 'number' || typeof c.biz.lng !== 'number') return false;
      c.dist = haversineKm(finalCenter.lat, finalCenter.lng, c.biz.lat, c.biz.lng);
      return c.dist <= filterRadius;
    });
    log(`📍 Locality centre: ${finalCenter.lat.toFixed(4)},${finalCenter.lng.toFixed(4)} [${how}] — keeping results ≤${Math.round(filterRadius)}km`);
  }

  if (!kept.length) { log('⚠️  No results inside the locality.'); return []; }

  // Closest first = most relevant to the searched locality.
  kept.sort((a, b) => a.dist - b.dist);
  const open = noWebsiteOnly ? kept.filter(c => !c.biz.website) : kept;
  if (open.length < kept.length) log(`🌐 ${kept.length - open.length} nearby already show a website on Google Maps`);
  if (!open.length) return kept.slice(0, 1).map(c => c.biz); // looked, and all of them have one
  const businesses = open.slice(0, hardCap).map(c => c.biz);
  log(`✅ ${businesses.length} results within the locality (closest first)`);
  return businesses;
}

// Arabic-only names have no Latin letters to compare with a domain, so their
// real website could never be recognised and they turned into false "no
// website" leads. Accept a result as THEIR site when its title contains every
// distinctive word of the name (legal/generic words like مؤسسة، للمقاولات
// removed) and the link is a site's home page — not a directory/social page,
// and not a deep article on someone else's site.
function arabicTitleMatch(name, title, link) {
  const tokens = arabicNameTokens(name);
  if (!tokens.length || !title) return false;
  const t = String(title).replace(/[ًٌٍَُِّْـ]/g, '');
  if (!tokens.every(w => t.includes(w))) return false;
  try {
    const u = new URL(link);
    const depth = u.pathname.split('/').filter(Boolean).length;
    return depth <= 1 && !isSocialOrDirectory(link);
  } catch { return false; }
}

// Phone numbers in search results, only from pages about this business. Never a
// call-centre line: on a page we do not know, that is somebody else's company.
function phonesAbout(business, organic, areaText, cc) {
  const out = [], nameCore = normalizeForMatch(business.name);
  for (const r of organic || []) {
    const text = `${r.title || ''} ${r.snippet || ''}`, raw = bestPhone(text);
    if (!raw || isTollFreeNumber(raw, cc) || !isAbout(business.name, text, areaText)) continue;
    let host = ''; try { host = new URL(r.link).hostname.replace(/[^a-z0-9]/gi, '').toLowerCase(); } catch {}
    const ownSite = nameCore.length >= 4 && host.includes(nameCore.slice(0, 6));
    out.push({ raw, weight: ownSite ? 3 : isAbout(business.name, r.title, areaText) ? 2 : 1 });
  }
  return out;
}
// Google's info box may be about a bigger namesake. Names in different scripts cannot be compared: trusted.
function boxIsAbout(business, kg, areaText) {
  const ar = s => /[\u0621-\u064a]/.test(s), la = s => /[a-z]{3}/i.test(s), t = String(kg.title || ''), n = String(business.name || '');
  if (!t || !((ar(t) && ar(n)) || (la(t) && la(n)))) return true;
  return isAbout(n, `${t} ${areaText}`, areaText) || isAbout(t, `${n} ${areaText}`, areaText);
}

// ── Step 2: enrich one business with a single /search ────────────────────────

const IG_RESERVED = new Set(['p', 'reel', 'reels', 'tv', 'stories', 'explore', 'accounts', 'about', 'help', 'legal', 'press', 'api', 'blog', 'developers', 'privacy', 'safety', 'support', 'directory', 'challenge', 'popular', 'web', 'emails', 'session']);

async function enrichBusiness(business, location, country, log, opts = {}) {
  // Works keyless — serper('/search') degrades to the free DDG/Bing engine.
  const apiKey = process.env.SERPER_API_KEY;

  log(`🔎 Enriching ${business.name}...`);

  // Disambiguate generic names ("ON", "Drip") with the category + location so we
  // search the right business, not a random match.
  const catWord = (business.category || '').split(/[,/|]/)[0].trim();
  const loc = [location, country].filter(Boolean).join(' ');
  const query = [cleanSearchName(business.name), catWord, loc].filter(Boolean).join(' ');

  let data;
  try {
    data = await serper('/search', { q: query, gl: getCountryCode(country), hl: 'en', num: 9 }, apiKey, 10000, { fresh: !!opts.fresh });
    business._memAgeMs = data._ageMs || 0; // >0 = answered from memory (how old it is)
  } catch (e) {
    log(`⚠️  Enrichment search failed for ${business.name}: ${e.message}`, 'warn');
    business.enrichFailed = true; // the pipeline must NOT treat "couldn't check" as "no website"
    return business;
  }

  // Knowledge graph (when present) is the most authoritative source. When its
  // "website" is actually a social link, harvest the handle instead of just
  // discarding it — it's first-party (Google's own knowledge panel for the
  // business), so it doesn't need the search-snippet name-verification below.
  const areaText = [location, country, business.address].filter(Boolean).join(' '), cc = getCountryCode(country);
  const kg = data.knowledgeGraph || {}, kgOurs = boxIsAbout(business, kg, areaText);
  if (kgOurs && !business.phone && kg.website && whatsappPhoneFromUrl(kg.website)) business.phone = normalizePhone(whatsappPhoneFromUrl(kg.website));
  if (kg.website && isSocialOrDirectory(kg.website)) {
    if (kgOurs && !business.instagramHint) {
      const social = extractSocialHandle(kg.website);
      if (social?.platform === 'instagram') business.instagramHint = { handle: social.handle, url: `https://www.instagram.com/${social.handle}/` };
      else if (social?.platform === 'tiktok' && !business.tiktokHint) business.tiktokHint = social.handle;
    }
  } else if (!business.website && kg.website) {
    business.website = cleanUrl(kg.website);
  }
  if (kgOurs && !business.address && kg.address) business.address = kg.address;

  const nameCore = normalizeForMatch(business.name);
  const organic = data.organic || [];
  // Kept for own-website detection (an email like info@company.com in a directory snippet).
  business._results = organic.map(r => ({ title: r.title, snippet: r.snippet, link: r.link }));

  // Gather phone candidates from all sources, then pick by consensus (a real
  // number recurs; the wrong toll-free appears once) — fixes the ON Cafe bug.
  const phoneCandidates = [];
  if (business.phone) phoneCandidates.push({ raw: business.phone, weight: business.phoneFromMaps ? 6 : 3 });
  if (kgOurs && kg.phoneNumber) phoneCandidates.push({ raw: kg.phoneNumber, weight: 4 });
  phoneCandidates.push(...phonesAbout(business, organic, areaText, cc));

  for (const r of organic) {
    const link = r.link || '';
    const snippet = `${r.title || ''} ${r.snippet || ''}`;

    // Instagram — check URL path first, then the title/snippet "(@handle)" form
    // (Google often indexes a reel, where the handle is only in the title).
    if (!business.instagramHint) {
      let h = null, u = null;
      const um = link.match(/instagram\.com\/([A-Za-z0-9._]{2,30})\/?/i);
      if (um && !IG_RESERVED.has(um[1].toLowerCase())) { h = um[1]; u = `https://www.instagram.com/${um[1]}/`; }
      if (!h) { const tm = snippet.match(/\(@([A-Za-z0-9._]{2,30})\)/); if (tm) { h = tm[1]; u = `https://www.instagram.com/${tm[1]}/`; } }
      // An Arabic-only name cannot be compared with a handle, so there the result's own words decide.
      const ours = h && (verifyHandle(h, business.name) || (!/[a-z]{3}/i.test(business.name) && isAbout(business.name, snippet, areaText)));
      if (ours && !isChain(h)) {
        business.instagramHint = { handle: h, url: u, followers: parseFollowers(snippet), bio: snippet.slice(0, 300) };
        const bioPhone = bestPhone(snippet);
        if (bioPhone) phoneCandidates.push({ raw: bioPhone, weight: 2 }); // IG bio number is reliable
      }
    }

    // Website — only accept a domain whose NAME matches the business (directory
    // pages mention the name in their snippet but are not the business's site).
    // The exact-match clause catches short cores the length>=4 rule misses
    // (e.g. "HAI" → hai.sa) without opening the door to loose 3-char matches.
    if (!business.website && link && !isSocialOrDirectory(link) && !tldCountryConflict(link, getCountryCode(country))) {
      try {
        const host = new URL(link).hostname.replace(/^www\./, '');
        const hostCore = host.replace(/\.[a-z.]+$/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
        const looseMatch = nameCore.length >= 4 && hostCore.includes(nameCore.slice(0, Math.min(6, nameCore.length)));
        const exactMatch = nameCore.length >= 3 && hostCore === nameCore;
        if (nameCore && (looseMatch || exactMatch)) {
          business.website = cleanUrl(link);
        } else if (nameCore.length < 3 && arabicTitleMatch(business.name, r.title, link)) {
          business.website = cleanUrl(link);
        }
      } catch {}
    }
  }

  // The number on the business's own listing stands. Other pages only decide
  // when the listing has none, or has a call-centre line.
  if (!business.phone || isTollFreeNumber(business.phone, cc) || !pickPhone([{ raw: business.phone }], cc)) {
    const consensus = pickPhone(phoneCandidates, cc);
    if (consensus) business.phone = consensus;
  }

  if (business.website) log(`🌐 Website: ${business.website}`);
  if (business.phone) log(`📞 Phone: ${business.phone}`);
  if (business.instagramHint) log(`📸 Instagram: @${business.instagramHint.handle}${business.instagramHint.followers ? ` (${business.instagramHint.followers.toLocaleString()} followers)` : ''}`);

  return business;
}

// ── Backfill: a SECOND /search for website/phone when enrichment came up empty ──
// Serper's organic results are a variable sample — a business's own website or
// phone shows up in some queries and not others. A second, name+city query is a
// fresh sample that catches much of what the first missed (e.g. sevenbeans.co).
// Detecting a real website here also correctly removes it from "no-website" runs.
async function backfillWebsitePhone(business, city, country, log) {
  if (business.website && business.phone) return business;
  // Works keyless — serper('/search') degrades to the free DDG/Bing engine.
  const apiKey = process.env.SERPER_API_KEY;
  const cc = getCountryCode(country);
  const nameCore = normalizeForMatch(business.name);
  const q = [cleanSearchName(business.name) || business.name, city, country].filter(Boolean).join(' ');

  let data;
  try { data = await serper('/search', { q, gl: cc, hl: 'en', num: 9 }, apiKey, 9000); }
  catch { return business; }
  const areaText = [city, country, business.address].filter(Boolean).join(' ');
  const kg = data.knowledgeGraph || {}, kgOurs = boxIsAbout(business, kg, areaText);
  const organic = data.organic || [];
  business._results = (business._results || []).concat(organic.map(r => ({ title: r.title, snippet: r.snippet, link: r.link })));

  if (kgOurs && kg.website && isSocialOrDirectory(kg.website) && !business.instagramHint) {
    const social = extractSocialHandle(kg.website);
    if (social?.platform === 'instagram') business.instagramHint = { handle: social.handle, url: `https://www.instagram.com/${social.handle}/` };
    else if (social?.platform === 'tiktok' && !business.tiktokHint) business.tiktokHint = social.handle;
  }

  if (!business.website) {
    if (kg.website && !isSocialOrDirectory(kg.website) && !tldCountryConflict(kg.website, getCountryCode(country))) business.website = cleanUrl(kg.website);
    for (const r of organic) {
      if (business.website) break;
      const link = r.link || '';
      if (!link || isSocialOrDirectory(link) || tldCountryConflict(link, getCountryCode(country))) continue;
      try {
        const host = new URL(link).hostname.replace(/^www\./, '');
        const hostCore = host.replace(/\.[a-z.]+$/i, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
        const core = nameCore.slice(0, Math.min(6, nameCore.length));
        // Reverse containment (name ⊃ host) needs a ≥6-char host core — a short
        // host like "boots" inside "bootsbonesbbq" is a different business.
        if (nameCore.length >= 4 && (hostCore.includes(core) || (hostCore.length >= 6 && nameCore.includes(hostCore.slice(0, 6))))) {
          business.website = cleanUrl(link);
        } else if (nameCore.length < 3 && arabicTitleMatch(business.name, r.title, link)) {
          business.website = cleanUrl(link);
        }
      } catch {}
    }
    if (business.website) log(`🌐 Website (backfill): ${business.website}`);
  }

  if (!business.phone) {
    const cands = [];
    if (kgOurs && kg.phoneNumber) cands.push({ raw: kg.phoneNumber, weight: 4 });
    cands.push(...phonesAbout(business, organic, areaText, cc));
    const pick = pickPhone(cands, cc);
    if (pick) { business.phone = pick; log(`📞 Phone (backfill): ${pick}`); }
  }
  return business;
}

module.exports = { findBusinessesSerper, enrichBusiness, backfillWebsitePhone, isChain, isAreaEcho };
