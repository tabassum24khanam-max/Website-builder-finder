// Reads the free map (see open-places.js for what it is). Runs as a program of its own.
//
//   match(biz)   what the map knows about a business Google listed.
//   nearby(…)    businesses of the searched kind that the paid map views did not show.

const { haversineKm, toNational, isValidPhone, getCountryCode, normalizePhone, isSocialOrDirectory, extractSocialHandle, cleanUrl } = require('./util');
const { nameWords, plain } = require('./identity');
const { categoryInfo } = require('./categories');
const { queue } = require('./own-site');

const CATALOG = 'https://stac.overturemaps.org/catalog.json';
const TILES = 'https://overturemaps-extras-us-west-2.s3.amazonaws.com/tiles/';
const Z = 14, N = 2 ** Z;      // squares of about 2 km
const KEEP = 60000;            // places kept in memory, all searches together (about 40 MB at most)
const DAY = 864e5;

let source = null, opening = null, offUntil = 0, failures = 0;
const enabled = () => Date.now() > offUntil;

// The newest monthly release (old ones are deleted, so the name is looked up again every few days).
function opened() {
  if (source && Date.now() - source.at < 3 * DAY) return source;
  if (!opening) opening = (async () => {
    const [{ PMTiles }, { VectorTile }, { PbfReader }] = await Promise.all([import('pmtiles'), import('@mapbox/vector-tile'), import('pbf')]);
    const r = await fetch(CATALOG, { signal: AbortSignal.timeout(6000) });
    const name = r.ok ? String((await r.json()).latest || '') : '';
    if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(name)) throw new Error('no release found');
    return (source = { at: Date.now(), VectorTile, PbfReader, tiles: new PMTiles(`${TILES}${name}/places.pmtiles`) });
  })().finally(() => { opening = null; });
  return opening;
}

const tileX = lng => Math.floor((lng + 180) / 360 * N);
const tileY = lat => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * N); };
const parse = s => { try { return JSON.parse(s); } catch (_) { return null; } };

