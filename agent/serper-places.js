// Business discovery + lookups via Serper.dev, and what each request costs.
//
//   /maps    3 credits, 20 places of a Google Maps view, WITH phone and website.
//   /places  1 credit, 10 places for a text query, usually without phone and website,
//            so every one of them needs a lookup before we know whether it is any use.
//   /search  1 credit, a normal Google search: the lookup of one business.
//
// About two of three places on the map have a website already, so the map views (which
// say so) are the source, and they are asked for one at a time: scanBusinesses() stops
// paying the moment the search has enough.
//
// Locality is enforced by distance: only places inside the chosen circle are kept, and a
// typed address is checked against where Google's own answers for it are.

const {
  serper, withTimeout, haversineKm, normalizeForMatch, cleanUrl, isSocialOrDirectory, extractSocialHandle, facebookPage, handleIn, tldCountryConflict,
  bestPhone, pickPhone, isTollFreeNumber, normalizePhone, parseFollowers, parsePosts, verifyHandle, getCountryCode, cleanSearchName,
  whatsappPhoneFromUrl, toNational, extractEmail,
} = require('./util');
const { geocodeBest } = require('./osm');
const { isAbout } = require('./identity');
const { nameInHost, namesPlace, isMailProvider } = require('./own-site');
const { instagramFromResults } = require('./instagram');
const { tiktokFromResults } = require('./tiktok');
const { localNumbers } = require('./local-numbers');
const { isOffCategory, isOtherSalon, searchPhrases, mapsTerm, categoryInfo, isArabicMarket } = require('./categories');
const meter = require('./meter');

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

// ── Text queries ─────────────────────────────────────────────────────────────
// The neighborhood goes directly into `q` (the Serper `location` param ignores
// sub-city areas). Category synonyms + (in Arabic-speaking areas) Arabic phrasings, so
// "Contracting Companies" in Riyadh also finds places listed only as "مؤسسة ... للمقاولات".
function textQueries(category, areaText, country) {
  const phrases = searchPhrases(category, { country, areaText });
  return [`${category} in ${areaText}`, ...phrases.slice(1).map(p => `${p} ${areaText}`), `${category} near ${areaText}`];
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
    if (log && !meter.isOverLimit('/places')) log(`⚠️  Serper geocode failed: ${e.message}`, 'warn');
    return null;
  }
}

// ── Step 1: where to look ────────────────────────────────────────────────────

async function findCentre({ category, city, neighborhood, zip, country, lat, lng, log }) {
  const apiKey = process.env.SERPER_API_KEY, gl = getCountryCode(country);
  const { remember } = require('./memory');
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
    // The pin's own district name makes the lookups and text queries local.
    if (!resolvedArea) {
      const { reverseGeocode } = require('./osm');
      const rev = await withTimeout(remember(['rev', Math.round(+lat * 1000), Math.round(+lng * 1000)], () => reverseGeocode(+lat, +lng)), 7000, null);
      if (rev) {
        if (!city) city = rev.city || city;
        resolvedArea = areaLabel(rev.neighborhood, rev.city);
        if (resolvedArea) log(`📍 Pin is in: ${resolvedArea}${city ? ', ' + city : ''}`);
      }
    }
  } else {
    const geo = await withTimeout(remember(['geo2', neighborhood, city, zip, country], () => geocodeBest({ neighborhood, city, zip, country })), 8000, null);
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
      // city-level center (without one, results leak in from other areas).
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
  return { center, precision, city, resolvedArea };
}

// ── Step 2: look at the map, one view at a time ──────────────────────────────

// How far a view reaches, corner to corner (a screen of about 1,200 pixels).
const viewKm = (zoom, lat) => 188 * Math.cos((lat || 0) * Math.PI / 180) * 2 ** (10 - zoom);
// Views start on a shared grid, so two customers in one district get the same view,
// and the second one gets it from memory for nothing.
const GRID = { 17: 0.002, 16: 0.005, 15: 0.01, 14: 0.02, 13: 0.05, 12: 0.1, 11: 0.1 };
const onGrid = (v, zoom) => Math.round(Math.round(v / GRID[zoom]) * GRID[zoom] * 1e4) / 1e4;

