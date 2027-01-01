// Free limits, sign-up limits, two searches at a time, sources that are down, logins, a new password by e-mail, deleting an account.
const assert = require('assert');
const H = require('./lib/harness');
(async () => {
  const { W, db, mk, signup, owner, days, row, set, R, errs, sleep } = await H('limits-and-logins', {
    MAX_RUNNING_SEARCHES: '3',
    FREE_SEARCHES_PER_IP: '4',
    FREE_SEARCHES_PER_DAY: '50',
    BREVO_API_KEY: 'k',
  });
  const T0 = Date.now();
  const ok = n => console.log('ok', ((Date.now() - T0) / 1000).toFixed(1) + 's', n);
  let r;
  const go = (u, o = {}) =>
    u.post('/api/searches', {
      category: 'Contracting Companies',
      location: 'Riyadh',
      country: 'Saudi Arabia',
      lat: 24.82,
      lng: 46.64,
      radius: 5,
      count: 3,
      ...o,
    });
  const done = async (u, id) => {
    for (let i = 0; i < 300; i++) {
      const j = (await u.get('/api/searches/' + id)).json;
      if (j.status !== 'running') return j;
      await sleep(50);
    }
    throw new Error('search never ended');
  };
  // --- limits are per visitor, whatever the forwarded header says
  for (let i = 0; i < 20; i++)
    await mk('2.2.2.2').post(
      '/api/auth/login',
      { email: 'x' + i + '@y.z', password: 'nope12345' },
      { 'x-forwarded-for': `8.8.${i}.1, 100.64.0.2` },
    );
  assert.equal((await mk('2.2.2.2').post('/api/auth/login', { email: 'q@y.z', password: 'nope12345' })).status, 429);
  assert.equal(
    (await mk('3.3.3.3').post('/api/auth/login', { email: 'q@y.z', password: 'nope12345' }, { 'x-forwarded-for': '2.2.2.2' })).status,
    401,
  );
  ok('per-visitor limits');
  // --- sign-up rules
  r = await mk('4.4.4.4').post('/api/auth/signup', { email: 'a'.repeat(250) + '@x.yz', password: 'testpassword123' });
  assert.equal(r.status, 400);
  r = await mk('4.4.4.4').post('/api/auth/signup', { email: 'long@x.yz', password: 'p'.repeat(201) });
  assert.equal(r.status, 400);
  assert(/200/.test(r.json.error));
  ok('sign-up caps');
  // --- session is kept alive by visiting, without a write per request
  const u = await signup();
  const sess = () => db.prepare('select expires e,data d from sessions where data like ?').get(`%${u.id}%`);
  const e0 = sess().e;
  r = await u.get('/api/auth/me');
  assert(/lh_sid/.test(String(r.headers['set-cookie'])));
  assert.equal(sess().e, e0);
  db.prepare('update sessions set expires=? where data like ?').run(Date.now() + 5 * 864e5, `%${u.id}%`);
  await u.get('/api/auth/me');
  assert(sess().e > Date.now() + 29.9 * 864e5);
  ok('rolling session');
  // --- one at a time, busy, zero results given back
  W.serperDelay = 150;
  r = await go(u);
  assert.equal(r.status, 200, r.text);
  const s1 = r.json.search.id;
  r = await go(u);
  assert.equal(r.status, 409);
  assert(/already have a search/.test(r.json.error));
  assert.equal(row(u).searches_used_lifetime, 1);
  const d1 = await done(u, s1);
  assert.equal(d1.status, 'done');
  assert.equal(d1.leads_found, 3);
  W.serperDelay = 20;
  assert.equal(row(u).searches_used_lifetime, 1);
  ok('one at a time');
  for (let i = 0; i < 3; i++)
    db.prepare("insert into searches(id,category,location,user_id,status) values(?,'c','l','someone','running')").run('busy' + i);
  r = await go(u);
  assert.equal(r.status, 503);
  assert.equal(row(u).searches_used_lifetime, 1);
  r = await go(owner, { count: 3 });
  assert.equal(r.status, 200, 'owner is never blocked ' + r.text);
  await done(owner, r.json.search.id);
  db.prepare("delete from searches where user_id='someone'").run();
  ok('busy');
  const p = await signup();
  set(p, { tier: 'starter', status: 'comped', period_end: days(20) });
  W.serperDelay = 150;
  const a = await go(p),
    b = await go(p),
    c = await go(p);
  assert.deepEqual([a.status, b.status, c.status], [200, 200, 409]);
  assert(/two searches/.test(c.json.error));
  await done(p, a.json.search.id);
  await done(p, b.json.search.id);
  W.serperDelay = 20;
  ok('paid: two at a time');
  W.places = [];
  r = await go(u, { category: 'Florists', location: 'Nowhere' });
  assert.equal(r.status, 200, r.text);
  let z = await done(u, r.json.search.id);
  assert.equal(z.leads_found, 0);
  await sleep(30);
  assert.equal(row(u).searches_used_lifetime, 1);
  W.places = null;
  ok('nothing found (' + z.status + ') is not counted');
  const f = await signup();
  W.serper404 = /./;
  r = await go(f, { category: 'Florists', location: 'Nowhere3' });
  assert.equal(r.status, 200, r.text);
  z = await done(f, r.json.search.id);
  assert.equal(z.status, 'error');
  await sleep(30);
  assert.equal(row(f).searches_used_lifetime, 0);
  W.fetch = async url =>
    /overpass/.test(url)
      ? {
          ok: true,
          json: async () => ({
            elements: [
              {
                type: 'node',
                id: 1,
                lat: 24.82,
                lon: 46.64,
                tags: { name: 'Osm Flower Shop', shop: 'florist', phone: '+966551112223', website: 'javascript:alert(1)' },
              },
            ],
          }),
        }
      : null;
  r = await go(f, { category: 'Florists', location: 'Nowhere3b' });
  z = await done(f, r.json.search.id);
  assert.equal(z.status, 'error');
  W.serper404 = /places|maps/;
  r = await go(f, { category: 'Florists', location: 'Nowhere4' });
  z = await done(f, r.json.search.id);
  assert.equal(z.status, 'done');
  assert.equal(z.leads_found, 1);
  assert.equal(z.leads[0].website, null);
  W.serper404 = null;
  W.fetch = null;
  ok('all sources down = error, not counted; map fallback works');
  // AI search that finds nothing gives both back
  process.env.DEEPSEEK_API_KEY = 'k';
  W.places = [];
  r = await go(p, { category: 'Florists', location: 'Nowhere2', ai_mode: true });
  assert.equal(r.status, 200, r.text);
  assert.equal(row(p).ai_searches_used, 1);
  z = await done(p, r.json.search.id);
  await sleep(30);
  assert.equal(row(p).ai_searches_used, 0);
  assert.equal(row(p).searches_used, 2);
  W.places = null;
  ok('AI use given back');
  // --- per-network cap on free searches, across many guests
  let codes = [];
  for (let i = 0; i < 6; i++) {
    const g = mk('12.0.0.1');
    await g.post('/api/auth/guest');
    r = await go(g, { category: 'Cafes' });
    codes.push(r.status);
    if (r.status === 200) await done(g, r.json.search.id);
  }
  assert.deepEqual(codes, [200, 200, 200, 200, 429, 429]);
  const g2 = mk('12.0.0.2');
  await g2.post('/api/auth/guest');
  r = await go(g2);
  assert.equal(r.status, 200);
  await done(g2, r.json.search.id);
  ok('per-network cap');
  // --- location look-ups: free first, limited per network
  const n = W.serper.length;
  W.fetch = async url =>
    /nominatim.*search/.test(url) ? { ok: true, json: async () => [{ lat: '24.7', lon: '46.7', display_name: 'x', address: {} }] } : null;
  r = await u.get('/api/resolve-location?q=' + encodeURIComponent('Kingdom Centre') + '&country=Saudi%20Arabia');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.lat, 24.7);
  assert.equal(W.serper.length, n);
  assert(W.fetches.some(x => /Kingdom%20Centre%2C%20Saudi%20Arabia/.test(x)));
  W.fetch = async url => (/nominatim/.test(url) ? { ok: true, json: async () => [] } : null);
  r = await u.get('/api/resolve-location?q=' + encodeURIComponent('Unknown spot 1'));
  assert.equal(r.status, 200);
  assert.equal(W.serper.length, n + 1);
  ok('free map lookup first');
  const g3 = mk('13.0.0.1');
  await g3.post('/api/auth/guest');
  let lim = 0;
  for (let i = 0; i < 41; i++) {
    r = await g3.get('/api/resolve-location?q=24.7,46.' + (100 + i));
    if (r.status === 429) lim++;
  }
  assert.equal(lim, 1);
  const g4 = mk('13.0.0.1');
  await g4.post('/api/auth/guest');
  assert.equal((await g4.get('/api/resolve-location?q=24.7,46.1')).status, 429);
  assert.equal((await p.get('/api/resolve-location?q=24.7,46.1')).status, 200);
  ok('look-up limits');
  // --- lead changes
  const lead = (await u.get('/api/leads')).json[0];
  const up = o => u.put('/api/leads/' + lead.id, o),
    get = async () => (await u.get('/api/leads/' + lead.id)).json;
  assert.equal((await up({ status: '<img>' })).status, 400);
  assert.equal((await up({ status: { a: 1 } })).status, 400);
  r = await up({ status: 'contacted', notes: 'x'.repeat(9000), outreachMessage: 'hi' });
  assert.equal(r.status, 200);
  let L = await get();
  assert.equal(L.notes.length, 5000);
  assert.equal(L.status, 'contacted');
  assert.equal(L.outreach_message, 'hi');
  await up({ notes: ['a'] });
  assert.equal((await get()).notes.length, 5000);
  await up({ notes: '' });
  assert.equal((await get()).notes, '');
  assert.equal((await p.put('/api/leads/' + lead.id, { status: 'new' })).status, 404);
  ok('lead changes');
  // --- email
  let sent = [];
  let answer = () => ({ ok: true });
  W.fetch = async (url, o) => (/brevo/.test(url) ? (sent.push([url, o.body && JSON.parse(o.body)]), answer()) : null);
  assert(/cannot send emails/.test((await mk('18.1.1.1').post('/api/auth/forgot', { email: u.email })).json.message));
  await sleep(30);
  sent = []; // mail was down at start; that try worked
  r = await u.post('/api/auth/forgot', { email: u.email.toUpperCase() });
  assert(/spam/.test(r.json.message), r.text);
  await sleep(30);
  const m = sent.find(x => x[1]);
  assert.equal(m[1].to[0].email, u.email);
  const tok = m[1].textContent.match(/reset=([0-9a-f]+)/)[1];
  assert(m[1].textContent.includes('https://app.example/?reset='));
  r = await mk('14.1.1.1').post('/api/auth/reset', { token: tok, password: 'anotherpassword1' });
  assert.equal(r.status, 200);
  assert.equal((await u.get('/api/auth/me')).json.user, null);
  assert.equal((await mk('14.1.1.1').post('/api/auth/reset', { token: tok, password: 'anotherpassword1' })).status, 400);
  assert.equal((await u.post('/api/auth/login', { email: u.email, password: 'anotherpassword1' })).status, 200);
  ok('reset by email');
  const t = Date.now();
  answer = () =>
    new Promise(res => setTimeout(() => res({ ok: false, status: 401, json: async () => ({ message: 'unrecognised IP' }) }), 300));
  r = await mk('15.1.1.1').post('/api/auth/forgot', { email: u.email });
  assert(Date.now() - t < 200);
  await sleep(400);
  r = await mk('15.1.1.1').post('/api/auth/forgot', { email: 'nobody@x.yz' });
  assert(/cannot send emails/.test(r.json.message));
  r = (await owner.get('/api/owner/audit')).json[0];
  assert.equal(r.action, 'reset-email-failed');
  assert.equal(r.target_email, u.email);
  r = await owner.get('/api/owner/billing-health');
  assert.equal(r.json.mail.working, false);
  assert(/unrecognised IP/.test(r.json.mail.error));
  ok('mail down is said honestly');
  assert.equal((await mk('16.1.1.1').post('/api/auth/forgot', { email: 'nope' })).status, 400);
  // --- pages
  r = await u.get('/nope.php');
  assert.equal(r.status, 404);
  assert(/Go to the home page/.test(r.text) && /html/.test(r.headers['content-type']));
  r = await u.get('/api/health');
  assert.equal(r.status, 200);
  ok('404 + health');
  // --- housekeeping
  const D = require(R + 'db');
  const old = mk('17.1.1.1');
  await old.post('/api/auth/guest');
  const oid = (await old.get('/api/auth/me')).json.user.id;
  const alive = mk('17.1.1.2');
  await alive.post('/api/auth/guest');
  const aid = (await alive.get('/api/auth/me')).json.user.id;
  db.prepare("update users set created_at=datetime('now','-90 days') where id in (?,?)").run(oid, aid);
  db.prepare('delete from sessions where data like ?').run(`%${oid}%`);
  process.env.MEMORY_MAX_MB = '1';
  const ins = db.prepare('insert into serper_cache(cache_key,path,data,fetched_at) values(?,?,?,?)');
  for (let i = 0; i < 40; i++) ins.run('m' + i, '/search', 'é'.repeat(50000), Date.now() - i * 1000);
  const real = global.setInterval;
  require(R + 'agent/memory').purge();
  const left = db.prepare('select count(*) n,sum(octet_length(data)) b,max(fetched_at) m from serper_cache').get();
  assert(left.b <= 1e6 && left.b > 5e5, JSON.stringify(left));
  assert(
    db.prepare("select 1 from serper_cache where cache_key='m0'").get() &&
      !db.prepare("select 1 from serper_cache where cache_key='m39'").get(),
  );
  ok('memory stays small');
  // contact messages go with the account
  await u.post('/api/contact', { email: u.email.toUpperCase(), message: 'hello' });
  assert.equal(db.prepare('select count(*) n from contacts where email=?').get(u.email).n, 1);
  D.deleteUserCompletely(u.id);
  assert.equal(db.prepare('select count(*) n from contacts where email=?').get(u.email).n, 0);
  assert.equal((await u.get('/api/leads')).status, 401);
  ok('delete account');
  console.log('old guest', oid.slice(0, 4), 'alive', aid.slice(0, 4));
  console.log(
    'server errors logged:',
    errs.filter(e => !/Email send failed/.test(e)),
  );
  console.log('N2 OK');
  process.exit();
})().catch(e => {
  console.log('FAIL', e);
  process.exit(1);
});
