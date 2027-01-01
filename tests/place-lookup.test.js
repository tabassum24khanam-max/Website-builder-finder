// The server's own place look-up, with recorded answers of the map service, and what Google is asked because of it.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('place-lookup', { FREE_SEARCHES_PER_DAY: '500', FREE_SEARCHES_PER_IP: '500' }),
    { W, db, sleep } = H;
  const rec = require('./data/places.json');
  const missing = new Set();
  const search = u => {
    const p = new URL(u).searchParams;
    const hit = Object.entries(rec).find(([k]) => {
      const q = new URL(k).searchParams;
      return q.get('q') === p.get('q') && q.get('viewbox') === p.get('viewbox');
    });
    if (!hit) missing.add(p.get('q'));
    return hit ? hit[1] : [];
  };
  let rev = { suburb: 'Al `Ulayya', city: 'Riyadh', country: 'Saudi Arabia' };
  W.fetch = async u =>
    /nominatim.*reverse/.test(u)
      ? new Response(JSON.stringify({ address: rev }))
      : /nominatim/.test(u)
        ? new Response(JSON.stringify(search(u)))
        : null;
  const run = async b => {
    const u = await H.signup();
    W.serper = [];
    const r = await u.post('/api/searches', { category: 'Contractors', limit_count: 3, radius_km: 5, ...b });
    assert.equal(r.status, 200, r.text);
    const id = r.json.search.id;
    for (let i = 0; i < 200; i++) {
      const s = db.prepare('select status from searches where id=?').get(id);
      if (s.status !== 'running') break;
      await sleep(100);
    }
    return W.serper.filter(x => x[0] === '/places').map(x => x[1]);
  };
  const ll = b => /@?(-?[\d.]+),(-?[\d.]+)/.exec(b.ll || '') || [];
  const c = {};
  for (const [k, b] of Object.entries({
    pin: { location: 'Al Olaya, Riyadh', country: 'Saudi Arabia', lat: 24.693, lng: 46.685 },
    text: { location: 'Al Olaya, Riyadh', country: 'Saudi Arabia' },
    city: { location: 'Riyadh', country: 'Saudi Arabia', lat: 24.6931, lng: 46.6851 },
    ustown: { location: 'Austin, Texas', country: 'United States', lat: 30.265, lng: -97.747 },
  })) {
    if (k === 'ustown') rev = { suburb: 'Downtown', city: 'Austin', country: 'United States' };
    const q = await run(b);
    c[k] = q;
    console.log(k.padEnd(7), [...new Set(q.map(x => x.q))].slice(0, 3).join(' | '), '|', (q[0] || {}).ll);
  }
  assert(c.pin.every(x => !/Ulayya/.test(x.q) && /Al Olaya, Riyadh/.test(x.q)));
  assert(c.text.length && c.text.every(x => !/Ulayya/.test(x.q)));
  assert(
    Math.abs(ll(c.text[0])[1] - 24.693) < 0.03 && Math.abs(ll(c.text[0])[2] - 46.685) < 0.03,
    'server looked in the wrong place ' + c.text[0].ll,
  );
  assert(
    c.city.some(x => /Ulayya, Riyadh/.test(x.q)),
    'district label lost for a city with a pin',
  );
  assert(c.ustown.some(x => /Downtown, Austin, Texas/.test(x.q)));
  // not OSM's rule breaker: never two questions within a second
  const t = [];
  const w = W.fetch;
  W.fetch = async u => {
    if (/nominatim.*search/.test(u)) t.push(Date.now());
    return w(u);
  };
  await Promise.all(
    [1, 2, 3].map(async i => {
      const u = await H.signup();
      await u.get('/api/resolve-location?q=' + encodeURIComponent(['Al Olaya, Riyadh', 'Deira, Dubai', 'Paris, Texas'][i - 1]));
    }),
  );
  t.sort((a, b) => a - b);
  assert(t.length >= 3 && t.every((x, i) => !i || x - t[i - 1] >= 1000), t.map((x, i) => (i ? x - t[i - 1] : 0)).join());
  console.log('spacing', t.map((x, i) => (i ? x - t[i - 1] : 0)).join(' '));
  console.log('not recorded:', [...missing].join(' / '), '| server errors:', JSON.stringify(H.errs.slice(0, 3)));
  console.log('N6 OK');
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