const median = list => { const v = list.filter(x => typeof x === 'number').sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };

// Hands over the useful businesses each step brought (a list, maybe empty), nearest
// first. The next step is only taken when the caller asks for it. `info` tells the
// caller what else was there: seen, withSite, excluded, answered.
async function* scanBusinesses({ category, city, neighborhood, zip, country, lat, lng, radiusKm = 10, limit = 20, noWebsiteOnly = false, exclude = () => false, thrifty = false, info = {}, log }) {
  const apiKey = process.env.SERPER_API_KEY;
  // No key, or no credit left on any of them: the free maps still find businesses.
  const { loadKeys, healthyKeys } = require('./serper-pool');
  const noKey = !(loadKeys().length ? healthyKeys().length : apiKey), broke = (path = '/maps') => noKey || meter.isOverLimit(path);
  if (meter.isFree()) log('🆓 Free search: only the free maps and what is remembered, no search credits');
  else if (broke()) log('🗺️ No search credit right now, so only the free maps and what is remembered are used', 'warn');
  const gl = getCountryCode(country), efficient = meter.isEfficient();
  Object.assign(info, { seen: 0, withSite: 0, excluded: 0, answered: false });
  const openPlaces = require('./open-places');
  openPlaces.warm(lat, lng);

  const where = await findCentre({ category, city, neighborhood, zip, country, lat, lng, log });
  const { center, precision, resolvedArea } = where; city = where.city;

  // Human-readable area for the query text. Prefer the most specific label we
  // have (typed/resolved district → zip+city → city). Never a bare zip alone.
  const areaText =
    [resolvedArea, city].filter(Boolean).join(', ') ||
    (zip && city ? `${zip}, ${city}` : '') ||
    [city, country].filter(Boolean).join(', ') ||
    [zip, country].filter(Boolean).join(' ') ||
    country || 'this area';
  const locationLabel = [city, country].filter(Boolean).join(', ') || country || areaText;
  const queries = textQueries(category, areaText, country);

  // Exactly the chosen radius ("5 km" must never bring back something 7 km away) when a
  // spot, zip or district was given; the whole city when only a city was.
  const targeted = !!(lat && lng) || !!zip || !!(neighborhood || resolvedArea);
  const keepKm = targeted ? (radiusKm || 5) : 30;
  let at = center;                                  // where distances are measured from
  const anywhere = precision === 'region' || precision === 'country'; // "Saudi Arabia" has no centre
  const distance = p => (at && typeof p.lat === 'number' && typeof p.lng === 'number' ? haversineKm(at.lat, at.lng, p.lat, p.lng) : Infinity);
  const inside = b => anywhere || !at || distance(b) <= keepKm;
  log(`🔍 Discovering "${category}" near ${areaText}${at && !anywhere ? ` (≤${Math.round(keepKm)}km)` : ''}...`);

  const apart = isArabicMarket(country, areaText); // men and women have salons of their own there
  // The phone codes of the listings around, to tell a shop of the same name elsewhere apart.
  const local = localNumbers({ country, near: [neighborhood, resolvedArea, city].filter(Boolean).join(', ') });

  // ── What came back → businesses worth a look ──
  const seen = new Set(), seenCores = new Set(), seenPhones = new Set();
  const tail = p => String(p || '').replace(/\D/g, '').slice(-9);
  const areaEchoText = `${neighborhood || ''} ${zip || ''} ${city || ''} ${country || ''}`;
  const usable = (b) => {
    if (!inside(b)) return false;
    info.seen++;
    if (exclude(b.name)) { info.excluded++; return false; }
    if (noWebsiteOnly && b.website) { info.withSite++; meter.addSkippedFree(); return false; }
    b.dist = distance(b);
    return true;
  };
  const byDistance = list => list.sort((a, b) => a.dist - b.dist);
  // → { fresh: places inside the circle not seen before, good: the useful ones of them }
  const collect = (places, { mapsAuthoritative = false } = {}) => {
    const good = []; let fresh = 0;
    for (const p of (places || [])) {
      const name = (p.title || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      // Same Google place under another title (English vs Arabic name) — dedupe by its Maps id too.
      if (seen.has(key) || (p.cid && seen.has('cid:' + p.cid))) continue;
      seen.add(key); if (p.cid) seen.add('cid:' + p.cid);
      seenCores.add(normalizeForMatch(name)); if (p.phoneNumber || p.phone) seenPhones.add(tail(p.phoneNumber || p.phone));
      if (inside({ lat: p.latitude, lng: p.longitude })) { fresh++; local.add(p.phoneNumber || p.phone); }

      // Some listings say they are closed in one of their text fields.
      const { title, ...facts } = p;
      if (/(permanently|temporarily) closed|مغلق (نهائي|مؤقت)/i.test(JSON.stringify(facts))) { log(`⏭️  Closed, skipped: ${name}`); continue; }
      if (isChain(name, category)) { log(`⏭️  Chain/listing skipped: ${name}`); continue; }
      const gLabel = p.category || p.type || (Array.isArray(p.types) ? p.types[0] : '');
      const labels = [p.category, p.type, ...(Array.isArray(p.types) ? p.types : [])].filter(Boolean).join(', ');
      if (isOffCategory(category, gLabel, name) || isOtherSalon(category, labels, name, apart)) { log(`⏭️  Different type of business skipped: ${name} (${gLabel})`); continue; }
      if (isAreaEcho(name, areaEchoText)) { log(`⏭️  Map label skipped: ${name}`); continue; }

      // Small businesses often put an Instagram/TikTok/Linktree URL where the
      // Maps "website" field goes (they never built a real site). That's
      // first-party data straight off their own listing — trust it as a
      // social handle directly, but NEVER store it as `website` (that would
      // wrongly mark them as already having a site and skip the lead).
      const mapsWebsite = cleanUrl(p.website);
      const social = mapsWebsite && isSocialOrDirectory(mapsWebsite) ? extractSocialHandle(mapsWebsite) : null;
      const biz = {
        name, local,
        category: p.category || p.type || category,
        searchedCategory: category,
        address: p.address || null,
        // No listed phone but the 'website' is a wa.me link → that IS their number.
        phone: normalizePhone(p.phoneNumber || p.phone) || normalizePhone(whatsappPhoneFromUrl(p.website)),
        // Map views carry the number straight off the Google Maps panel — the
        // strongest source there is; a lookup must not outvote it.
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
        facebook: facebookPage(mapsWebsite),
        cid: p.cid ? String(p.cid) : null,
        mapsUrl: p.cid
          ? `https://www.google.com/maps?cid=${p.cid}`
          : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name + ' ' + locationLabel)}`,
      };
      if (usable(biz)) good.push(biz);
    }
    return { fresh, good: byDistance(good) };
  };

  const textPage = async (q, page) => {
    const body = { q, location: locationLabel, gl, hl: 'en' };
    if (at) body.ll = `@${at.lat},${at.lng},${precision === 'precise' ? '14z' : '12z'}`; // a hint only
    if (page > 1) body.page = page;
    try { const raw = await serper('/places', body, apiKey, 12000, { memoryOnly: broke('/places') }); info.answered = true; return raw.places || []; }
    catch (e) { if (e.message !== 'cancelled' && !broke('/places')) log(`⚠️  Serper error (q="${q}" p${page}): ${e.message}`, 'warn'); return null; }
  };

  // ── A typed address: is it where the map thinks it is? ──
  // "Al Rawdah" once matched a village 60 km away. Google localises the words well, so
  // the middle of its answers decides. A pin needs no such check.
  let asked = 0;
  if (!(lat && lng)) {
    const places = await textPage(queries[0], 1); asked = 1;
    if (places && places.length) {
      const mid = { lat: median(places.map(p => p.latitude)), lng: median(places.map(p => p.longitude)) };
      if (mid.lat !== null && mid.lng !== null && !anywhere && (!at || haversineKm(at.lat, at.lng, mid.lat, mid.lng) > 25)) {
        log(`📍 Locality centre: ${mid.lat.toFixed(4)},${mid.lng.toFixed(4)} [${at ? 'results (geocode looked wrong)' : 'results'}]`);
        at = mid;
      }
      const { fresh, good } = collect(places);
      log(`🔤 Text scan: +${fresh} nearby (${places.filter(p => p.phoneNumber || p.phone).length} with phone, ${places.filter(p => p.website).length} with website)`);
      yield good;
    }
  }

  // ── The views: nearest and closest first, then wider ones up to the whole circle ──
  // Many Gulf businesses are listed only in Arabic, so where a category has an Arabic
  // phrase the two take turns. hl 'en' even then: bilingual places come back under the
  // same title as in the English views (no duplicate leads).
  const term = mapsTerm(category), cat = categoryInfo(category);
  const arabic = cat && cat.arabic && cat.arabic.length && isArabicMarket(country, areaText) ? cat.arabic[0] : null;
  let widest = 17; while (widest > 11 && viewKm(widest, at && at.lat) < keepKm * 1.8) widest--;
  const first = precision === 'precise' ? 17 : Math.max(14, widest);
  const views = [];
  if (at && !anywhere) for (let zoom = first; zoom >= widest; zoom--) for (const q of arabic && zoom < 17 ? [arabic, term] : [term]) views.push({ zoom, q, page: 1 });
  // A few views, then what is free, then (only when still short) more views. Remembered ones
  // cost nothing, so of the second lot only the paid ones count: "find more" walks through
  // everything already known and pays for what is new. Without credit all that is known is used.
  const few = efficient ? 2 + Math.floor(limit / 15) : 3 + Math.floor(limit / 10);
  const more = 2 + Math.floor(limit / 10) * (efficient ? 1 : 2), tight = () => thrifty || meter.isSaver();
  let viewed = 0, paid = 0, poor = 0;
  const look = async function* (enough) {
    while (views.length && !enough() && poor < 2) {
      const v = views.shift(), free = broke(); viewed++;
      const body = { q: v.q, hl: 'en', ll: `@${onGrid(at.lat, v.zoom)},${onGrid(at.lng, v.zoom)},${v.zoom}z` };
      if (v.page > 1) body.page = v.page;
      let places;
      try {
        const raw = await serper('/maps', body, apiKey, 12000, { memoryOnly: free });
        places = raw.places || []; info.answered = true;
        if (raw._ageMs === undefined) paid++;
      } catch (e) { if (e.message === 'cancelled') return; if (free) { viewed--; continue; } log(`⚠️  Point-zero scan ${v.zoom}z failed: ${e.message}`, 'warn'); poor++; continue; }
      const sites = info.withSite, known = info.excluded, { fresh, good } = collect(places, { mapsAuthoritative: true });
      if (fresh) log(`🎯 Point-zero scan ${v.zoom}z${v.page > 1 ? ' p' + v.page : ''}: +${fresh} nearby${info.withSite > sites ? `, ${info.withSite - sites} already show a website on Google Maps` : ''}${info.excluded > known ? `, ${info.excluded - known} already found before` : ''}`);
      // A full page of new places: the next page of the same view has twenty more, smaller
      // and less known ones, which are the ones without a website.
      if (places.length >= 18 && fresh >= 8 && v.zoom < 17 && v.page < 5) views.unshift({ ...v, page: v.page + 1 });
      // Hardly anything there: the next steps wider would hardly bring more.
      else if (fresh < 3) { let skip = v.zoom - 2; while (views.length && views[0].zoom > Math.max(skip, widest)) views.shift(); }
      poor = fresh < 3 && v.zoom === widest ? poor + 1 : 0;
      yield good;
    }
  };
  yield* look(() => viewed >= few);
  if (meter.isCancelled()) return;

  // ── Free sources: what Google's ranking did not show ──
  // They come after Google's own listings, which say more about a business.
  if (at && !anywhere) {
    const extra = (list) => {
      const good = [];
      for (const b of list || []) {
        const key = (b.name || '').toLowerCase().trim(), core = normalizeForMatch(b.name);
        if (!key || seen.has(key) || (core && seenCores.has(core)) || (b.phone && seenPhones.has(tail(b.phone)))) continue;
        if (isChain(b.name, category) || isAreaEcho(b.name, areaEchoText) || isOtherSalon(category, b.category || '', b.name, apart)) continue;
        seen.add(key); if (core) seenCores.add(core); if (b.phone) seenPhones.add(tail(b.phone));
        const site = cleanUrl(b.website); local.add(b.phone);
        const biz = {
          name: b.name, local, category: b.category || category, searchedCategory: category,
          address: b.address || null, phone: normalizePhone(b.phone), phoneElsewhere: true,
          website: site && isSocialOrDirectory(site) ? null : site,
          rating: null, reviewCount: 0, lat: b.lat ?? null, lng: b.lng ?? null,
          photoUrl: null, instagramHint: b.instagramHint || null, tiktokHint: b.tiktokHint || null, facebook: b.facebook || null, email: b.email || null, extra: true, sure: !!b.sure,
          mapsUrl: b.mapsUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(b.name + ' ' + (city || ''))}`,
        };
        if (usable(biz)) good.push(biz);
      }
      return byDistance(good);
    };
    const { findBusinessesOSM } = require('./osm'), alone = broke(); // nothing else will be asked
    const osm = withTimeout(findBusinessesOSM({
      category, location: areaText, country, lat: at.lat, lng: at.lng, radius_km: Math.min(Math.max(keepKm, 1), 10), limit: alone ? Math.max(30, 2 * limit) : 30, noWebsiteOnly: false, log: () => {},
    }), 12000, []).catch(() => []);
    const free = extra(await withTimeout(openPlaces.nearby({ lat: at.lat, lng: at.lng, radiusKm: keepKm, category, country, alone, limit: alone ? Math.max(40, 3 * limit) : Math.max(30, limit) }), alone ? 21000 : 9000, []));
    if (free.length) { log(`🗺️ The open map added ${free.length} nearby place${free.length > 1 ? 's' : ''}`); yield free; }
    const mapped = extra(await osm);
    if (mapped.length) { log(`🗺️ OpenStreetMap added ${mapped.length} nearby place${mapped.length > 1 ? 's' : ''} Google's ranking missed`); yield mapped; }
  }

  poor = Math.min(poor, 1); paid = 0;
  yield* look(() => !broke() && (tight() || paid >= more));
  if (meter.isCancelled()) return;

  // ── Text queries: the last resort (a kind of business the map views do not know) ──
  for (const [q, page] of (efficient ? [[0, 1], [1, 1]] : [[0, 1], [1, 1], [2, 1], [0, 2], [1, 2]]).slice(asked)) {
    if (!queries[q] || broke() || tight()) continue;
    const places = await textPage(queries[q], page);
    if (places && places.length) yield collect(places).good;
  }
  if (!info.seen && !info.answered && !meter.isCancelled() && !meter.isFree()) throw new Error('no answer from Google');
}

