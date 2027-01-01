// Reads the free map (see open-places.js for what it is). Runs as a program of its own.
//
//   match(biz)   what the map knows about a business Google listed.
//   nearby(…)    businesses of the searched kind that the paid map views did not show.

const fs = require('fs').promises;
const os = require('os');
const path = require('path');
const { haversineKm, toNational, isValidPhone, getCountryCode, normalizePhone, isSocialOrDirectory, extractSocialHandle, facebookPage, whatsappPhoneFromUrl, extractEmail, cleanUrl, withTimeout } = require('./util');
const { nameWords, plain } = require('./identity');
const { categoryInfo } = require('./categories');
const { queue } = require('./own-site');
const { unpack, openLayer, shelf, toFile, fromFile } = require('./map-square');

const FILES = 'https://overturemaps-extras-us-west-2.s3.amazonaws.com/';
const CATALOG = 'https://stac.overturemaps.org/catalog.json';
const Z = 14, N = 2 ** Z;      // squares of about 2 km
const KEEP = 24e6;             // bytes of squares kept in memory, for all searches together: some 150,000 places
const SHELF = path.join(os.tmpdir(), 'leadhunter-map2'), SHELF_MAX = 150e6; // and on the disk for temporary files
const DAY = 864e5;

let source = null, opening = null, offUntil = 0, failures = 0;
const enabled = () => Date.now() > offUntil;

// The newest monthly release. Old ones are deleted, so the name is looked up again every few
// days: in the list of files, or else in the catalog (which turns busy addresses away).
const get = async url => { const r = await fetch(url, { signal: AbortSignal.timeout(6000) }); return r.ok ? r.text() : ''; };
async function newest() {
  const names = text => [...new Set(text.match(/\d{4}-\d\d-\d\d\.\d+/g) || [])].sort().reverse().slice(0, 2);
  const listed = names(await get(`${FILES}?list-type=2&prefix=tiles/&delimiter=/`).catch(() => ''));
  return listed.length ? listed : names(String((parse(await get(CATALOG)) || {}).latest || ''));
}
function opened() {
  if (source && Date.now() - source.at < 3 * DAY) return source;
  if (!opening) opening = (async () => {
    const { PMTiles, SharedPromiseCache } = await import('pmtiles');
    let problem = new Error('no release found');
    for (const name of await newest()) {
      const tiles = new PMTiles(`${FILES}tiles/${name}/places.pmtiles`, new SharedPromiseCache(12), packed => Buffer.from(packed)); // squares stay packed until their turn comes
      try { await tiles.getHeader(); return (source = { at: Date.now(), name, tiles }); } catch (e) { problem = e; } // listed, but not all there yet: the one before
    }
    throw problem;
  })().finally(() => { opening = null; });
  return opening;
}

const tileX = lng => Math.floor((lng + 180) / 360 * N);
const tileY = lat => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * N); };
const lngOf = x => x / N * 360 - 180;
const latOf = y => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / N))) * 180 / Math.PI;
const parse = s => { try { return JSON.parse(s); } catch (_) { return null; } };

