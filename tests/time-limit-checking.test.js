// The time limit comes while businesses are being checked: the search ends with what is there.
const assert = require('assert');
const H = require('./lib/harness');
const ok = n => console.log('ok', n);
(async () => {
  const st = global.setTimeout;
  let long = null;
  global.setTimeout = (f, ms, ...a) => {
    if (ms >= 600000) {
      long = ms;
      ms = 1200;
    }
    return st(f, ms, ...a);
  };
  const { W, db, signup, errs, R, sleep } = await H('time-limit-checking', { GOOGLE_PLACES_API_KEY: 'g' });
  const A = require(R + 'agent');
  const u = await signup();
  const run = async (id, o = {}) => {
    db.prepare(
      "insert into searches(id,category,location,country,user_id,status) values(?,'Contracting','Jeddah','Saudi Arabia',?,'running')",
    ).run(id, u.id);
    const ev = [];
    const p = A.runSearch(
      {
        id,
        user_id: u.id,
        category: 'Contracting',
        location: 'Jeddah',
        city: 'Jeddah',
        country: 'Saudi Arabia',
        radius_km: 5,
        limit_count: 6,
        no_website_only: true,
        mode: 'thorough',
        lat: 24.82,
        lng: 46.64,
        ...o,
      },
      e => ev.push(e),
    );
    await p;
    return { ev, row: db.prepare('select * from searches where id=?').get(id) };
  };
  // time limit while businesses are being checked: finish with what is there
  W.serperDelay = 30;
  const slow = W.maps;
  let hold = false;
  Object.defineProperty(W, 'serperDelay', { get: () => (hold && W.serper.length > 40 ? 60000 : 30) });
  hold = true;
  let r = await run('t1', { limit_count: 20 });
  assert.equal(long, 20 * 60000);
  assert.equal(r.row.status, 'done');
  console.log('leads at the limit:', r.row.leads_found, r.ev.filter(e => /Time limit/.test(e.message)).length);
  ok('time limit');
  console.log('server errors:', errs);
  console.log('N3a OK');
  process.exit();
})().catch(e => {
  console.log('FAIL', e);
  process.exit(1);
});