// Everything at once, for scripts: the nearest `limit` businesses and some spare ones.
async function findBusinessesSerper(opts) {
  const info = {}, out = [], cap = (opts.limit || 20) * 2;
  for await (const list of scanBusinesses({ ...opts, info })) { out.push(...list); if (out.length >= cap) break; }
  return out.sort((a, b) => a.dist - b.dist).slice(0, cap);
}

// A result about a shop of the same name in another place: "Pretty Kitty" in Hoboken once
// got the Instagram, TikTok and e-mail of a "Pretty Kitty" in Pennsylvania.
const isElsewhere = (business, text) => !!business.local && business.local.elsewhere(text);
const handleOf = r => String(handleIn(r, 'instagram') || handleIn(r, 'tiktok') || '').toLowerCase();
// The Instagram and TikTok results that may be theirs. The same name on the other network is the same shop.
function socialsAmong(business, results) {
  const theirs = new Set((results || []).filter(r => handleOf(r) && isElsewhere(business, `${r.title || ''} ${r.snippet || ''}`)).map(handleOf));
  for (const h of theirs) (business.others = business.others || new Set()).add(h);
  return (results || []).filter(r => !(business.others && business.others.has(handleOf(r))));
}

// Phone numbers in search results, only from pages about this business. Never a
// call-centre line: on a page we do not know, that is somebody else's company.
function phonesAbout(business, organic, areaText, cc, country) {
  const out = [];
  for (const r of organic || []) {
    const text = `${r.title || ''} ${r.snippet || ''}`, raw = bestPhone(text);
    if (!raw || isTollFreeNumber(raw, cc) || !isAbout(business.name, text, areaText) || isElsewhere(business, text)) continue;
    let host = ''; try { host = new URL(r.link).hostname; } catch {}
    const ownSite = nameInHost(host, business, { area: areaText, country }) === 'all';
    out.push({ raw, weight: ownSite ? 3 : isAbout(business.name, r.title, areaText) ? 2 : 1 });
  }
  return out;
}
// Their Facebook page: the name is in its address, or in the title together with the town.
function facebookAmong(business, results, areaText, country) {
  const here = namesPlace({ country, near: areaText });
  for (const r of results || []) {
    const page = facebookPage(r.link), text = `${r.title || ''} ${r.snippet || ''}`, name = page && page.split('/').pop();
    if (!page || isElsewhere(business, text)) continue;
    if ((/[a-z]{3}/i.test(name) && verifyHandle(name, business.name, areaText)) || (isAbout(business.name, r.title, areaText) && here(text))) return page;
  }
  return null;
}
// An e-mail address on a page about them. At another company's domain it is the directory's own.
function emailAbout(business, organic, areaText, country) {
  for (const r of organic || []) {
    const text = `${r.title || ''} ${r.snippet || ''}`, mail = extractEmail(text), host = mail && mail.split('@')[1];
    if (mail && (isMailProvider(host) || nameInHost(host, business, { area: areaText, country })) && isAbout(business.name, text, areaText) && !isElsewhere(business, text)) return mail;
  }
  return null;
}
// Google's info box may be about a bigger namesake. Names in different scripts cannot be compared: trusted.
function boxIsAbout(business, kg, areaText) {
  const ar = s => /[\u0621-\u064a]/.test(s), la = s => /[a-z]{3}/i.test(s), t = String(kg.title || ''), n = String(business.name || '');
  if (!t || !((ar(t) && ar(n)) || (la(t) && la(n)))) return true;
  return isAbout(n, `${t} ${areaText}`, areaText) || isAbout(t, `${n} ${areaText}`, areaText);
}

