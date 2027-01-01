// The place box with recorded answers of the map service: areas, Arabic names, places it does not know, typing and pressing Find at once.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('screens-place-box', { FREE_SEARCHES_PER_DAY: '500' }),
    { sleep } = H,
    P = await require('./lib/browser')(H.port);
  P.real = require('./data/places.json');
  const T = {};
  const line = async (p, t) => {
    await p.where(t);
    const t0 = Date.now();
    await p.press('#location-input', 'Tab');
    await p.waitForFunction(() => document.getElementById('where-status').textContent.length > 5, null, { timeout: 9000 });
    return [await p.text('#where-status'), Date.now() - t0];
  };
  const start = async p => {
    const [r] = await Promise.all([
      p.waitForRequest(q => q.url().endsWith('/api/searches') && q.method() === 'POST', { timeout: 9000 }),
      p.click('#start-btn'),
    ]);
    return r.postDataJSON();
  };
  const near = (b, lat, lng) => assert(Math.abs(b.lat - lat) < 0.02 && Math.abs(b.lng - lng) < 0.02, JSON.stringify([b.lat, b.lng]));
  T.olaya = async () => {
    const p = await P.open();
    await p.guest();
    const [s, ms] = await line(p, 'Al Olaya, Riyadh');
    assert(/^📍 Al Olaya, Riyadh, /.test(s) && /Not this one\?/.test(s), s);
    assert(ms < 4500, ms);
    await p.pick('Contractors');
    near(await start(p), 24.693, 46.685);
    console.log('   ', s, ms + ' ms');
  };
  T.malqa = async () => {
    const p = await P.open();
    await p.guest();
    const [s] = await line(p, 'al malqa riyadh');
    assert(/^📍 Al Malqa, Riyadh/.test(s), s);
    await p.click('#where-other');
    await p.waitForSelector('#location-suggestions.open');
    const l = await p.locator('.loc-suggestion').allInnerTexts();
    assert(l.length >= 2 && new Set(l).size === l.length, JSON.stringify(l));
    console.log('   ', s, '| others:', l.map(x => x.replace(/\n/g, ' / ')).join(' ; '));
    await p.locator('.loc-suggestion').last().click();
    const s2 = await p.text('#where-status');
    assert(s2 !== s);
    await p.pick('Contractors');
    const b = await start(p);
    assert(b.lat && Math.abs(b.lat - 24.801) > 0.02, JSON.stringify(b));
  };
  T.arabic = async () => {
    const p = await P.open();
    await p.guest();
    const [s] = await line(p, 'العليا، الرياض');
    assert(/Al Ulayya, Riyadh/.test(s), s);
    await p.pick('Contractors');
    const b = await start(p);
    near(b, 24.693, 46.685);
    assert.equal(b.location, 'العليا، الرياض');
  };
  T.unknown = async () => {
    const p = await P.open();
    await p.guest();
    const [s] = await line(p, 'Xyzzyville, Riyadh');
    assert(/Could not find this place/.test(s), s);
    await p.pick('Contractors');
    const b = await start(p);
    assert.equal(b.lat, null);
  };
  T.shop = async () => {
    const p = await P.open();
    await p.guest();
    const [s] = await line(p, 'Al Wurud District, Riyadh');
    assert(/^📍 Al Wurud, Riyadh/.test(s) && !/Embassy/.test(s), s);
    console.log('   ', s);
  };
  T.pressedAtOnce = async () => {
    const p = await P.open();
    await p.guest();
    await p.pick('Contractors');
    await p.where('Al Malqa, Riyadh, Saudi Arabia');
    const t = Date.now();
    const b = await start(p);
    assert(Date.now() - t < 5200, 'slow');
    console.log('    pressed at once:', b.lat ? 'pin' : 'text only', Date.now() - t, 'ms');
  };
  T.noScript = async () => {
    const p = await P.open();
    await p.cx.route('**/places.js', r => r.abort());
    await p.guest();
    await p.pick('Contractors');
    await p.where('Al Olaya, Riyadh');
    const b = await start(p);
    assert.equal(b.lat, null);
    assert.equal(b.location, 'Al Olaya, Riyadh');
  };
  T.owner = async () => {
    const p = await P.open();
    await p.login('owner@example.com');
    await p.waitForSelector('#page-start', { state: 'visible' });
    await p.waitForSelector('#st-find');
    await p.selectOption('#st-cat', { index: 1 });
    await p.fill('#st-where', 'Al Olaya, Riyadh');
    const [r] = await Promise.all([p.waitForRequest(q => q.url().endsWith('/api/searches') && q.method() === 'POST'), p.click('#st-find')]);
    near(r.postDataJSON(), 24.693, 46.685);
  };
  await P.run('place', T, H);
})().catch(e => {
  console.log('SETUP', e.stack);
  process.exit(1);
});
