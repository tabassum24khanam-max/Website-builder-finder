// No customer costs more than they pay: the safety limit, and what they still get for free after it.
const assert = require('assert');

(async () => {
  const H = await require('./lib/harness')('cost-limit', {
    DEEPSEEK_API_KEY: 'k',
      PAYPAL_MODE: 'sandbox',
      SEARCH_DELAY: '0',
      FREE_CREDITS_PER_DAY: '15',
      FREE_SEARCHES_PER_IP: '1000',
    }),
    { W, db, owner, signup, set, row, sleep } = H;
  const { searchStyle } = require('../db/tiers');
  const { TIERS } = require('../db/tiers'),
    T = (tier, spent, ai) => searchStyle({ tier: TIERS[tier], spent, mode: 'thorough', ai });
  assert.deepEqual(T('pro', 4.9), { mode: 'thorough', saver: false, stop: 7.6, most: 9.9 });
  assert.deepEqual(T('pro', 5), { mode: 'efficient', saver: false, stop: 7.6, most: 9.9 });
  assert.deepEqual(T('pro', 7), { mode: 'efficient', saver: true, stop: 7.6, most: 9.9 });
  assert.deepEqual(T('pro', 9, true), { mode: 'efficient', saver: false, stop: 9.2, most: 9.9 });
  assert.deepEqual(T('starter', 3.4), { mode: 'thorough', saver: false, stop: 4, most: 4.45 });
  assert.deepEqual(T('free', 5), { mode: 'thorough', saver: false, stop: Infinity, most: Infinity });
  const OA = require('openai').OpenAI;
  let ai = 0;
  OA.prototype.post = async () => {
    ai++;
    return { choices: [{ message: { content: '{"big":false,"why":"fine"}' } }], usage: { prompt_tokens: 900, completion_tokens: 60 } };
  };
  let spot = 0;
  const place = () => {
    spot++;
    return { lat: 24.6 + spot * 0.05, lng: 46.61 };
  };
  let made = 0;
  W.maps = null; // every area has its own 14 businesses
  Object.defineProperty(W, 'places', {
    get: () => {
      const j = W.serper[W.serper.length - 1][1],
        m = /@([\d.-]+),([\d.-]+)/.exec(j.ll || '') || [0, 24.8, 46.61];
      return Array.from({ length: 14 }, (_, i) => ({
        title: `Kolmar ${'abcdefghijklmn'[i]}${String(m[1]).replace(/\D/g, '')} Kitchen`,
        type: 'Restaurant',
        phoneNumber: i < 10 ? '+966 55 1' + String(m[1]).replace(/\D/g, '').slice(0, 4).padEnd(4, '0') + String(10 + i) : undefined,
        latitude: +m[1] + i * 0.0005,
        longitude: +m[2],
        cid: `${m[1]}-${i}`,
        rating: 4,
        ratingCount: 9,
        address: 'Riyadh',
      }));
    },
  });
  W.search = q => ({ organic: [{ title: q.split(' ').slice(0, 3).join(' '), link: 'https://dir.example/x', snippet: q }] });
  const run = async (u, body = {}) => {
    const n = W.serper.length,
      p = place();
    const r = await u.post('/api/searches', {
      category: 'Restaurants',
      location: 'Riyadh',
      country: 'Saudi Arabia',
      ...p,
      radius_km: 5,
      limit_count: 6,
      mode: 'thorough',
      ...body,
    });
    assert.equal(r.status, 200, r.text);
    const id = r.json.search.id;
    for (;;) {
      await sleep(40);
      if (db.prepare('select status s from searches where id=?').get(id).s !== 'running') break;
    }
    await sleep(60);
    const s = db.prepare('select * from searches where id=?').get(id),
      L = db.prepare('select * from leads where search_id=?').all(id),
      calls = W.serper.slice(n).map(x => x[0]);
    return { s, L, maps: calls.filter(x => x === '/maps').length, looks: calls.filter(x => x === '/search').length };
  };
  const u = await signup();
  set(u, { tier: 'starter', status: 'active', period_end: H.days(20) });
  let r = await run(u);
  console.log('fresh month :', r.s.mode, 'views', r.maps, 'look-ups', r.looks, 'leads', r.L.length, 'cost', row(u).period_cost);
  assert.equal(r.s.mode, 'thorough');
  assert.equal(r.L.length, 6);
  assert(r.looks > 6);
  assert(Math.abs(row(u).period_cost - r.s.serper_credits * 0.001) < 1e-6, 'cost is counted');
  set(u, { period_cost: 3.6 });
  r = await run(u);
  console.log('over 45%    :', r.s.mode, 'views', r.maps, 'look-ups', r.looks, 'leads', r.L.length);
  assert.equal(r.s.mode, 'efficient');
  assert.equal(r.L.length, 6);
  assert(r.looks >= 6 && r.looks <= 8);
  set(u, { period_cost: 3.85 });
  r = await run(u, { fresh: true });
  console.log('over 70%    :', r.s.mode, 'views', r.maps, 'look-ups', r.looks, 'leads', r.L.length, '|', r.L[0].ai_reasoning);
  assert.equal(r.looks, 0);
  assert.equal(r.L.length, 6);
  assert(r.L.every(l => /Look at Google first/.test(l.ai_reasoning) && l.phone));
  ai = 0;
  r = await run(u, { ai_mode: true });
  console.log('over 70% +AI:', r.s.mode, 'views', r.maps, 'look-ups', r.looks, 'leads', r.L.length, 'AI', ai);
  assert(r.looks >= 6 && ai >= 6);
  assert.equal(r.L.length, 6);
  set(u, { period_cost: 4.2 });
  r = await run(u, { fresh: true });
  console.log('at the stop :', r.s.status, 'views', r.maps, 'look-ups', r.looks, 'leads', r.L.length, 'cost', row(u).period_cost);
  assert.equal(r.maps, 1);
  assert.equal(r.looks, 0);
  assert.equal(r.L.length, 6);
  set(u, { period_cost: 4.46 });
  r = await run(u);
  console.log('at the most :', r.s.status, 'views', r.maps, 'look-ups', r.looks);
  assert.equal(r.maps + r.looks, 0);
  assert.equal(row(u).period_cost, 4.46);
  set(u, { period_cost: 3.99 });
  r = await run(u);
  console.log(
    'passes the stop inside a search:',
    r.s.status,
    'views',
    r.maps,
    'look-ups',
    r.looks,
    'leads',
    r.L.length,
    'cost',
    row(u).period_cost.toFixed(3),
  );
  assert(row(u).period_cost < 4.02);
  const { q } = require('../db');
  q.resetSearchUsage.run({ user_id: u.id, period_start: H.days(0), period_end: H.days(30) });
  assert.equal(row(u).period_cost, 0, 'a new month starts at 0');
  r = await run(u);
  assert.equal(r.s.mode, 'thorough');
  // the owner is never limited
  set(owner, { period_cost: 999 });
  r = await run(owner);
  assert.equal(r.s.mode, 'thorough');
  assert(r.looks > 6);
  console.log('owner       : not limited');
  // free visitors share a daily credit limit
  const a = await signup(),
    b = await signup();
  r = await run(a);
  console.log('free 1      :', r.s.mode, 'look-ups', r.looks, 'leads', r.L.length, 'credits', r.s.serper_credits);
  assert(r.looks > 6);
  r = await run(b);
  console.log('free 2      :', r.s.mode, 'look-ups', r.looks, 'leads', r.L.length, 'credits', r.s.serper_credits);
  assert.equal(r.looks, 0);
  assert.equal(r.L.length, 6);
  // owner page
  const rows = (await owner.get('/api/owner/users')).json,
    me = rows.find(x => x.id === u.id);
  assert.equal(me.price, 9);
  assert(me.period_cost > 0);
  console.log('owner page  :', me.email, '$' + me.period_cost.toFixed(3), 'of $' + me.price);
  console.log('server errors', H.errs.slice(0, 3));
  console.log('LIM OK');
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 900));
  process.exit(1);
});
