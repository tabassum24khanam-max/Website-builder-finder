// The time limit comes while still looking: that counts as failed, and the search is given back.
const assert = require('assert');
(async () => {
  const real = setTimeout;
  globalThis.setTimeout = (f, ms, ...a) => real(f, ms >= 10 * 60000 && ms <= 45 * 60000 ? 2500 : ms, ...a);
  const H = await require('./lib/harness')('time-limit-looking'),
    { W, db, sleep } = H;
  W.serperDelay = 1200;
  W.places = [];
  W.maps = [];
  const u = await H.signup();
  const r = await u.post('/api/searches', {
    category: 'Contractors',
    location: 'Riyadh',
    lat: 24.82,
    lng: 46.64,
    limit_count: 3,
    radius_km: 5,
  });
  assert.equal(r.status, 200, r.text);
  const t = Date.now();
  let s;
  do {
    await sleep(100);
    s = db.prepare('select status,leads_found from searches where id=?').get(r.json.search.id);
  } while (s.status === 'running' && Date.now() - t < 15000);
  console.log(s, Date.now() - t, 'ms');
  assert.equal(s.status, 'error');
  await sleep(100);
  assert.equal(H.row(u).searches_used_lifetime, 0);
  console.log('N5 OK');
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
