// A whole visit: the landing page, a first search without an account, signing up, paying (live) or not being able to (PayPal's test mode).
const assert = require('assert'),
  fs = require('fs'),
  { launch } = require('./browser');
const id = (u, p, s = 'ACTIVE') => Buffer.from([u, p, s].join('|')).toString('base64url');
module.exports = async LIVE => {
  const S = await require('./program')('customer-journey-' + (LIVE ? 'live' : 'test'), {
      PAYPAL_MODE: LIVE ? 'live' : 'sandbox',
      PAYPAL_CLIENT_ID: 'x',
      PAYPAL_CLIENT_SECRET: 'y',
      PAYPAL_PLAN_ID_STARTER: 'P-S',
      PAYPAL_PLAN_ID_PRO: 'P-P',
      PAYPAL_WEBHOOK_ID: 'w',
      SERPER_API_KEY: 'f',
      FREE_SEARCHES_PER_DAY: LIVE ? '3' : '50',
    }),
    B = S.url;
  const br = await launch();
  const errs = [];
  const open = async o => {
    const c = await br.newContext(o),
      p = await c.newPage();
    p.on('pageerror', e => errs.push(e.message));
    p.on('response', r => {
      if (r.url().startsWith(B) && r.status() >= 500) errs.push(r.status() + r.url());
    });
    return { c, p };
  };
  const { c, p } = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const T = LIVE ? 'L' : 'T';
  const shot = async (n, f) => {
    await p.waitForTimeout(600);
    await p.screenshot({ path: `${S.dir}/${n}.png`, fullPage: !!f });
  };
  let r = await c.request.get(B + '/');
  assert.equal(r.headers()['x-content-type-options'], 'nosniff');
  assert(!r.headers()['x-powered-by']);
  r = await c.request.get(B + '/api/nope');
  assert.equal(r.status(), 404);
  assert((await r.json()).error);
  r = await c.request.fetch(B + '/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    data: Buffer.from('{bad'),
  });
  assert.equal(r.status(), 400);
  assert((await r.json()).error);
  await p.goto(B);
  await shot('landing');
  const foot = await p.evaluate(() => {
    const l = document.getElementById('screen-landing'),
      f = document.querySelector('.landing-footer').getBoundingClientRect();
    return [f.bottom + l.scrollTop + scrollY, l.scrollHeight, document.documentElement.scrollHeight, getComputedStyle(l).overflowY];
  });
  console.log('footer/scroll', foot);
  await p.evaluate(() => toggleFaq(4));
  assert.equal(await p.locator('#faq-4 a').count(), 1);
  await p.getByRole('button', { name: 'Try 5 searches free' }).click();
  await p.waitForSelector('#start-btn');
  await shot('search', 1);
  assert(!(await p.isVisible('#more-options-panel')));
  assert.equal(await p.locator('.chip:visible').count(), 8);
  await p.click('#all-chips-btn');
  assert((await p.locator('.chip:visible').count()) > 20);
  await p.click('#all-chips-btn');
  await p.click('#more-options-toggle');
  for (const i of [
    'country-input',
    'zip-input',
    'street-input',
    'location-link',
    'picker-map',
    'ai-mode-label',
    'mode-picker',
    'skip-seen',
    'fresh-results',
  ])
    assert(await p.isVisible('#' + i), i);
  await shot('more', 1);
  await p.click('#more-options-toggle');
  await p.click('[data-cat="Contracting Companies"]');
  await p.evaluate(() => {
    document.getElementById('country-input').value = 'Oldland';
    document.getElementById('zip-input').value = '999';
    setPickerLocation(1, 2, 'old');
  });
  await p.locator('#location-input').pressSequentially('Riyadh');
  assert.deepEqual(
    await p.evaluate(() => [
      document.getElementById('country-input').value,
      document.getElementById('zip-input').value,
      !!pickerState.locked,
      pickerState.lat,
    ]),
    ['', '', false, null],
  );
  await p.evaluate(() => {
    pickerState.lat = 24.82;
    pickerState.lng = 46.64;
    pickerState.locked = true;
  });
  await p.click('#start-btn');
  await p.waitForTimeout(700);
  await shot('running');
  await p.waitForSelector('#post-search-actions', { state: 'visible', timeout: 60000 });
  await shot('results', 1);
  assert.equal(await p.locator('.lead-card').count(), 6);
  assert(!(await p.isVisible('#stop-btn')));
  assert(!(await p.isVisible('#location-suggestions')));
  assert(!/credit|serper|\$0/i.test(await p.locator('#page-new-search').innerText()));
  await p.locator('.lead-card button:has-text("Details")').first().click();
  await shot('modal');
  await p.evaluate(() => document.querySelectorAll('.modal-overlay.open,.open[id*=modal]').forEach(e => e.classList.remove('open')));
  await p.evaluate(() => navigateTo('all-leads'));
  await shot('leads', 1);
  const w = await p.evaluate(() => document.documentElement.scrollWidth);
  assert(w <= 390, 'wide ' + w);
  await p.evaluate(() => navigateTo('history'));
  await shot('history');
  assert.equal(await p.locator('.history-card').count(), 1);
  assert(
    /Done/.test(await p.locator('.history-card').innerText()) && /LEADS FOUND\s*6/i.test(await p.locator('.history-card').innerText()),
  );
  assert(!/credit/i.test(await p.locator('#page-history').innerText()));
  r = await c.request.get(B + '/api/searches');
  assert(!('cost' in (await r.json())[0]) && !('serper_credits' in (await r.json())[0]));
  await p.evaluate(() => openUpgrade());
  await p.waitForTimeout(500);
  await shot('price_guest', 1);
  let t = await p.innerText('#upgrade-panel');
  assert(LIVE ? /Create account to choose/.test(t) : /Paid plans open soon/.test(t));
  r = await c.request.post(B + '/api/auth/claim', { data: { email: `c${T}@example.com`, password: 'testpassword123' } });
  assert.equal(r.status(), 200);
  const me = (await r.json()).user;
  await p.reload();
  await p.waitForTimeout(1200);
  assert.equal(await p.evaluate(() => state.allLeads.length), 6);
  r = await c.request.post(B + '/api/billing/confirm', { data: { subscriptionId: id(me.id, 'P-S') } });
  const tier = async cc => {
    const j = await (await cc.request.get(B + '/api/auth/me')).json();
    return j.subscription;
  };
  const hook = (type, res, sig = 'good') =>
    c.request.post(B + '/api/billing/webhook', { headers: { 'paypal-transmission-sig': sig }, data: { event_type: type, resource: res } });
  if (!LIVE) {
    assert.equal(r.status(), 403);
    await hook('BILLING.SUBSCRIPTION.ACTIVATED', { id: id(me.id, 'P-S') });
    assert.equal((await tier(c)).tier, 'free');
    const o = await open({ viewport: { width: 1280, height: 900 } });
    r = await o.c.request.post(B + '/api/auth/login', { data: { email: 'owner@example.com', password: 'testpassword123' } });
    const ow = (await r.json()).user;
    await o.p.goto(B);
    await o.p.waitForTimeout(1500);
    await o.p.evaluate(() => navigateTo('new-search'));
    assert(await o.p.isVisible('#more-options-panel'));
    await o.p.screenshot({ path: S.dir + '/owner.png' });
    r = await o.c.request.post(B + '/api/billing/confirm', { data: { subscriptionId: id(ow.id, 'P-S') } });
    assert.equal(r.status(), 200, await r.text());
    await o.p.route('**/sdk/js*', r =>
      r.fulfill({
        contentType: 'text/javascript',
        body: 'window.paypal={Buttons:()=>({render:s=>{document.querySelector(s).textContent="PP"}})}',
      }),
    );
    await o.p.evaluate(() => openUpgrade());
    assert(/Test mode/.test(await o.p.innerText('#upgrade-panel')));
  } else {
    assert.equal(r.status(), 200, await r.text());
    let s = await tier(c);
    assert.equal(s.tier, 'starter');
    assert.equal(s.searches_used, 0);
    r = await c.request.post(B + '/api/billing/confirm', { data: { subscriptionId: id('someone-else', 'P-S') } });
    assert.equal(r.status(), 403);
    r = await hook('BILLING.SUBSCRIPTION.CANCELLED', { id: id(me.id, 'P-S') }, 'bad');
    assert.equal(r.status(), 400);
    assert.equal((await tier(c)).status, 'active');
    r = await c.request.post(B + '/api/billing/confirm', { data: { subscriptionId: id(me.id, 'P-P') } });
    assert.equal(r.status(), 200);
    assert.equal((await tier(c)).tier, 'pro');
    assert(fs.readFileSync(S.dir + '/paypal.log', 'utf8').includes(id(me.id, 'P-S') + '/cancel'), 'old plan cancelled');
    r = await c.request.post(B + '/api/billing/cancel');
    s = await tier(c);
    assert.equal(s.tier, 'pro');
    assert.equal(s.status, 'cancelled');
    await p.reload();
    await p.waitForTimeout(1000);
    await p.evaluate(() => openUpgrade());
    await shot('price_cancelled');
    r = await hook('PAYMENT.SALE.REFUNDED', { billing_agreement_id: id(me.id, 'P-P') });
    assert.equal((await tier(c)).tier, 'free');
    let last;
    for (let i = 0; i < 5; i++) {
      const g = await open({});
      await g.c.request.post(B + '/api/auth/guest');
      last = await g.c.request.post(B + '/api/searches', { data: { category: 'Cafes', location: 'Riyadh', count: 3 } });
      if (last.status() === 429) break;
    }
    assert.equal(last.status(), 429, 'daily cap ' + last.status());
    console.log((await last.json()).error);
  }
  const d = await open({ viewport: { width: 1280, height: 900 } });
  await d.p.goto(B);
  await d.p.waitForTimeout(1500);
  await d.p.screenshot({ path: S.dir + '/laptop.png' });
  assert.deepEqual(errs, []);
  await br.close();
};
