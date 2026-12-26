// Everything that can be learned about a business without paying, before it is looked up.
//
// Many businesses that show no website on Google Maps have one all the same. Each of them
// used to cost a paid look-up, only to be thrown away. Now the free map is asked first
// (it often knows the website, a phone number or the Instagram), then the addresses the
// name would have are tried. Both are remembered, so the next customer waits for nothing.

const openPlaces = require('./open-places');
const { guessSite, listedSite } = require('./own-site');
const { remember } = require('./memory');
const { withTimeout } = require('./util');

const TWO_WEEKS = 14 * 864e5;

// The town in what was typed: "Al Malqa, Riyadh" → "Riyadh", "Hoboken, NJ" → "Hoboken".
function townOf(location, country) {
  const land = String(country || '').toLowerCase().trim();
  return String(location || '').split(',').map(p => p.trim()).filter(p => p.replace(/[^a-z]/gi, '').length >= 4 && p.toLowerCase() !== land).pop() || '';
}

// → { website, possible, chain, phone, instagram, tiktok }
async function freeCheck(biz, { location, neighborhood, country }) {
  const near = [neighborhood, location].filter(Boolean).join(', ');
  const where = { country, near, area: [near, biz.address, country].filter(Boolean).join(' '), city: townOf(location, country) };
  const out = { website: null, possible: null, chain: false, phone: null, instagram: null, tiktok: null };

  const known = await openPlaces.match(biz, { country, area: `${near} ${country || ''}` });
  if (known) {
    Object.assign(out, { chain: !!known.chain, phone: known.phone, instagram: known.instagram, tiktok: known.tiktok });
    if (out.chain) return out;
  }
  if (biz.website) return out; // nothing left to look for

  const spot = typeof biz.lat === 'number' ? [biz.lat.toFixed(3), biz.lng.toFixed(3)] : [near];
  const handle = biz.instagramHint ? biz.instagramHint.handle : known && known.instagram;
  const key = ['site', biz.name, ...spot, biz.phone, handle, known && known.website, country], today = [...key, new Date().toISOString().slice(0, 10)];
  const look = async () => {
    const site = known && known.website ? await listedSite(known.website, biz, where) : 'no';
    if (site === 'yes') return { website: known.website };
    const g = await guessSite({ ...biz, handle }, where);
    return { website: g.confirmed, possible: g.possible || (site === 'maybe' ? known.website : null), unsure: g.unsure && !g.confirmed };
  };
  // An answer counts for two weeks, one where some address could not be looked up for today.
  const found = await withTimeout((async () => {
    const early = await remember(today, async () => null, { count: false });
    if (early) return early;
    let unsure = null;
    const sure = await remember(key, async () => { const a = await look(); if (a.unsure) unsure = a; return a.unsure ? null : a; }, { ttlMs: TWO_WEEKS, count: false });
    if (unsure) await remember(today, async () => unsure, { count: false });
    return sure || unsure;
  })(), 17000, null);
  if (found) { out.website = found.website; out.possible = found.possible; }
  return out;
}

module.exports = { freeCheck, townOf };
