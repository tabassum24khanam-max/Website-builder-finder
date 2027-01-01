// Everything that can be learned about a business without paying, before it is looked up.
//
// Many businesses that show no website on Google Maps have one all the same. Each of them
// used to cost a paid look-up, only to be thrown away. Now the free map is asked first
// (it often knows the website, a phone number, an e-mail address, the Facebook page or the
// Instagram), then the website behind the e-mail address and the addresses the name would
// have are tried. All of it is remembered, so the next customer waits for nothing.

const openPlaces = require('./open-places');
const { guessSite, guessHosts, listedSite, isBigHouse, mailHost, mailArrives, mailSite, handleHosts } = require('./own-site');
const { remember } = require('./memory');
const { isChain } = require('./chains');
const { withTimeout } = require('./util');

const TWO_WEEKS = 14 * 864e5;

// The town in what was typed: "Al Malqa, Riyadh" → "Riyadh", "Hoboken, NJ" → "Hoboken".
function townOf(location, country) {
  const land = String(country || '').toLowerCase().trim();
  return String(location || '').split(',').map(p => p.trim()).filter(p => p.replace(/[^a-z]/gi, '').length >= 4 && p.toLowerCase() !== land).pop() || '';
}

const whereIs = (biz, { location, neighborhood, country }) => {
  const near = [neighborhood, location].filter(Boolean).join(', ');
  return { country, near, area: [near, biz.address, country].filter(Boolean).join(' '), city: townOf(location, country) };
};
const spotOf = (biz, near) => (typeof biz.lat === 'number' ? [biz.lat.toFixed(3), biz.lng.toFixed(3)] : [near]);
const latin = s => (String(s || '').match(/[a-z]/gi) || []).length;

// An answer counts for two weeks. One where some address did not answer counts for today.
async function remembered(key, look) {
  const today = [...key, new Date().toISOString().slice(0, 10)], quiet = { count: false };
  const early = await remember(today, async () => null, quiet);
  if (early) return early;
  let unsure = null;
  const sure = await remember(key, async () => { const a = await look(); if (a.unsure) unsure = a; return a.unsure ? null : a; }, { ...quiet, ttlMs: TWO_WEEKS });
  if (unsure) await remember(today, async () => unsure, quiet);
  return sure || unsure;
}

// → { website, possible, chain, phone, email, facebook, instagram, tiktok, handle, latin }
async function freeCheck(biz, place) {
  const { country } = place, where = whereIs(biz, place);
  const out = { website: null, possible: null, chain: false, phone: null, email: biz.email || null, facebook: biz.facebook || null, instagram: null, tiktok: null, handle: null, latin: null };

  const known = await openPlaces.match(biz, { country, area: `${where.near} ${country || ''}` });
  if (known) {
    Object.assign(out, { chain: !!known.chain || isBigHouse(known.email) || isChain(known.instagram), phone: known.phone, email: known.email || out.email, facebook: out.facebook || known.facebook, instagram: known.instagram, tiktok: known.tiktok });
    if (out.chain) return out;
  }
  if (biz.website) return out; // nothing left to look for

  // "افندار" says nothing about a web address. The map often has the Latin spelling too ("Avindar lounge").
  if (known && known.latin && latin(biz.name) < 3) out.latin = known.latin;
  const name = out.latin ? `${biz.name} ${out.latin}` : biz.name;
  const handle = out.handle = (biz.instagramHint ? biz.instagramHint.handle : known && known.instagram) || null;
  const them = { ...biz, name, handle }, mail = mailHost(out.email, them, where);
  const found = await withTimeout(remembered(['site3', name, ...spotOf(biz, where.near), biz.phone, handle, known && known.website, country, ...(mail ? [mail] : [])], async () => {
    const site = known && known.website ? await listedSite(known.website, them, where) : 'no';
    if (site === 'yes') return { website: known.website };
    const guessing = guessSite(them, where, undefined, { hosts: guessHosts(them, where).filter(h => h !== mail) });
    const m = mail ? await mailSite(mail, them, where) : {};
    if (m.confirmed) return { website: m.confirmed };
    const g = await guessing;
    return { website: g.confirmed, possible: m.possible || g.possible || (site === 'maybe' ? known.website : null), unsure: g.unsure && !g.confirmed };
  }), 17000, null);
  if (found) { out.website = found.website; out.possible = found.possible; }
  if (mail && !out.website && !(await mailArrives(mail))) out.email = null;
  return out;
}

// Its name on Instagram or TikTok, known since the look-up, often is the web address too:
// "@avindar_6" → avindar.net. → { website, possible }
async function siteOfHandle(biz, handle, place) {
  const where = whereIs(biz, place), hosts = handleHosts(biz, where, handle);
  if (!hosts.length) return {};
  return withTimeout(remembered(['handle', biz.name, ...spotOf(biz, where.near), biz.phone, handle, place.country], async () => {
    const g = await guessSite({ ...biz, handle }, where, undefined, { hosts });
    return { website: g.confirmed, possible: g.possible, unsure: g.unsure };
  }), 14000, {});
}

module.exports = { freeCheck, siteOfHandle, whereIs, townOf };