// A box about somebody else, most likely: its website is only one more page to check.
const boxAsResult = kg => ({ title: kg.title, snippet: [kg.type, kg.address, kg.description].filter(Boolean).join(' '), link: kg.website });

// What a remembered look-up is filed under: the business, not the words of the request.
const aboutKey = (kind, b) => (b.cid ? `${kind}|${b.cid}` : typeof b.lat === 'number' && typeof b.lng === 'number' ? `${kind}|${b.name.toLowerCase()}|${b.lat.toFixed(3)}|${b.lng.toFixed(3)}` : null);

// ── Step 3: look one business up with a single /search ───────────────────────

async function enrichBusiness(business, location, country, log, opts = {}) {
  // Works keyless — serper('/search') degrades to the free DDG/Bing engine.
  const apiKey = process.env.SERPER_API_KEY;

  log(`🔎 Enriching ${business.name}...`);

  // Disambiguate generic names ("ON", "Drip") with the category + location so we
  // search the right business, not a random match.
  const catWord = (business.category || '').split(/[,/|]/)[0].trim();
  const loc = [location || String(business.address || '').split(',').slice(-2).join(' ').trim(), country].filter(Boolean).join(' ');
  const query = [cleanSearchName(business.name), catWord, loc].filter(Boolean).join(' ');

  let data;
  try {
    data = await serper('/search', { q: query, gl: getCountryCode(country), hl: 'en', num: 9 }, apiKey, 10000, { fresh: !!opts.fresh, memoryOnly: !!opts.memoryOnly, about: aboutKey('main', business) });
    business._memAgeMs = data._ageMs || 0; // >0 = answered from memory (how old it is)
  } catch (e) {
    if (opts.memoryOnly) { business.notLooked = true; return business; }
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
  } else if (!business.website && kg.website && kgOurs) {
    business.website = cleanUrl(kg.website);
  }
  if (kgOurs && !business.address && kg.address) business.address = kg.address;
  // Is anything on Google about them at all? (A place from a free map may have closed long ago.)
  if ((data.organic || []).length) business.onGoogle = !!(kg.title && kgOurs) || data.organic.some(r => isAbout(business.name, `${r.title || ''} ${r.snippet || ''}`, areaText));

  const organic = data.organic || [];
  // Kept: siteAmong (own-site.js) looks for their website in these, and the AI reads them.
  business._results = organic.map(r => ({ title: r.title, snippet: r.snippet, link: r.link }));
  if (kg.website && !kgOurs && !isSocialOrDirectory(kg.website)) business._results.push(boxAsResult(kg));

  // Gather phone candidates from all sources, then pick by consensus (a real
  // number recurs; the wrong toll-free appears once) — fixes the ON Cafe bug.
  const phoneCandidates = [];
  if (business.phone) phoneCandidates.push({ raw: business.phone, weight: business.phoneFromMaps ? 6 : 3 });
  if (kgOurs && kg.phoneNumber) phoneCandidates.push({ raw: kg.phoneNumber, weight: 4 });
  phoneCandidates.push(...phonesAbout(business, organic, areaText, cc, country));

  for (const r of socialsAmong(business, organic)) {
    const snippet = `${r.title || ''} ${r.snippet || ''}`;
    if (!business.instagramHint) {
      const h = handleIn(r, 'instagram');
      // An Arabic-only name cannot be compared with a handle, so there the result's own words decide.
      const ours = h && (verifyHandle(h, business.name, areaText) || (!/[a-z]{3}/i.test(business.name) && isAbout(business.name, snippet, areaText)));
      if (ours && !isChain(h)) {
        business.instagramHint = { handle: h, url: `https://www.instagram.com/${h}/`, followers: parseFollowers(snippet), posts: parsePosts(snippet), bio: snippet.slice(0, 300) };
        const bioPhone = bestPhone(snippet);
        if (bioPhone) phoneCandidates.push({ raw: bioPhone, weight: 2 }); // IG bio number is reliable
      }
    }
  }

  business.facebook = business.facebook || (kgOurs && facebookPage(kg.website)) || facebookAmong(business, organic, areaText, country);
  business.emailSeen = emailAbout(business, organic, areaText, country);

  // The number on the business's own listing stands. Other pages only decide
  // when the listing has none, or has a call-centre line.
  if (!business.phone || isTollFreeNumber(business.phone, cc) || !pickPhone([{ raw: business.phone }], cc)) {
    const consensus = pickPhone(phoneCandidates, cc);
    if (consensus) business.phone = consensus;
  }
  // The number in Google's own info box is the number on its Google listing.
  if (kgOurs && kg.phoneNumber && toNational(kg.phoneNumber, cc) === toNational(business.phone, cc)) business.phoneOnGoogle = true;

  if (business.website) log(`🌐 Website: ${business.website}`);
  if (business.phone) log(`📞 Phone: ${business.phone}`);
  if (business.instagramHint) log(`📸 Instagram: @${business.instagramHint.handle}${business.instagramHint.followers ? ` (${business.instagramHint.followers.toLocaleString()} followers)` : ''}`);

  return business;
}

