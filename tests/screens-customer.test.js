// A customer on a laptop and a phone: finding a place, saving and deleting, the map, prices after signing up, downloads, coming back.
const assert = require('assert'),
  fs = require('fs'),
  { execFileSync } = require('child_process'),
  { has } = require('./lib/clean');
(async () => {
  const H = await require('./lib/harness')('screens-customer', { FREE_SEARCHES_PER_DAY: '500' }),
    { W, db, sleep } = H,
    P = await require('./lib/browser')(H.port);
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
      timeout: 20000,
    });
  T.places = async () => {
    const p = await P.open();
    await p.guest();
    const n0 = P.nom.length;
    await p.where('riy');
    await p.waitForSelector('#location-suggestions.open');
    const names = await p.$$eval('.loc-suggestion-name', e => e.map(x => x.textContent));
    assert.deepEqual(names, ['Riyadh', 'Al Khabra, Riyadh Al Khabra']);
    assert(!P.nom.slice(n0).some(u => /q=riy&/.test(u)), 'exact search asked while typing');
    await p.click('.loc-suggestion >> nth=0');
    assert.equal(await p.inputValue('#location-input'), 'Riyadh');
    assert(/Riyadh, Saudi Arabia/.test(await p.text('#where-status')), await p.text('#where-status'));
    await sleep(500);
    let pay;
    await p.pick('Contractors');
    pay = await start(p);
    assert.equal(pay.lat, 24.64);
    assert.equal(pay.country, 'Saudi Arabia');
    await done(p);
    // typed by hand: one exact look-up, a line that says what was understood, and a way to correct it
    await p.where('Al Yasmin Riyadh');
    assert.equal(await p.locator('#location-suggestions.open').count(), 0);
    await p.keyboard.press('Tab');
    await p.waitForFunction(() => /Al Yasmin District, Riyadh/.test(document.getElementById('where-status').textContent));
    await p.click('#where-other');
    await p.waitForSelector('#location-suggestions.open');
    {
      const a = await p.locator('#location-input').boundingBox(),
        b = await p.locator('#location-suggestions').boundingBox();
      assert(Math.abs(b.y - a.y - a.height) < 8, 'list not under the box');
    }
    assert.equal(await p.locator('.loc-suggestion').count(), 2);
    await p.screenshot({ path: H.D + '/s_places.png' });
    await sleep(400);
    assert(await p.locator('#location-suggestions.open').count(), 'the list closed by itself');
    await p.click('.loc-suggestion >> nth=1');
    assert(/Yanbu/.test(await p.text('#where-status')));
    pay = await start(p);
    assert.equal(pay.lat, 24.1);
    assert.equal(pay.location, 'Al Yasmin, Yanbu');
    await done(p);
  };
  T.typedThenFind = async () => {
    const p = await P.open();
    await p.guest();
    await p.pick('Contractors');
    await p.where('Al Yasmin Riyadh');
    let pay = await start(p);
    assert.equal(pay.lat, 24.817);
    assert.equal(pay.location, 'Al Yasmin Riyadh');
    await done(p);
    await p.where('Nowhereville');
    await p.keyboard.press('Tab');
    await p.waitForFunction(() => /Could not find this place/.test(document.getElementById('where-status').textContent));
    pay = await start(p);
    assert.equal(pay.lat, null);
    await done(p);
    await p.where('Saudi Arabia');
    await p.keyboard.press('Tab');
    await p.waitForFunction(() => /big area/.test(document.getElementById('where-status').textContent));
    pay = await start(p);
    assert.equal(pay.lat, null);
    assert.equal(pay.location, 'Saudi Arabia');
    await done(p);
  };
  T.saveAndDelete = async () => {
    const p = await P.open();
    await p.guest();
    await p.pick('Contractors');
    await p.where('Al Yasmin Riyadh');
    await start(p);
    await done(p);
    const id = await p.evaluate(() => state.allLeads[0].id);
    await p.click('.nav-item[data-page=all-leads]');
    await p.evaluate(i => openLeadModal(i), id);
    await p.fill('#modal-notes', 'call him Sunday');
    await p.click('#modal-status-select .status-opt:has-text("contacted")');
    await p.cx.route('**/api/leads/**', r => (r.request().method() === 'GET' ? r.fallback() : r.abort()));
    const save = () => p.evaluate(() => saveLeadChanges());
    await save();
    assert(/Not saved/.test(await p.toasts()));
    assert.equal(await p.inputValue('#modal-notes'), 'call him Sunday');
    assert(await p.isVisible('#modal-notes'));
    await p.evaluate(() => {
      deleteLeadFromModal();
    });
    await p.click('#ask-yes');
    await p.waitForSelector('text=Not deleted');
    assert(/Not deleted/.test(await p.toasts()));
    assert(await p.isVisible('#modal-notes'));
    await p.cx.unroute('**/api/leads/**');
    await save();
    assert(!(await p.isVisible('#modal-notes')));
    let l = db.prepare('select * from leads where id=?').get(id);
    assert.equal(l.notes, 'call him Sunday');
    assert.equal(l.status, 'contacted');
    // "never contact", set by Claude, shows as skipped and survives a note
    db.prepare("update leads set status='rejected' where id=?").run(id);
    await p.reload();
    await p.waitForSelector('#page-new-search', { state: 'visible' });
    await p.waitForFunction(i => state.allLeads.some(l => l.id === i && l.status === 'rejected'), id);
    await p.click('.nav-item[data-page=all-leads]');
    await p.evaluate(() => setFilterTab?.('skipped')).catch(() => {});
    await p.evaluate(() => {
      state.filterTab = 'skipped';
      renderLeadsTable();
    });
    assert.equal(await p.locator('#leads-tbody tr').count(), 1);
    assert(/skipped/i.test(await p.text('#leads-tbody')));
    assert(!/rejected/i.test(await p.text('#leads-tbody')));
    await p.evaluate(i => openLeadModal(i), id);
    assert(/skipped/i.test(await p.text('#modal-status-select .sel')));
    await p.fill('#modal-notes', 'x2');
    await save();
    l = db.prepare('select * from leads where id=?').get(id);
    assert.equal(l.status, 'rejected');
    assert.equal(l.notes, 'x2');
    // delete asks first
    const n = () => db.prepare('select count(*) n from leads where id=?').get(id).n;
    await p.evaluate(i => {
      deleteLead(i);
    }, id);
    await p.click('#ask-no');
    assert.equal(n(), 1);
    await p.evaluate(i => {
      deleteLead(i);
    }, id);
    assert(/for good/.test(await p.innerText('#ask-text')));
    await p.click('#ask-yes');
    await p.waitForSelector('text=Lead deleted');
    assert.equal(n(), 0);
    assert.equal(p.dialogs.length, 0);
    // a whole search: its businesses leave All Leads too
    const s = await p.evaluate(() => state.allSearches[0].id);
    await p.evaluate(i => {
      deleteSearch(i);
    }, s);
    await p.click('#ask-yes');
    await p.waitForSelector('text=Search deleted');
    assert.equal(await p.evaluate(() => state.allLeads.length), 0);
    assert.equal(db.prepare('select count(*) n from leads where search_id=?').get(s).n, 0);
  };
  T.map = async () => {
    const p = await P.open();
    const seen = [];
    p.on('request', r => /leaflet/.test(r.url()) && seen.push(r.url()));
    await p.guest();
    await p.pick('Contractors');
    await p.where('Al Yasmin Riyadh');
    await start(p);
    await done(p);
    assert.equal(seen.length, 0, 'map code loaded without a map');
    await p.click('.nav-item[data-page=all-leads]');
    await p.click('#view-map-btn');
    await p.waitForSelector('#leads-map .leaflet-marker-icon');
    const n = await p.locator('#leads-map .leaflet-marker-icon').count();
    assert(n >= 3, 'markers ' + n);
    assert(seen.every(u => u.startsWith(p.B)));
    assert(/OpenStreetMap/.test(await p.text('#leads-map')));
    await p.fill('#leads-search', 'zzzz');
    await p.waitForFunction(() => /Nothing here has a place/.test(document.getElementById('leads-map').innerText));
    await p.fill('#leads-search', '');
    await p.waitForSelector('#leads-map .leaflet-marker-icon');
    assert.equal(await p.locator('#leads-map .leaflet-marker-icon').count(), n);
    await p.locator('#leads-map .leaflet-marker-icon').first().click({ force: true });
    await p.click('#leads-map >> text=View Details');
    await p.waitForSelector('#modal-notes');
    await p.evaluate(() => closeLeadModal());
    await p.click('.nav-item[data-page=history]');
    const s = await p.evaluate(() => state.allSearches[0].id);
    await p.evaluate(i => openHistoryModal(i), s);
    await p.waitForSelector('#hm-tbody tr');
    await p.click('#hm-view-map-btn');
    await p.waitForSelector('#hm-leads-map .leaflet-marker-icon');
    await sleep(300);
    assert.equal(
      await p.evaluate(
        () =>
          getComputedStyle(document.getElementById('hm-view-table-btn')).backgroundColor !==
            getComputedStyle(document.getElementById('hm-view-map-btn')).backgroundColor &&
          document.getElementById('hm-view-map-btn').classList.contains('active'),
      ),
      true,
    );
  };
  T.nothing = async () => {
    const p = await P.open({ ip: '10.77.0.1' });
    await p.guest();
    const keep = W.fetch;
    await p.pick('Zebra trainers');
    await p.where('Riyadh');
    await p.cx.route('**/api/searches', async r => {
      if (r.request().method() !== 'POST') return r.fallback();
      return r.fallback();
    });
    const old = W.maps;
    await start(p);
    await done(p);
    const t = await p.text('#status-bar-text');
    assert(/Done|Nothing/.test(t), t);
  };
  T.payAfterSignup = async () => {
    const p = await P.open();
    await p.goto(p.B);
    await p.click('text=See pricing');
    await p.waitForSelector('text=Create account to choose this');
    await p.click('text=Create account to choose this >> nth=0');
    await p.fill('#auth-email', 'plans@example.com');
    await p.fill('#auth-password', 'testpassword123');
    await p.click('#auth-submit-btn');
    await p.waitForSelector('#paypal-btn-starter .pp', { timeout: 9000 });
    assert.equal(await p.evaluate(() => sessionStorage.getItem('lh_after')), null);
    const uid = db.prepare("select id from users where email='plans@example.com'").get().id;
    W.subs.set('S-UI', { id: 'S-UI', status: 'ACTIVE', plan_id: 'P-S', custom_id: uid, billing_info: { next_billing_time: H.days(30) } });
    await p.click('#paypal-btn-starter .pp');
    await p.waitForFunction(() => state.currentUser.tier === 'starter', null, { timeout: 8000 });
    await p.waitForSelector('#upgrade-panel', { state: 'hidden' });
    await p.evaluate(() => openUpgrade());
    await p.waitForSelector('#paypal-btn-pro .pp');
    const m = await p.text('#upgrade-msg');
    assert(/^Pro starts and is charged today/.test(m) && /Starter plan stops/.test(m), m);
    assert.equal(await p.locator('#paypal-btn-starter').count(), 0);
    await p.screenshot({ path: H.D + '/s_pricing.png', fullPage: true });
    // closing the sign-up form forgets the plan
    const q = await P.open();
    await q.goto(q.B);
    await q.click('text=See pricing');
    await q.click('text=Create account to choose this >> nth=0');
    await q.click('#auth-gate-close');
    assert.equal(await q.evaluate(() => sessionStorage.getItem('lh_after')), null);
  };
  T.comeBack = async () => {
    const p = await P.open();
    await p.guest();
    const id = await p.evaluate(() => state.currentUser.id);
    await p.evaluate(() => goHome());
    await p.waitForSelector('#screen-landing', { state: 'visible' });
    await p.click('.landing-hero >> text=Try 5 searches free');
    await p.waitForSelector('#page-new-search', { state: 'visible' });
    assert.equal(await p.evaluate(() => state.currentUser.id), id);
    await p.goBack();
    await p.waitForSelector('#screen-landing', { state: 'visible' });
    await p.goForward();
    await p.waitForSelector('#page-new-search', { state: 'visible' });
    const q = await P.open({ ip: '10.88.0.1' });
    await q.goto(q.B);
    await q.cx.route('**/api/auth/guest', r => r.fulfill({ status: 429, json: { error: 'Too many new visitors from your connection.' } }));
    await q.click('.landing-hero >> text=Try 5 searches free');
    await q.waitForFunction(() => /Too many new visitors/.test(document.getElementById('toast-container').innerText));
    await q.click('.landing-nav >> text=Log in');
    await q.click('a:has-text("Write to us")');
    await q.waitForSelector('#contact-modal textarea', { state: 'visible', timeout: 5000 });
  };
  T.exports = async () => {
    const c = H.mk('10.99.0.9');
    await c.post('/api/auth/guest');
    const r = await c.post('/api/searches', {
      category: 'Contractors',
      location: 'Riyadh',
      lat: 24.82,
      lng: 46.64,
      limit_count: 6,
      radius_km: 5,
    });
    const id = r.json.search.id;
    for (let i = 0; i < 60 && db.prepare('select status from searches where id=?').get(id).status === 'running'; i++) await sleep(150);
    const pdf = await c.get(`/api/export/${id}/pdf`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.buf.slice(0, 4).toString(), '%PDF');
    fs.writeFileSync(H.D + '/ex.pdf', pdf.buf);
    if (has('pdftotext')) {
      const txt = execFileSync('pdftotext', ['-layout', H.D + '/ex.pdf', '-']).toString();
      assert(/شركة/.test(txt) && /Al Noor Contracting/.test(txt), txt.slice(0, 400));
    }
    const x = await c.get(`/api/export/${id}/excel`);
    assert.equal(x.buf.slice(0, 2).toString(), 'PK');
    const E = require('exceljs'),
      wb = new E.Workbook();
    await wb.xlsx.load(x.buf);
    assert(/شركة/.test(JSON.stringify(wb.worksheets[0].getColumn(1).values)));
    assert.equal((await H.mk('10.99.0.10').get(`/api/export/${id}/pdf`)).status, 401);
    const o = H.mk('10.99.0.11');
    await o.post('/api/auth/guest');
    assert.equal((await o.get(`/api/export/${id}/pdf`)).status, 404);
  };
  T.phone = async () => {
    const p = await P.open({ w: 360, h: 740, scale: 2 });
    await p.goto(p.B);
    const wide = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert((await wide()) <= 0, 'landing ' + (await wide()));
    await p.click('.landing-hero >> text=Try 5 searches free');
    await p.waitForSelector('#page-new-search', { state: 'visible' });
    await p.pick('Contractors');
    await p.where('Al Yasmin Riyadh');
    await p.keyboard.press('Tab');
    await p.waitForFunction(() => /Al Yasmin District/.test(document.getElementById('where-status').textContent));
    assert((await wide()) <= 0);
    await p.screenshot({ path: H.D + '/s_phone1.png' });
    await start(p);
    await done(p);
    await p.screenshot({ path: H.D + '/s_phone2.png', fullPage: true });
    for (const g of ['all-leads', 'history', 'analytics']) {
      await p.evaluate(x => navigateTo(x), g);
      await sleep(120);
      assert((await wide()) <= 0, g + ' ' + (await wide()));
    }
    await p.evaluate(() => {
      navigateTo('all-leads');
      setLeadsView('map');
    });
    await p.waitForSelector('#leads-map .leaflet-marker-icon');
    assert((await wide()) <= 0);
    await p.evaluate(() => openLeadModal(state.allLeads[0].id));
    await sleep(150);
    assert((await wide()) <= 0);
    await p.screenshot({ path: H.D + '/s_phone3.png' });
    await p.evaluate(() => closeLeadModal());
    await p.evaluate(() => openUpgrade());
    await sleep(300);
    assert((await wide()) <= 0, 'pricing');
  };
  T.ownerChecks = async () => {
    const p = await P.open();
    const u = await H.signup();
    H.set(u, { tier: 'free', status: 'lapsed', paypal_subscription_id: 'S-L' });
    W.subs.set('S-L', { id: 'S-L', status: 'SUSPENDED', plan_id: 'P-S', custom_id: u.id });
    await p.login('owner@example.com');
    await p.waitForSelector('#page-start', { state: 'visible' });
    await p.click('#nav-owner');
    await p.waitForFunction(() => /Space for data/.test(document.getElementById('owner-setup-status')?.innerText || ''), null, {
      timeout: 9000,
    });
    const t = await p.text('#owner-setup-status');
    assert(/Add BREVO_API_KEY/.test(t) && /database \d/.test(t), t);
    await p.waitForFunction(i => ownerUsers.some(x => x.id === i), u.id);
    await p.evaluate(i => openOwnerUser(i), u.id);
    const m = await p.text('#owner-user-modal');
    assert(/lapsed/.test(m) && /Stop renewals/.test(m) && /Refund last payment/.test(m), m);
    await p.screenshot({ path: H.D + '/s_owner.png' });
  };
  await P.run('customer', T, H);
})().catch(e => {
  console.log('SETUP', e.stack);
  process.exit(1);
});