const FACEBOOK = 'https://www.facebook.com/'; // not kept with every place
const tail = p => +String(p || '').replace(/\D/g, '').slice(-9); // the same line, however it is written
const FIELDS = ['phones', 'websites', 'socials', 'brand', '@name', 'operating_status', 'names', 'confidence', 'addresses', 'sources', 'taxonomy', 'basic_category', 'emails'];
const [PHONES, SITES, SOCIALS, BRAND, NAME, STATUS, NAMES, CONFIDENCE, ADDRESSES, SOURCES, TAXONOMY, CATEGORY, EMAILS] = FIELDS.keys();
async function readSquare(x, y) {
  const { tiles, name } = await opened(), file = path.join(SHELF, `${name}-${x}-${y}`);
  const before = await fs.readFile(file).then(fromFile).catch(() => null);
  if (before) { const now = new Date(); fs.utimes(file, now, now).catch(() => {}); return before; }
  const r = await tiles.getZxy(Z, x, y, AbortSignal.timeout(8000));
  const places = r ? await unpacking(() => placesIn(r.data, x, y)) : NOTHING;
  putAway(file, places).catch(() => {});
  return places;
}
// Unpacking Manhattan takes half a second, reading it back from the disk almost nothing. The
// next search in the same town starts there, also when this program was closed in between.
async function putAway(file, places) {
  await fs.mkdir(SHELF, { recursive: true, mode: 0o700 });
  await fs.writeFile(file + '.new', toFile(places));
  await fs.rename(file + '.new', file);
  const files = await Promise.all((await fs.readdir(SHELF)).map(async f => { const s = await fs.stat(path.join(SHELF, f)); return { f, size: s.size, at: s.mtimeMs }; }));
  let all = files.reduce((n, o) => n + o.size, 0);
  for (const { f, size } of files.sort((a, b) => a.at - b.at)) { if (all <= SHELF_MAX) break; all -= size; await fs.unlink(path.join(SHELF, f)); }
}
async function placesIn(packed, x, y) {
  const bytes = await unpack(packed), q = bytes && openLayer(bytes, 'place', FIELDS);
  if (!q) return NOTHING;
  const kept = shelf(q.length);
  for (let i = 0; i < q.length; i++) {
    if (i % 500 === 499) await new Promise(setImmediate); // Manhattan has 40,000 in one square: let the others in between
    q.go(i);
    const phones = parse(q.read(PHONES)) || [], chain = /"wikidata":"/.test(q.read(BRAND) || '');
    // Many a shop has its Instagram, Facebook or WhatsApp where the website belongs.
    const sites = (parse(q.read(SITES)) || []).map(cleanUrl).filter(Boolean), web = sites.find(u => !isSocialOrDirectory(u));
    const pages = [...(parse(q.read(SOCIALS)) || []), ...sites], socials = pages.map(extractSocialHandle).filter(Boolean), facebook = pages.map(facebookPage).find(Boolean);
    const mail = extractEmail((parse(q.read(EMAILS)) || []).join(' '));
    if (!phones.length) phones.push(...sites.map(whatsappPhoneFromUrl).filter(Boolean));
    if (!(phones.length || web || socials.length || facebook || mail || chain)) continue; // nothing to learn from it
    const name = String(q.read(NAME) || '').trim();
    if (!name || /permanently/.test(q.read(STATUS) || '')) continue;
    const p = { name, phones }, spot = { lat: latOf(y + q.y / q.extent), lng: lngOf(x + q.x / q.extent), kind: kindOf(q.read(TAXONOMY) || '', q.read(CATEGORY) || ''), seen: 0, numbers: phones.map(tail) };
    const names = q.read(NAMES) || '', common = /"common":\{"/.test(names) && Object.values(parse(names).common).filter(n => typeof n === 'string' && n !== name);
    if (common && common.length) p.others = [...new Set(common)];
    if (web) p.web = web;
    if (chain) p.chain = true;
    for (const s of socials) if (!p[s.platform]) p[s.platform] = s.handle;
    if (facebook) p.facebook = facebook.slice(FACEBOOK.length);
    if (mail) p.mail = mail;
    const sure = +q.read(CONFIDENCE); // how certain the map is that it is there, from 0 to 1
    if (sure >= 0.9) p.sure = true;
    if (!web && !chain && sure >= 0.7 && (phones.length || socials.length || facebook || mail)) { // good enough to be shown as an extra
      const a = (parse(q.read(ADDRESSES)) || [])[0] || {};
      p.address = [a.freeform, a.locality].filter(Boolean).join(', ') || null;
      const dates = (String(q.read(SOURCES) || '').match(/"update_time":"\d{4}-\d\d-\d\d/g) || []).map(t => day(t.slice(-10)));
      spot.seen = Math.max(1, ...dates); // 1: nobody knows when
    }
    kept.add(p, spot);
  }
  if (bytes.length > 4e6 && global.gc) setImmediate(global.gc); // gives the big block back before the next one comes
  return kept.done();
}
const day = iso => +iso.replace(/-/g, ''); // "2026-03-31" → 20260331
const NOTHING = shelf(0).done();
const kinds = new Map(); // the same thousand labels again and again
function kindOf(taxonomy, category) {
  const raw = taxonomy || category;
  if (!kinds.has(raw)) { const h = (parse(raw) || {}).hierarchy; kinds.set(raw, Array.isArray(h) ? h.join('>') : category); }
  return kinds.get(raw);
}
const namesOf = p => (p.others ? [p.name, ...p.others] : [p.name]);

const loading = queue(3), unpacking = queue(1); // a busy one takes 50 MB while it is unpacked
const squares = new Map(); // "x/y" → { places: promise, bytes }, least recently used first
function square(x, y) {
  const key = x + '/' + y;
  let s = squares.get(key);
  if (s) squares.delete(key);
  else {
    s = { bytes: 0 };
    s.places = loading(() => (enabled() ? readSquare(x, y) : NOTHING)).then(places => {
      if (places.length) failures = 0;
      s.bytes = places.bytes;
      let all = 0; for (const o of squares.values()) all += o.bytes;
      for (const [k, o] of squares) { if (all <= KEEP) break; if (o !== s && o.bytes) { all -= o.bytes; squares.delete(k); } }
      return places;
    }, e => {
      squares.delete(key); source = null; // a new release may have taken the place of this one
      if (++failures >= 6) { failures = 0; offUntil = Date.now() + 10 * 60000; console.log(`Free map not reachable (${e.message}). Searches go on without it.`); }
      return NOTHING;
    });
  }
  squares.set(key, s);
  return s.places;
}
// The squares up to `km` from a spot, nearest first. `from`: how far away the nearest corner or side is.
function squaresAround(lat, lng, km) {
  const dy = km / 111.32, dx = dy / Math.cos(lat * Math.PI / 180), list = [], within = (v, a, b) => Math.min(Math.max(v, a), b);
  for (let x = tileX(lng - dx); x <= tileX(lng + dx); x++) for (let y = Math.max(0, tileY(lat + dy)); y <= Math.min(N - 1, tileY(lat - dy)); y++) {
    const from = haversineKm(lat, lng, within(lat, latOf(y + 1), latOf(y)), within(lng, lngOf(x), lngOf(x + 1)));
    list.push({ x: (x + N) % N, y, from }); // east of Fiji the map goes on at its other end
  }
  return list.sort((a, b) => a.from - b.from);
}

// "Shrimp Anatomy" and "Shrimp Anatomy Restaurant" are one business, "Marco" and "Marco Polo" are two.
// Made for one name that is compared with thousands: most of them do not share a single word with it.
function sameAs(a, area = '') {
  const A = nameWords(a, area), words = [...A.latin, ...A.arabic], whole = [A.latin, A.arabic].map(w => w.join('')).filter(w => w.length >= 6);
  return b => {
    const text = plain(b);
    if (!words.some(w => text.includes(w)) && !whole.some(w => text.includes(w.slice(0, 2)) && text.includes(w.slice(-2)))) return false;
    const B = nameWords(b, area);
    for (const s of ['latin', 'arabic']) {
      const x = A[s], y = B[s];
      if (!x.length || !y.length) continue;
      const both = x.filter(w => y.includes(w)).length;
      if (both === x.length && both === y.length && x.join('').length >= 3) return true;
      if (both >= 2 && both === Math.min(x.length, y.length)) return true;
      if (x.join('').length >= 6 && x.join('') === y.join('')) return true;
    }
    return false;
  };
}

// What the free map knows about this business, or null. Several entries can be about it
// (one from Facebook, one from Foursquare): together they know more.
async function match(biz, { country, area = '' } = {}) {
  if (!enabled() || typeof biz.lat !== 'number' || typeof biz.lng !== 'number') return null;
  const cc = getCountryCode(country), number = String(biz.phone || '').replace(/\D/g, '').length >= 7 ? tail(biz.phone) : -1, isIt = sameAs(biz.name, area), ours = [];
  for (const { x, y } of squaresAround(biz.lat, biz.lng, 0.3)) {
    const s = await square(x, y), same = new Set();
    for (let i = s.numbers.indexOf(number); i >= 0; i = s.numbers.indexOf(number, i + 1)) same.add(s.owners[i]);
    for (let i = 0; i < s.length; i++) {
      const phone = same.has(i);
      if (!phone && Math.abs(s.lat[i] - biz.lat) > 0.004) continue;
      const km = haversineKm(biz.lat, biz.lng, s.lat[i], s.lng[i]);
      if (km > (phone ? 3 : 0.35)) continue;
      const p = s.place(i);
      if (phone || namesOf(p).some(isIt)) ours.push({ p, rank: (phone ? 0 : 1) + km });
    }
  }
  if (!ours.length) return null;
  ours.sort((a, b) => a.rank - b.rank);
  const first = f => { for (const { p } of ours) { const v = f(p); if (v) return v; } return null; };
  return {
    website: first(p => p.web), instagram: first(p => p.instagram), tiktok: first(p => p.tiktok), facebook: first(p => p.facebook && FACEBOOK + p.facebook), email: first(p => p.mail),
    chain: ours.some(o => o.p.chain),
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
    return (label, names) => (!!kind && kind.test(label)) || (!!name && names().some(n => name.test(n)));
  }
  const words = plain(category).split(/[^a-z0-9\u0621-\u064a]+/).filter(w => w.length >= 3).map(w => w.replace(/(?:ies|es|s)$/, ''));
  return (label, names) => { const all = plain(`${label.replace(/[_>]/g, ' ')} ${names().join(' ')}`); return words.length > 0 && words.every(w => all.includes(w)); };
}
const title = kind => { const k = kind.split('>').pop().replace(/_/g, ' '); return k ? k[0].toUpperCase() + k.slice(1) : null; };

// Reachable businesses of this kind without a website, nearest first. Only entries that
// are likely to be real and current: known well enough, with a phone number, not a chain.
// `alone`: no other source is asked in this search. Then it looks further and longer, those
// it is sure of come first, and those without a phone number last.
async function nearby({ lat, lng, radiusKm = 5, category, country, limit = 40, alone = false }) {
  if (!enabled() || typeof lat !== 'number' || typeof lng !== 'number') return [];
  const cc = getCountryCode(country), fits = kindTest(category), year = day(new Date(Date.now() - 500 * DAY).toISOString().slice(0, 10));
  const found = new Map(), around = squaresAround(lat, lng, Math.min(alone ? 15 : 6, radiusKm)), until = Date.now() + (alone ? 20000 : 8000);
  for (const [n, { x, y, from }] of around.entries()) {
    // Enough that are nearer than anything in the squares to come? And better some than none when it takes long.
    if (Date.now() > until || [...found.values()].filter(f => f.phone && f.far <= from).length >= limit) break;
    for (const next of around.slice(n + 1, n + 3)) square(next.x, next.y); // on their way meanwhile
    const s = await withTimeout(square(x, y), until - Date.now(), NOTHING);
    for (let i = 0; i < s.length; i++) {
      if (!s.seen[i] || (s.seen[i] > 1 && s.seen[i] < year)) continue;
      const far = haversineKm(lat, lng, s.lat[i], s.lng[i]);
      if (far > radiusKm || !fits(s.kindOf(i), () => namesOf(s.place(i)))) continue;
      const p = s.place(i), phone = p.phones.map(normalizePhone).find(n => isValidPhone(n, cc)) || null, social = p.instagram || p.tiktok;
      if (!phone && !alone) continue;
      const key = phone ? toNational(phone, cc) : p.name.toLowerCase();
      if (found.has(key) && found.get(key).far <= far) continue;
      found.set(key, { far, p, phone, last: alone ? (phone ? 0 : social ? 2 : 4) + (p.sure ? 0 : 1) : 0, kind: s.kindOf(i), lat: s.lat[i], lng: s.lng[i] });
    }
  }
  return [...found.values()].sort((a, b) => a.last - b.last || a.far - b.far).slice(0, limit).map(({ p, phone, kind, ...at }) => ({
    name: p.name, category: title(kind) || category, address: p.address, phone, website: null, lat: at.lat, lng: at.lng, sure: !!p.sure, facebook: p.facebook && FACEBOOK + p.facebook, email: p.mail,
    instagramHint: p.instagram ? { handle: p.instagram, url: `https://www.instagram.com/${p.instagram}/` } : null, tiktokHint: p.tiktok,
  }));
}

// The squares around the pin are read while the first map view is still on its way.
const warm = async (lat, lng) => { if (enabled() && typeof lat === 'number' && typeof lng === 'number') await Promise.all(squaresAround(lat, lng, 0.5).map(s => square(s.x, s.y))); };

const does = { match, nearby, warm };
if (process.send && require.main === module) {
  try { require('fs').writeFileSync('/proc/self/oom_score_adj', '1000'); } catch (_) {} // if memory ever runs out, this goes and the server stays
  process.on('message', async ({ id, what, args }) => {
    let answer = null;
    try { answer = await does[what](...args); } catch (e) { console.log(`Free map: ${e.message}`); }
    try { process.send({ id, answer: answer === undefined ? null : answer }); } catch (_) {}
  });
  process.on('disconnect', () => process.exit(0)); // never outlives the server
}

module.exports = { match, nearby, warm, sameAs };
