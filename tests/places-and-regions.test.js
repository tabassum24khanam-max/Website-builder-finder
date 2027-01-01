// Places: an area is named once, known businesses are recognised by their position, whole countries, a city with a pin. And PayPal hanging.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('places-and-regions', { FREE_SEARCHES_PER_DAY: '500', FREE_SEARCHES_PER_IP: '500' }),
    { W, db, sleep } = H;
  const ok = t => console.log('ok', t);
  const fin = async id => {
    for (let i = 0; i < 200; i++) {
      const s = db.prepare('select status,leads_found from searches where id=?').get(id);
      if (s.status !== 'running') return s;
      await sleep(100);
    }
    throw new Error('never ended');
  };
  const paid = async (t = 'pro') => {
    const u = await H.signup();
    H.set(u, {
      tier: t,
      status: 'active',
      paypal_subscription_id: 'S-' + u.id.slice(0, 6),
      period_start: H.days(-1),
      period_end: H.days(29),
    });
    W.subs.set('S-' + u.id.slice(0, 6), {
      id: 'S-' + u.id.slice(0, 6),
      status: 'ACTIVE',
      plan_id: t === 'pro' ? 'P-P' : 'P-S',
      custom_id: u.id,
      billing_info: { next_billing_time: H.days(29) },
    });
    return u;
  };
  const find = async (u, b) => {
    const r = await u.post('/api/searches', { category: 'Contractors', limit_count: 3, radius_km: 5, ...b });
    assert.equal(r.status, 200, r.text);
    return { id: r.json.search.id, skip: r.json.skipSeen, ...(await fin(r.json.search.id)) };
  };
  const nom = o => async u => {
    if (/nominatim.*reverse/.test(u))
      return new Response(JSON.stringify({ address: { suburb: 'Al Yasmin District', city: 'Riyadh', country: 'Saudi Arabia' } }));
    if (/nominatim/.test(u)) {
      const q = new URL(u).searchParams.get('q');
      const x = o(q);
      return new Response(JSON.stringify(x ? [x] : []));
    }
    return null;
  };
  // the same district is not named twice in what Google is asked
  const u = await paid();
  W.fetch = nom(() => null);
  W.serper = [];
  let s = await find(u, { location: 'Al Yasmin District, Riyadh', country: 'Saudi Arabia', lat: 24.82, lng: 46.64 });
  assert.equal(s.leads_found, 3);
  const u0 = u;
  {
    const v = await paid();
    await find(v, { location: 'Al Yasmin District, Riyadh', country: 'Saudi Arabia', lat: 24.82, lng: 46.64, limit_count: 20 });
  }
  const qs = W.serper.filter(x => x[0] === '/places').map(x => x[1].q);
  assert(qs.length && qs.every(q => (q.match(/Yasmin/g) || []).length <= 1), JSON.stringify(qs));
  W.serper = [];
  {
    const v = await paid();
    await find(v, { location: 'Riyadh', country: 'Saudi Arabia', lat: 24.8201, lng: 46.6401, limit_count: 20 });
  }
  assert(
    W.serper.some(x => /Al Yasmin District, Riyadh/.test(x[1].q || '')),
    'district lost',
  );
  ok('area named once');
  // "new ones only" recognises the spot under another name
  const names = id =>
    db
      .prepare('select name from leads where search_id=?')
      .all(id)
      .map(x => x.name);
  const first = names(s.id);
  s = await find(u, { location: 'حي الياسمين', country: 'Saudi Arabia', lat: 24.821, lng: 46.641, skip_seen: true });
  assert(s.skip.applied && s.skip.remembered >= 3, JSON.stringify(s.skip));
  assert(
    names(s.id).every(n => !first.includes(n)),
    'an old one came back',
  );
  const far = await find(u, { location: 'Jeddah', country: 'Saudi Arabia', lat: 21.55, lng: 39.17, skip_seen: true });
  assert.equal(far.skip.remembered, 0);
  ok('already found, by position');
  // a whole country: no "5 km around the middle of the desert"
  const box = {
    boundingbox: ['16.3', '32.1', '34.4', '55.7'],
    addresstype: 'country',
    lat: '25.6',
    lon: '42.3',
    display_name: 'Saudi Arabia',
    address: { country: 'Saudi Arabia' },
  };
  const v = await paid();
  W.fetch = nom(q => (/saudi/i.test(q) ? box : null));
  W.serper = [];
  const keep = W.maps;
  W.places = keep.map((m, i) => ({ ...m, title: m.title + ' KSA', cid: '9' + i, latitude: 21 + i * 1.5, longitude: 39 + i * 2 }));
  s = await find(v, { location: 'Saudi Arabia' });
  assert.equal(s.leads_found, 3);
  assert(
    W.serper.filter(x => x[0] === '/places').every(x => !x[1].ll),
    'looked at the middle of the country',
  );
  W.places = null;
  ok('whole country');
  // a normal city keeps its 30 km ring, a pin its exact distance
  W.fetch = nom(q =>
    /riyadh/i.test(q)
      ? {
          boundingbox: ['24.5', '24.8', '46.5', '46.9'],
          addresstype: 'city',
          lat: '24.64',
          lon: '46.72',
          display_name: 'Riyadh',
          address: { city: 'Riyadh', country: 'Saudi Arabia' },
        }
      : null,
  );
  const w = await paid();
  s = await find(w, { location: 'Riyadh', country: 'Saudi Arabia' });
  assert.equal(s.leads_found, 3);
  const x = await paid();
  s = await find(x, { location: 'Riyadh', country: 'Saudi Arabia', lat: 24.64, lng: 46.72 });
  assert.equal(s.leads_found, 0);
  ok('city and pin');
  // PayPal hangs: the page must not
  const y = await paid();
  H.set(y, { period_end: H.days(-1) });
  const realReq = require('https').request;
  require('https').request = (o, cb) =>
    /paypal/.test(o.hostname || '')
      ? Object.assign(new (require('events'))(), { write() {}, end() {}, setTimeout() {}, destroy() {}, abort() {}, setHeader() {} })
      : realReq(o, cb);
  const t = Date.now();
  const me = await y.get('/api/auth/me');
  const ms = Date.now() - t;
  require('https').request = realReq;
  assert.equal(me.status, 200);
  assert(ms < 5000, 'waited ' + ms);
  assert.equal(me.json.subscription.tier, 'pro');
  ok('PayPal hangs: ' + ms + ' ms');
  console.log('server errors:', JSON.stringify(H.errs.slice(0, 5)));
  console.log('N4 OK');
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