// ── Thorough: a second look for what is still missing ─────────────────────────
// One request asks for their Instagram and TikTok together, and the same answer is read for
// a website and a phone number: Google's results are a sample, and a second one shows much of
// what the first missed (e.g. sevenbeans.co). It used to be up to five requests, one for the
// website and two for each network.
async function secondLook(business, city, country, log) {
  // Works keyless — serper('/search') degrades to the free DDG/Bing engine.
  const apiKey = process.env.SERPER_API_KEY;
  const cc = getCountryCode(country);
  const wanted = [!business.instagramHint && 'instagram', !business.tiktokHint && 'tiktok'].filter(Boolean).join(' ');
  const q = [cleanSearchName(business.name) || business.name, city, country, wanted].filter(Boolean).join(' ');

  let data;
  try { data = await serper('/search', { q, gl: cc, hl: 'en', num: 10 }, apiKey, 10000, { about: aboutKey('social', business) }); }
  catch { return business; }
  const areaText = [city, country, business.address].filter(Boolean).join(' ');
  const kg = data.knowledgeGraph || {}, kgOurs = boxIsAbout(business, kg, areaText);
  const organic = data.organic || [];
  business._results = (business._results || []).concat(organic.map(r => ({ title: r.title, snippet: r.snippet, link: r.link })));

  if (kgOurs && kg.website && isSocialOrDirectory(kg.website)) {
    const social = extractSocialHandle(kg.website);
    if (social?.platform === 'instagram' && !business.instagramHint) business.instagramHint = { handle: social.handle, url: `https://www.instagram.com/${social.handle}/` };
    else if (social?.platform === 'tiktok' && !business.tiktokHint) business.tiktokHint = social.handle;
  }
  if (!business.instagramHint) business.instagramHint = instagramFromResults(socialsAmong(business, organic), business.name, city, country);
  business.facebook = business.facebook || (kgOurs && facebookPage(kg.website)) || facebookAmong(business, organic, areaText, country);
  business.emailSeen = business.emailSeen || emailAbout(business, organic, areaText, country);
  if (!business.tiktokHint) business.tiktokHint = (tiktokFromResults(socialsAmong(business, organic), business.name, null, areaText) || {}).handle || null;

  if (!business.website && kg.website && !isSocialOrDirectory(kg.website) && !tldCountryConflict(kg.website, cc)) {
    if (kgOurs) { business.website = cleanUrl(kg.website); log(`🌐 Website (second look): ${business.website}`); }
    else business._results.push(boxAsResult(kg));
  }

  if (!business.phone) {
    const cands = [];
    if (kgOurs && kg.phoneNumber) cands.push({ raw: kg.phoneNumber, weight: 4 });
    cands.push(...phonesAbout(business, organic, areaText, cc, country));
    const pick = pickPhone(cands, cc);
    if (pick) { business.phone = pick; log(`📞 Phone (second look): ${pick}`); }
  }
  return business;
}

module.exports = { scanBusinesses, findBusinessesSerper, enrichBusiness, secondLook, socialsAmong, facebookAmong, emailAbout, aboutKey, phonesAbout, boxIsAbout, isChain, isAreaEcho };
