// A new version goes live in the middle of a search: the app closes cleanly and the customer gets the search back.
const assert = require('assert'),
  http = require('http'),
  fs = require('fs');
(async () => {
  const S = await require('./lib/program')('stopped-by-deploy', { SERPER_API_KEY: 'f', ANSWER_MS: '500' });
  const call = (m, p, b, ck) =>
    new Promise((res, rej) => {
      const d = b && JSON.stringify(b);
      const q = http.request(
        {
          port: S.port,
          method: m,
          path: p,
          headers: { ...(d && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(d) }), cookie: ck || '' },
        },
        r => {
          let t = '';
          r.on('data', c => (t += c));
          r.on('end', () => res({ s: r.statusCode, t, ck: String(r.headers['set-cookie'] || '').split(';')[0] }));
        },
      );
      q.on('error', rej);
      if (d) q.write(d);
      q.end();
    });
  let r = await call('POST', '/api/auth/guest', {});
  const ck = r.ck;
  r = await call('POST', '/api/searches', { category: 'Cafes', location: 'Riyadh', lat: 24.82, lng: 46.64, count: 6 }, ck);
  assert.equal(r.s, 200, r.t);
  await new Promise(r => setTimeout(r, 1500));
  const before = JSON.parse((await call('GET', '/api/auth/me', null, ck)).t).subscription.searches_used;
  const t = Date.now();
  const ended = new Promise(r => S.child.on('exit', (code, sig) => r([code, sig])));
  S.child.kill('SIGTERM');
  const e = await ended;
  assert.deepEqual(e, [0, null]);
  assert(Date.now() - t < 1500);
  assert(!fs.existsSync(S.dir + '/leadhunter.db-wal'), 'closed cleanly');
  const Db = require('better-sqlite3');
  const db = new Db(S.dir + '/leadhunter.db'),
    used = () => db.prepare('select searches_used_lifetime n from subscriptions where user_id=(select user_id from searches)').get();
  assert.equal(before, 1, 'counted when it starts');
  console.log(db.prepare('select status,leads_found,(select count(*) from leads) leads from searches').get(), used());
  assert.equal(db.prepare('select status s from searches').get().s, 'error');
  assert.equal(used().n, 0, 'given back');
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e);
  process.exit(1);
});
