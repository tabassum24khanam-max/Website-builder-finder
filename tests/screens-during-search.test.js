// In the middle of a slow search: reloading, a second device, signing up, a session that ends, Stop, a failed one.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('screens-during-search', { FREE_SEARCHES_PER_DAY: '500' }),
    { W, db, sleep } = H,
    P = await require('./lib/browser')(H.port);
  W.serperDelay = 350;
  const T = {};
  const start = async p => {
    const [r] = await Promise.all([
      p.waitForRequest(q => q.url().endsWith('/api/searches') && q.method() === 'POST', { timeout: 9000 }),
      p.click('#start-btn'),
    ]);
    return r.postDataJSON();
  };
  const done = p =>
    p.waitForFunction(() => /^Done|Nothing|wrong|stopped/i.test(document.getElementById('status-bar-text').textContent), null, {
      timeout: 40000,
    });
  const go = async (p, k = 'Contractors') => {
    await p.pick(k);
    await p.where('Al Yasmin Riyadh');
    return start(p);
  };
  const cards = p => p.locator('#live-leads-grid > *').count();
  const saved = s => db.prepare('select count(*) n from leads where search_id=?').get(s).n;
  const running = p => p.evaluate(() => state.activeSearchId);
  T.reload = async () => {
    W.serperDelay = 1100;
    const p = await P.open();
    await p.guest();
    await go(p);
    await p.waitForFunction(() => state.activeSearchId);
    const id = await running(p);
    await sleep(1500);
    W.serperDelay = 1500;
    await p.reload();
    await p.waitForFunction(i => state.activeSearchId === i, id, { timeout: 8000 });
    assert(await p.isVisible('#stop-btn'));
    assert(/Searching|Checking/.test(await p.text('#status-bar-text')));
    // pressing Find again explains itself instead of starting a second one
    await p.pick('Barbers');
    await p.where('Al Yasmin Riyadh');
    await p.click('#start-btn');
    await p.waitForFunction(() => /still running/.test(document.getElementById('toast-container').innerText));
    W.serperDelay = 350;
    await done(p);
    assert.equal(await cards(p), saved(id));
    assert.equal(await p.text('#live-lead-count'), String(saved(id)));
    assert(saved(id) > 0);
    assert(await p.isVisible('#post-search-actions >> text=Export Excel'));
  };
  T.twoLines = async () => {
    const p = await P.open();
    await p.guest();
    await p.evaluate(() => {
      connectWS();
      connectWS();
      connectWS();
    });
    await go(p);
    await p.waitForFunction(() => state.activeSearchId);
    const id = await running(p);
    await sleep(600);
    await p.evaluate(() => connectWS());
    await done(p);
    assert.equal(await cards(p), saved(id));
    assert.equal(await p.text('#live-lead-count'), String(saved(id)));
    assert.equal(await p.evaluate(() => state.allLeads.length), saved(id));
  };
  T.otherDevice = async () => {
    const p = await P.open();
    await p.guest();
    const c = (await p.cx.cookies()).find(x => x.name === 'lh_sid');
    const q = await P.open();
    await q.cx.addCookies([c]);
    await q.goto(q.B);
    await q.waitForSelector('#page-new-search', { state: 'visible' });
    await q.waitForFunction(() => state.wsConnected);
    await go(p);
    await p.waitForFunction(() => state.activeSearchId);
    const id = await running(p);
    await q.waitForFunction(i => state.activeSearchId === i, id, { timeout: 5000 });
    assert(await q.isVisible('#stop-btn'));
    // the second screen had lost its connection and presses Find: it is shown the running one
    await q.evaluate(() => {
      state.activeSearchId = null;
      state.onScreen = null;
      state.ws.onmessage = null;
    });
    await q.pick('Barbers');
    await q.where('Al Yasmin Riyadh');
    await start(q);
    await q.waitForFunction(() => /already have a search running/.test(document.getElementById('toast-container').innerText));
    await q.waitForFunction(i => state.activeSearchId === i, id);
    await q.click('#stop-btn');
    await done(p);
    assert.equal(db.prepare('select status from searches where id=?').get(id).status, 'stopped');
    await done(q);
  };
  T.signupMeanwhile = async () => {
    const p = await P.open();
    await p.guest();
    await go(p);
    await p.waitForFunction(() => state.activeSearchId);
    const id = await running(p);
    await p.evaluate(() => openAuthGate('claim', 'app'));
    await p.fill('#auth-email', 'meanwhile@example.com');
    for (let i = 0; i < 120 && db.prepare('select status from searches where id=?').get(id).status === 'running'; i++) await sleep(250);
    await sleep(800);
    assert(await p.isVisible('#auth-email'), 'thrown out of the form');
    assert.equal(await p.inputValue('#auth-email'), 'meanwhile@example.com');
    await p.fill('#auth-password', 'testpassword123');
    await p.click('#auth-submit-btn');
    await p.waitForFunction(() => state.currentUser && !state.currentUser.isGuest, null, { timeout: 9000 });
    await p.waitForFunction(n => state.allLeads.length === n, saved(id));
    assert(saved(id) > 0);
    // looking at the front page while a search ends
    const q = await P.open();
    await q.guest();
    await go(q);
    await q.waitForFunction(() => state.activeSearchId);
    await q.evaluate(() => goHome());
    const s = await running(q);
    for (let i = 0; i < 120 && db.prepare('select status from searches where id=?').get(s).status === 'running'; i++) await sleep(250);
    await sleep(700);
    assert(await q.isVisible('#screen-landing'));
    assert.equal(await running(q), null);
  };
  T.sessionOver = async () => {
    const p = await P.open();
    await p.guest();
    await p.waitForFunction(() => state.wsConnected);
    const uid = await p.evaluate(() => state.currentUser.id);
    db.prepare('delete from sessions where data like ?').run(`%${uid}%`);
    await p.evaluate(() => state.ws.close());
    await p.waitForSelector('#screen-landing', { state: 'visible', timeout: 9000 });
    await p.waitForFunction(() => /session ended/.test(document.getElementById('toast-container').innerText));
    assert.equal(await p.evaluate(() => state.currentUser), null);
    await p.click('.landing-hero >> text=Try 5 searches free');
    await p.waitForSelector('#page-new-search', { state: 'visible' });
    await p.waitForFunction(() => state.wsConnected);
  };
  T.twoAtOnce = async () => {
    const u = await H.signup();
    H.set(u, { tier: 'starter', status: 'active', paypal_subscription_id: 'S-2', period_start: H.days(-1), period_end: H.days(29) });
    W.subs.set('S-2', { id: 'S-2', status: 'ACTIVE', plan_id: 'P-S', custom_id: u.id, billing_info: { next_billing_time: H.days(29) } });
    const p = await P.open();
    await p.login(u.email);
    await p.waitForSelector('#page-new-search', { state: 'visible' });
    const q = await p.cx.newPage();
    await q.goto(p.B);
    await q.waitForFunction(() => state.wsConnected);
    await go(p);
    await p.waitForFunction(() => state.activeSearchId);
    const a = await running(p);
    await q.waitForFunction(i => state.activeSearchId === i, a);
    const r = await u.post('/api/searches', {
      category: 'Barbers',
      location: 'Al Yasmin Riyadh',
      lat: 24.82,
      lng: 46.64,
      limit_count: 6,
      radius_km: 5,
    });
    assert.equal(r.status, 200, r.text);
    const b = r.json.search.id;
    await done(p);
    await p.waitForFunction(i => ['done'].includes((state.allSearches.find(s => s.id === i) || {}).status), b, { timeout: 40000 });
    assert.equal(await cards(p), saved(a));
    assert.equal(await p.evaluate(() => state.onScreen), a);
    assert.equal(await p.evaluate(() => state.allLeads.length), saved(a) + saved(b));
    assert(/other search is done/.test(await p.toasts()));
  };
  T.findNow = async () => {
    P.nomDelay = 0;
    const p = await P.open();
    await p.cx.route('**/nominatim.openstreetmap.org/**', async r => {
      await sleep(9000);
      r.abort().catch(() => {});
    });
    await p.guest();
    await p.pick('Contractors');
    await p.where('Al Yasmin Riyadh');
    const t = Date.now();
    const pay = await start(p);
    const w = Date.now() - t;
    assert(w > 3000 && w < 6500, 'waited ' + w);
    assert.equal(pay.lat, null);
    assert.equal(pay.location, 'Al Yasmin Riyadh');
    await p.click('#stop-btn');
    await done(p);
  };
  T.failed = async () => {
    const p = await P.open();
    await p.guest();
    await p.cx.route('**/api/searches', r => (r.request().method() === 'POST' ? r.abort() : r.fallback()));
    await go(p);
    await p.waitForFunction(() => /Could not start the search/.test(document.getElementById('toast-container').innerText));
    assert(!(await p.isVisible('#agent-log-container')));
    assert(await p.isEnabled('#start-btn'));
  };
  T.owner = async () => {
    const p = await P.open();
    await p.login('owner@example.com');
    await p.waitForSelector('#page-start', { state: 'visible' });
    await p.waitForSelector('#st-find');
    const pay = async w => {
      await p.selectOption('#st-cat', { index: 1 });
      await p.fill('#st-where', w);
      const [r] = await Promise.all([
        p.waitForRequest(q => q.url().endsWith('/api/searches') && q.method() === 'POST'),
        p.click('#st-find'),
      ]);
      return r.postDataJSON();
    };
    let b = await pay('Al Malqa');
    assert.equal(b.lat, 24.81);
    await p
      .waitForFunction(() => /found so far/.test(document.getElementById('st-status').textContent), null, { timeout: 20000 })
      .catch(() => {});
    await p.click('#st-stop');
    await p.waitForFunction(() => !document.getElementById('st-find').disabled, null, { timeout: 9000 });
    assert.equal(await running(p), null);
    b = await pay('Riyadh');
    assert.equal(b.lat, undefined);
    assert.equal(b.location, 'Riyadh');
    await p.click('#st-stop');
    await p.waitForFunction(() => !document.getElementById('st-find').disabled, null, { timeout: 9000 });
  };
  await P.run('during', T, H);
})().catch(e => {
  console.log('SETUP', e.stack);
  process.exit(1);
});
