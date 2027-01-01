// Business discovery using Google Places API (New)
// One API call returns name, phone, address, website, coords, photo — no scraping

const https = require('https');
const { haversineKm, isSocialOrDirectory, extractSocialHandle, facebookPage, whatsappPhoneFromUrl } = require('./util');

const PLACES_BASE = 'https://places.googleapis.com/v1';

// Chain filter shared with the Serper path (whole-word, same list).
const { isChain } = require('./chains');

async function findBusinessesPlaces({ category, location, city, neighborhood, zip, country, lat, lng, radius_km = 5, limit = 20, log }) {
  const apiKey = process.env.GOOGLE_PLACES_API_KEY;
  if (!apiKey) throw new Error('GOOGLE_PLACES_API_KEY not set in environment');

  const cityLabel = city || location || '';
  const areaText = [neighborhood, cityLabel].filter(Boolean).join(', ') || cityLabel;
  const fullArea = `${areaText}${country ? ', ' + country : ''}`;
  log(`🔍 Google Places: "${category}" in ${fullArea}...`);

  // Center: a map pin if given, else a Google geocode of the area (reliable).
  let centerLat = lat, centerLng = lng;
  if (!centerLat || !centerLng) {
    const coords = await geocodeCity(areaText, country, apiKey);
    centerLat = coords.latitude;
    centerLng = coords.longitude;
    log(`📍 Center: ${centerLat.toFixed(4)}, ${centerLng.toFixed(4)}`);
  }

  const fieldMask = [
    'places.id', 'places.displayName', 'places.formattedAddress',
    'places.nationalPhoneNumber', 'places.internationalPhoneNumber', 'places.websiteUri',
    'places.rating', 'places.userRatingCount', 'places.location',
    'places.types', 'places.businessStatus', 'nextPageToken',
  ].join(',');

  const rawPlaces = [];

  // POINT-ZERO PASS — searchNearby with rankPreference DISTANCE is the ONLY
  // Google API that returns places strictly nearest-first from a point (text
  // search ranks by prominence and misses small spots near the pin). Run it
  // first whenever we have a pin/geocode; the text pass below tops up.
  const catInfo = require('./categories').categoryInfo(category);
  const nearbyTypes = catInfo && catInfo.placesTypes && catInfo.placesTypes.length ? catInfo.placesTypes : null;
  if (centerLat && centerLng && nearbyTypes) {
    try {
      const data = await postJson(`${PLACES_BASE}/places:searchNearby`, {
        includedTypes: nearbyTypes,
        maxResultCount: 20,
        rankPreference: 'DISTANCE',
        languageCode: 'en',
        locationRestriction: { circle: { center: { latitude: centerLat, longitude: centerLng }, radius: Math.min((radius_km || 5) * 1000, 50000) } },
      }, { 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': fieldMask.replace(',nextPageToken', '') });
      const got = data.places || [];
      if (got.length) log(`🎯 Nearest-first scan: ${got.length} places from point zero`);
      rawPlaces.push(...got);
    } catch (e) { log(`⚠️  Nearby scan failed (${e.message}) — using text search only`, 'warn'); }
  }

  // TEXT PASS — up to 2 pages (≈40 candidates) so we still hit the requested
  // count after chain + locality filtering.
  let pageToken = null;
  for (let page = 0; page < 2; page++) { // 2 pages (≈40 candidates) — keeps cost down
    const requestBody = {
      textQuery: `${category} in ${fullArea}`,
      maxResultCount: 20,
      languageCode: 'en',
      locationBias: {
        circle: {
          center: { latitude: centerLat, longitude: centerLng },
          radius: Math.min((radius_km || 5) * 1000, 50000),
        },
      },
    };
    if (pageToken) requestBody.pageToken = pageToken;
    let data;
    try {
      data = await postJson(`${PLACES_BASE}/places:searchText`, requestBody, {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': fieldMask,
      });
    } catch (e) {
      if (page === 0) throw new Error(`Google Places API error: ${e.message}`);
      break;
    }
    for (const p of (data.places || [])) rawPlaces.push(p);
    pageToken = data.nextPageToken || null;
    if (!pageToken || rawPlaces.length >= limit * 3) break;
  }

  // Arabic markets: many Gulf businesses are listed only in Arabic — one extra
  // text page with the category's Arabic phrase (only categories that have one).
  if (catInfo && catInfo.arabic && catInfo.arabic.length) {
    const { isArabicMarket } = require('./categories');
    if (isArabicMarket(country, fullArea)) {
      try {
        const data = await postJson(`${PLACES_BASE}/places:searchText`, {
          textQuery: `${catInfo.arabic[0]} ${fullArea}`, maxResultCount: 20, languageCode: 'ar',
          locationBias: { circle: { center: { latitude: centerLat, longitude: centerLng }, radius: Math.min((radius_km || 5) * 1000, 50000) } },
        }, { 'X-Goog-Api-Key': apiKey, 'X-Goog-FieldMask': fieldMask.replace(',nextPageToken', '') });
        const got = data.places || [];
        if (got.length) log(`🔤 Arabic pass ("${catInfo.arabic[0]}"): ${got.length} places`);
        rawPlaces.push(...got);
      } catch (e) { log(`⚠️  Arabic Places pass failed (${e.message})`, 'warn'); }
    }
  }

  if (!rawPlaces.length) {
    log('⚠️  Google Places returned no results');
    return [];
  }

  // HARD locality filter — same guarantee as the Serper path: tight when a
  // sub-area was targeted (pin / zip / neighbourhood), wider for a whole city.
  const targeted = !!(lat && lng) || !!zip || !!neighborhood;
  // Small grace over the chosen radius; no 3km floor — 1km must mean 1km.
  const filterKm = targeted ? Math.max((radius_km || 5) * 1.3, 1.2) : 30;

  const out = [];
  const seenIds = new Set(); // nearby + text passes overlap — dedupe by id/name
  for (const place of rawPlaces) {
    const name = place.displayName?.text || place.displayName || '';
    if (!name) continue;
    const dupKey = place.id || name.toLowerCase();
    if (seenIds.has(dupKey)) continue;
    seenIds.add(dupKey);
    if (place.businessStatus === 'CLOSED_PERMANENTLY') continue;
    if (isChain(name, category)) { log(`⏭️  Chain skipped: ${name}`); continue; }
    const plat = place.location?.latitude, plng = place.location?.longitude;
    if (typeof plat === 'number' && typeof plng === 'number') {
      if (haversineKm(centerLat, centerLng, plat, plng) > filterKm) continue;
    }
    // Some tiny businesses list an Instagram/TikTok link as their Google Maps
    // "website" (no real site) — first-party data, so trust it as a social
    // handle directly instead of letting it masquerade as a website.
    const placeWebsite = place.websiteUri || null;
    const social = placeWebsite && isSocialOrDirectory(placeWebsite) ? extractSocialHandle(placeWebsite) : null;
    out.push({
      name,
      category,
      searchedCategory: category,
      address: place.formattedAddress || null,
      // Authoritative — straight from Google Maps (the number/site you see in the app).
      phone: place.nationalPhoneNumber || place.internationalPhoneNumber || whatsappPhoneFromUrl(placeWebsite) || null,
      website: placeWebsite && isSocialOrDirectory(placeWebsite) ? null : placeWebsite, // wa.me / Linktree / directories are not a real site
      rating: place.rating || null,
      reviewCount: place.userRatingCount || 0,
      lat: plat || null,
      lng: plng || null,
      photoUrl: null,
      instagramHint: social?.platform === 'instagram' ? { handle: social.handle, url: `https://www.instagram.com/${social.handle}/` } : null,
      tiktokHint: social?.platform === 'tiktok' ? social.handle : null,
      facebook: facebookPage(placeWebsite),
      fromPlaces: true, // tells the pipeline the phone/website are already authoritative
      mapsUrl: place.id
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${place.id}`
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name + ' ' + fullArea)}`,
    });
    if (out.length >= limit * 3) break;
  }

  // Nearest-first — point zero is the pin, results radiate outward from it.
  out.forEach(b => { b._d = (typeof b.lat === 'number') ? haversineKm(centerLat, centerLng, b.lat, b.lng) : 9999; });
  out.sort((a, b) => a._d - b._d);
  out.forEach(b => delete b._d);

  log(`✅ ${out.length} businesses within the locality (Google Places — phone & website included)`);
  return out;
}

async function geocodeCity(location, country, apiKey) {
  const body = {
    textQuery: `${location}${country ? ', ' + country : ''}`,
    maxResultCount: 1,
  };
  const data = await postJson(`${PLACES_BASE}/places:searchText`, body, {
    'X-Goog-Api-Key': apiKey,
    'X-Goog-FieldMask': 'places.location',
  });
  // No answer means the next source gets its turn. (It used to become the middle
  // of Riyadh, wherever the customer had asked for.)
  if (!data.places?.[0]?.location) throw new Error(`could not find "${body.textQuery}" on the map`);
  return data.places[0].location;
}

async function fetchPhotoUrl(photoName, apiKey) {
  // skipHttpRedirect=true → returns JSON with photoUri (CDN URL, no key needed)
  const url = `${PLACES_BASE}/${photoName}/media?maxHeightPx=600&maxWidthPx=800&skipHttpRedirect=true&key=${apiKey}`;
  const data = await getJson(url);
  return data.photoUri || null;
}

function postJson(url, body, headers) {
  return new Promise((resolve, reject) => {
    const bodyStr = JSON.stringify(body);
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(bodyStr),
        ...headers,
      },
    }, res => {
      let d = '';
      res.setEncoding('utf8'); // decode multi-byte (Arabic) characters safely across chunks
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(d);
          if (parsed.error) reject(new Error(parsed.error.message || JSON.stringify(parsed.error)));
          else resolve(parsed);
        } catch (e) { reject(new Error(`Parse error: ${d.slice(0, 300)}`)); }
      });
    });
    req.on('error', reject);
    req.setTimeout(15000, () => { req.destroy(); reject(new Error('timeout')); });
    req.write(bodyStr);
    req.end();
  });
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: 'GET',
    }, res => {
      let d = '';
      res.setEncoding('utf8'); // decode multi-byte (Arabic) characters safely across chunks
      res.on('data', c => d += c);
      res.on('end', () => {
        try { resolve(JSON.parse(d)); }
        catch (e) { reject(new Error(`Parse error: ${d.slice(0, 200)}`)); }
      });
    });
    req.on('error', reject);
    req.setTimeout(10000, () => { req.destroy(); reject(new Error('timeout')); });
    req.end();
  });
}

module.exports = { findBusinessesPlaces };
