// Everyone has a website, nobody can be reached, doubles, chains, exactly the number asked for, several customers at once, a used-up area.
const assert = require('assert');
(async () => {
  const { H, B, W, db, row, sleep } = await require('./lib/busy-city')('search-odd-results');
  const u = await B.paid();
  let r, id, n;
  W.search = B.results;
  W.serperDelay = 10;
  // 4. Everyone has a website already
  B.world(20, { site: () => true });
  n = B.used(u);
  id = await B.start(u);
  r = await B.wait(id);
  assert.equal(r.status, 'done');
  assert.equal(r.L.length, 0);
  assert.equal(B.used(u), n, 'not charged');
  B.ok('all have a website', `${r.serper_credits} credits`);
  // 5. ... unless the customer wants those too
  id = await B.start(u, { no_website_only: false });
  r = await B.wait(id);
  assert.equal(r.L.length, 6);
  assert(r.L.every(l => l.website));
  B.ok('with websites when asked');
  // 6. Nobody can be reached: many places, no phone, nothing found. The search must not run away.
  B.world(20, { noPhone: true });
  W.search = q => ({
    organic: Array.from({ length: 8 }, (_, i) => ({
      title: 'Best places ' + i,
      link: 'https://list.example/' + i,
      snippet: 'Our editors like these',
    })),
  });
  for (const mode of ['efficient', 'thorough'])
    for (const limit_count of [6, 50]) {
      id = await B.start(u, { mode, limit_count });
      r = await B.wait(id);
      const top = mode === 'efficient' ? 8 + 2.5 * limit_count : 12 + 5 * limit_count;
      assert(r.serper_credits <= top + 6, 'ran away ' + r.serper_credits);
      B.ok(`nothing converts, ${mode} ${limit_count}`, `${r.serper_credits} credits, ${r.L.length} leads, ${r.ms}ms`);
    }
  // 7. One business listed twice, chains, the same phone from the free map
  W.search = B.results;
  Object.defineProperty(W, 'places', { configurable: true, value: null, writable: true });
  const P = (title, i, o = {}) => ({
    title,
    type: 'Restaurant',
    phoneNumber: '+966 55 200 10' + (10 + i),
    latitude: 31.8 + i * 0.0005,
    longitude: 46.61,
    cid: 'z' + i,
    rating: 4,
    ratingCount: 9,
    address: 'Al Malqa, Riyadh',
    ...o,
  });
  W.places = [
    P('Zamra Garden', 1),
    P('زمرة جاردن', 2, { cid: 'z1' }),
    P('Zamra Garden', 3),
    P("McDonald's", 4),
    P('Kolpi Corner', 5),
    P('Riyadh', 6),
  ];
  W.free.nearby = async () => [
    { name: 'Zamra Garden Restaurant', category: 'Restaurant', phone: '+966552001011', lat: 31.8, lng: 46.61 },
    { name: 'Hadran Palace', category: 'Restaurant', phone: '+966552001099', lat: 31.8, lng: 46.611 },
    { name: 'Mirso Oven', category: 'Restaurant', phone: '+966552001098', lat: 31.8, lng: 46.612 },
  ];
  W.search = q =>
    /Mirso/.test(q) ? { organic: [{ title: 'Something else', link: 'https://x.example/1', snippet: 'about nothing' }] } : B.results(q);
  id = await B.start(u, { lat: 31.8, lng: 46.61, limit_count: 10 });
  r = await B.wait(id);
  assert.deepEqual(r.L.map(l => l.name).sort(), ['Hadran Palace', 'Kolpi Corner', 'Zamra Garden']);
  assert.equal(r.L.find(l => /Hadran/.test(l.name)).phone_source, 'web');
  assert.equal(r.L.find(l => /Kolpi/.test(l.name)).phone_source, 'listing');
  B.ok('no doubles, no chains, no closed place from the free map');
  W.free.nearby = async () => [];
  delete W.places;
  // 8. Exactly the number asked for, never one more, with several look-ups at once
  B.world(20);
  W.search = B.results;
  for (const limit_count of [3, 6, 10]) {
    id = await B.start(u, { limit_count });
    r = await B.wait(id);
    assert.equal(r.L.length, limit_count);
    assert.equal(r.leads_found, limit_count);
    assert(r.serper_requests - Math.ceil(0) <= limit_count + 6, 'too many ' + r.serper_requests);
    B.ok(`exactly ${limit_count}`, `${r.serper_credits} credits`);
  }
  // 9. A website the free check finds costs no look-up
  B.world(20);
  for (let i = 0; i < 20; i++)
    W.sites[`kolmar${String.fromCharCode(97 + i)}${i}x${Math.round(B.lat(1) * 10)}kitchen.com`] =
      `<title>Kolmar ${String.fromCharCode(97 + i)}${i}x${Math.round(B.lat(1) * 10)} Kitchen</title><body>${'Restaurant in Riyadh, Saudi Arabia. Our menu. '.repeat(20)}`;
  n = W.serper.filter(x => x[0] === '/search').length;
  id = await B.start(u);
  r = await B.wait(id);
  console.log(
    '   sites found for free:',
    r.skipped_free,
    'leads',
    r.L.length,
    'look-ups',
    W.serper.filter(x => x[0] === '/search').length - n,
  );
  assert.equal(r.L.length, 0);
  assert.equal(W.serper.filter(x => x[0] === '/search').length, n);
  W.sites = {};
  B.ok('own website found without paying');
  // 10. Six customers at once: counters stay apart, nobody gets another's leads
  W.serperDelay = 60;
  const many = await Promise.all(Array.from({ length: 6 }, B.paid));
  const ids = [];
  for (const x of many) ids.push(await B.start(x, { limit_count: 10 }));
  const all = await Promise.all(ids.map(i => B.wait(i)));
  for (const [i, x] of all.entries()) {
    assert.equal(x.L.length, 10);
    assert.equal(x.serper_credits, db.prepare('select serper_credits c from searches where id=?').get(ids[i]).c);
    assert(Math.abs(row(many[i]).period_cost - x.serper_credits / 1000) < 1e-9);
    assert.equal((await many[i].get('/api/leads')).json.length, 10);
  }
  B.ok('six at once', all.map(x => x.serper_credits).join(' '));
  // 11. The same customer again: "find more" gives other businesses; the first ones are not repeated
  W.serperDelay = 10;
  B.world(20);
  const pos = B.place();
  id = await B.start(u, { ...pos, limit_count: 6 });
  const a = await B.wait(id);
  id = await B.start(u, { ...pos, limit_count: 6, skip_seen: true });
  const b = await B.wait(id);
  assert.equal(b.L.length, 6);
  assert(!b.L.some(l => a.L.some(k => k.name === l.name)));
  B.ok('find more', `${a.serper_credits} then ${b.serper_credits} credits`);
  id = await B.start(u, { ...pos, limit_count: 50, skip_seen: true });
  r = await B.wait(id);
  assert(r.L.length <= 8);
  id = await B.start(u, { ...pos, limit_count: 6, skip_seen: true });
  r = await B.wait(id);
  assert.equal(r.status, 'done');
  assert.equal(r.L.length, 0);
  B.ok('used-up area', `${r.serper_credits} credits`);

  console.log('server errors', H.errs.slice(0, 5));
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