const tail = p => String(p || '').replace(/\D/g, '').slice(-9); // the same line, however it is written
async function readSquare(x, y) {
  const { tiles, VectorTile, PbfReader } = await opened();
  const r = await tiles.getZxy(Z, x, y, AbortSignal.timeout(8000));
  const layer = r && new VectorTile(new PbfReader(new Uint8Array(r.data))).layers.place;
  const out = [];
  for (let i = 0; layer && i < layer.length; i++) {
    if (i % 500 === 499) await new Promise(setImmediate); // Manhattan has 20,000 in one square: let the others in between
    const f = layer.feature(i), q = f.properties, name = String(q['@name'] || '').trim();
    const phones = (q.phones && parse(q.phones)) || [], chain = /"wikidata":"/.test(q.brand || '');
    const web = q.websites && (parse(q.websites) || []).map(cleanUrl).find(u => u && !isSocialOrDirectory(u));
    const socials = q.socials ? (parse(q.socials) || []).map(extractSocialHandle).filter(Boolean) : [];
    if (!name || /permanently/.test(q.operating_status || '') || !(phones.length || web || socials.length || chain)) continue; // nothing to learn from it
    const g = f.loadGeometry()[0][0];
    const p = {
      name, phones, tails: phones.map(tail), kind: kindOf(q),
      lng: (x + g.x / layer.extent) / N * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + g.y / layer.extent) / N))) * 180 / Math.PI,
    };
    const common = /"common":\{"/.test(q.names || '') && Object.values(parse(q.names).common).filter(n => typeof n === 'string' && n !== name);
    if (common && common.length) p.others = [...new Set(common)];
    if (web) p.web = web;
    if (chain) p.chain = true;
    for (const s of socials) if (!p[s.platform]) p[s.platform] = s.handle;
    if (!web && !chain && phones.length && +q.confidence >= 0.7) { // good enough to be shown as an extra
      const a = (parse(q.addresses) || [])[0] || {};
      p.address = [a.freeform, a.locality].filter(Boolean).join(', ') || null;
      p.seen = (String(q.sources || '').match(/"update_time":"\d{4}-\d\d-\d\d/g) || []).map(t => t.slice(-10)).sort().pop() || '';
    }
    out.push(p);
  }
  return out;
}
const kinds = new Map(); // the same thousand labels again and again
function kindOf(q) {
  const raw = q.taxonomy || q.basic_category || '';
  if (!kinds.has(raw)) { const h = (parse(raw) || {}).hierarchy; kinds.set(raw, Array.isArray(h) ? h.join('>') : String(q.basic_category || '')); }
  return kinds.get(raw);
}
const namesOf = p => (p.others ? [p.name, ...p.others] : [p.name]);

const loading = queue(2); // big ones take a lot of memory while they are unpacked
const squares = new Map(); // "x/y" → { places: promise, size }, least recently used first
function square(x, y) {
  const key = x + '/' + y;
  let s = squares.get(key);
  if (s) squares.delete(key);
  else {
    s = { size: 0 };
    s.places = loading(() => (enabled() ? readSquare(x, y) : [])).then(list => {
      if (list.length) failures = 0;
      s.size = list.length;
      let all = 0; for (const o of squares.values()) all += o.size;
      for (const [k, o] of squares) { if (all <= KEEP) break; if (o !== s && o.size) { all -= o.size; squares.delete(k); } }
      return list;
    }, e => {
      squares.delete(key); source = null; // a new release may have taken the place of this one
      if (++failures >= 6) { failures = 0; offUntil = Date.now() + 10 * 60000; console.log(`Free map not reachable (${e.message}). Searches go on without it.`); }
      return [];
    });
  }
  squares.set(key, s);
  return s.places;
}
function squaresAround(lat, lng, km) {
  const dy = km / 111.32, dx = dy / Math.cos(lat * Math.PI / 180), jobs = [];
  for (let x = tileX(lng - dx); x <= tileX(lng + dx); x++) for (let y = tileY(lat + dy); y <= tileY(lat - dy); y++) jobs.push(square(x, y));
  return Promise.all(jobs);
}

// "Shrimp Anatomy" and "Shrimp Anatomy Restaurant" are one business, "Marco" and "Marco Polo" are two.
function sameName(a, b, area = '') {
  const A = nameWords(a, area), B = nameWords(b, area);
  for (const s of ['latin', 'arabic']) {
    const x = A[s], y = B[s];
    if (!x.length || !y.length) continue;
    const both = x.filter(w => y.includes(w)).length;
    if (both === x.length && both === y.length && x.join('').length >= 3) return true;
    if (both >= 2 && both === Math.min(x.length, y.length)) return true;
    if (x.join('').length >= 6 && x.join('') === y.join('')) return true;
  }
  return false;
}

// What the free map knows about this business, or null. Several entries can be about it
// (one from Facebook, one from Foursquare): together they know more.
async function match(biz, { country, area = '' } = {}) {
  if (!enabled() || typeof biz.lat !== 'number' || typeof biz.lng !== 'number') return null;
  const cc = getCountryCode(country), number = tail(biz.phone), ours = [];
  for (const places of await squaresAround(biz.lat, biz.lng, 0.3)) for (const p of places) {
    const phone = number.length >= 7 && p.tails.includes(number), close = Math.abs(p.lat - biz.lat) < 0.004;
    if (!phone && !close) continue;
    const km = haversineKm(biz.lat, biz.lng, p.lat, p.lng);
    if ((phone && km < 3) || (km <= 0.35 && namesOf(p).some(n => sameName(biz.name, n, area)))) ours.push({ p, rank: (phone ? 0 : 1) + km });
  }
  if (!ours.length) return null;
  ours.sort((a, b) => a.rank - b.rank);
  const first = f => { for (const { p } of ours) { const v = f(p); if (v) return v; } return null; };
  return {
    website: first(p => p.web), instagram: first(p => p.instagram), tiktok: first(p => p.tiktok), chain: ours.some(o => o.p.chain),
    phone: first(p => p.phones.map(normalizePhone).find(n => isValidPhone(n, cc))),
    latin: first(p => namesOf(p).find(n => (n.match(/[a-z]/gi) || []).length >= 4)), // how the name is written in Latin letters
  };
}

// Is it the searched kind? By the map's own label, by the name for kinds that are
// written in it ("… للمقاولات"), or by the words of a kind somebody typed.
function kindTest(category) {
  const info = categoryInfo(category);
  if (info) {
    const kind = info.open ? new RegExp(info.open) : null, name = info.osmNameRegex ? new RegExp(info.osmNameRegex, 'i') : null;
    return p => (!!kind && kind.test(p.kind)) || (!!name && namesOf(p).some(n => name.test(n)));
  }
  const words = plain(category).split(/[^a-z0-9\u0621-\u064a]+/).filter(w => w.length >= 3).map(w => w.replace(/(?:ies|es|s)$/, ''));
  return p => { const all = plain(`${p.kind.replace(/[_>]/g, ' ')} ${namesOf(p).join(' ')}`); return words.length > 0 && words.every(w => all.includes(w)); };
}
const label = kind => { const k = kind.split('>').pop().replace(/_/g, ' '); return k ? k[0].toUpperCase() + k.slice(1) : null; };

// Reachable businesses of this kind without a website, nearest first. Only entries that
// are likely to be real and current: known well enough, with a phone number, not a chain.
async function nearby({ lat, lng, radiusKm = 5, category, country, limit = 40 }) {
  if (!enabled() || typeof lat !== 'number' || typeof lng !== 'number') return [];
  const cc = getCountryCode(country), fits = kindTest(category), year = new Date(Date.now() - 500 * DAY).toISOString().slice(0, 10);
  const found = new Map();
  for (const km of [...new Set([Math.min(1.5, radiusKm), Math.min(3.5, radiusKm), Math.min(6, radiusKm)])]) { // a few squares first, more only when needed
    for (const places of await squaresAround(lat, lng, km)) for (const p of places) {
      if (p.seen === undefined || (p.seen && p.seen < year) || !fits(p)) continue;
      const far = haversineKm(lat, lng, p.lat, p.lng);
      if (far > radiusKm) continue;
      const phone = p.phones.map(normalizePhone).find(n => isValidPhone(n, cc));
      const key = phone && toNational(phone, cc);
      if (!phone || (found.has(key) && found.get(key).far <= far)) continue;
      found.set(key, { far, p, phone });
    }
    if (found.size >= limit) break;
  }
  return [...found.values()].sort((a, b) => a.far - b.far).slice(0, limit).map(({ p, phone }) => ({
    name: p.name, category: label(p.kind) || category, address: p.address, phone, website: null, lat: p.lat, lng: p.lng,
    instagramHint: p.instagram ? { handle: p.instagram, url: `https://www.instagram.com/${p.instagram}/` } : null, tiktokHint: p.tiktok,
  }));
}

// The squares around the pin are read while the first map view is still on its way.
const warm = async (lat, lng) => { if (enabled() && typeof lat === 'number' && typeof lng === 'number') await squaresAround(lat, lng, 0.5); };

const does = { match, nearby, warm };
if (process.send && require.main === module) {
  process.on('message', async ({ id, what, args }) => {
    let answer = null;
    try { answer = await does[what](...args); } catch (e) { console.log(`Free map: ${e.message}`); }
    try { process.send({ id, answer: answer === undefined ? null : answer }); } catch (_) {}
  });
  process.on('disconnect', () => process.exit(0)); // never outlives the server
}

module.exports = { match, nearby, warm, sameName };
