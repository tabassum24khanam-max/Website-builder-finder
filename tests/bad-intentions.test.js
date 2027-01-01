// What a visitor with bad intentions tries: delete a running search and go on, get past the daily limits by deleting, odd values, many live connections.
(async () => {
  const H = await require('./lib/harness')('bad-intentions', { FREE_SEARCHES_PER_IP: '1000' }),
    { W, db, mk, sleep } = H;
  const { ok, end } = require('./lib/check');
  const go = (c, o = {}) =>
    c.post('/api/searches', { category: 'Contractors', location: 'Riyadh', lat: 24.82, lng: 46.64, limit_count: 6, radius_km: 5, ...o });
  const row = id => db.prepare('select * from searches where id=?').get(id),
    spent = () => W.serper.length;
  // 1. delete a search while it runs
  const a = mk('10.50.0.1');
  await a.post('/api/auth/guest');
  W.serperDelay = 700;
  const first = (await go(a)).json.search.id;
  await sleep(250);
  const del = await a.del('/api/searches/' + first);
  ok('deleting a running search is answered', del.status === 200, del.text);
  await sleep(300);
  const at = spent();
  W.serperDelay = 0;
  await sleep(2500);
  ok('nothing is paid for any more after that', spent() <= at, [at, spent()]);
  // 2. delete must not give the day's allowance back
  const q = require('../db').q,
    oid = db.prepare("select id from users where email='owner@example.com'").pluck().get();
  const b = mk('10.50.0.2');
  await b.post('/api/auth/guest');
  const two = (await go(b)).json.search.id;
  for (let i = 0; i < 80 && row(two).status === 'running'; i++) await sleep(100);
  const n1 = q.countFreeSearchesToday.get(oid).n,
    c1 = q.countFreeCreditsToday.get(oid).n;
  await b.del('/api/searches/' + two);
  const n2 = q.countFreeSearchesToday.get(oid).n,
    c2 = q.countFreeCreditsToday.get(oid).n;
  ok('deleting does not free a search of the day', n2 === n1, [n1, n2]);
  ok('nor the credits of the day', c2 === c1, [c1, c2]);
  const list = (await b.get('/api/searches')).json;
  ok('and it is gone for the visitor', !list.some(s => s.id === two), list.length);
  ok('its page too', (await b.get('/api/searches/' + two)).status === 404);
  ok('with its leads', (await b.get('/api/leads')).json.length === 0);
  // 3. odd values
  const c = mk('10.50.0.3');
  await c.post('/api/auth/guest');
  for (const o of [
    { lat: 9999, lng: 9999 },
    { lat: 'abc', lng: {} },
    { lat: -91, lng: 181 },
    { radius_km: -5 },
    { limit_count: 1e9 },
    { category: { a: 1 } },
    { category: ['x'], location: ['y'] },
    { exclude_names: 'x' },
    { exclude_names: [{}, null, 5] },
    { mode: { x: 1 }, fresh: 'yes' },
  ]) {
    db.prepare('update subscriptions set searches_used_lifetime=0').run();
    const r = await go(c, o);
    if (r.json && r.json.search) {
      const id = r.json.search.id;
      for (let i = 0; i < 100 && row(id) && row(id).status === 'running'; i++) await sleep(100);
      ok('odd values ' + JSON.stringify(o) + ' -> ' + row(id).status, row(id).status !== 'running');
    } else ok('odd values ' + JSON.stringify(o) + ' -> ' + r.status, r.status === 400 || r.status === 409, r.text);
  }
  // 4. many live connections of one visitor
  const WS = require('ws'),
    cookie = Object.entries(c.jar)
      .map(([k, v]) => k + '=' + v)
      .join('; ');
  const open = [];
  for (let i = 0; i < 60; i++) {
    const w = new WS(`ws://localhost:${H.port}`, { headers: { cookie } });
    w.on('error', () => {});
    w.on('close', () => {
      w.gone = true;
    });
    open.push(w);
  }
  await sleep(1500);
  const alive = open.filter(w => !w.gone && w.readyState === 1).length;
  ok('one visitor keeps at most 10 live connections', alive > 0 && alive <= 10, alive);
  ok('the newest one is among them', open[59].readyState === 1);
  console.log('server errors', H.errs.slice(0, 4));
  end();
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 900));
  process.exit(1);
});
