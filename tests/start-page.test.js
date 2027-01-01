// The owner's Start page on a phone, then the laptop with the sender add-on that sends by itself what was approved. (slow)
const assert = require('assert'),
  { launch } = require('./lib/browser'),
  { unpack, laptop } = require('./lib/whatsapp');
const D = require('better-sqlite3');
(async () => {
  const S = await require('./lib/program')('start-page', { AUTO_SEND_SINCE: '2020-01-01' }),
    B = S.url;
  const db = new D(S.dir + '/leadhunter.db');
  const u = db.prepare('select id from users').get().id;
  const br = await launch();
  const c = await br.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await c.request.post(B + '/api/auth/login', { data: { email: 'owner@example.com', password: 'testpassword123' } });
  await c.request.put(B + '/api/auth/home', {
    data: { city: 'Riyadh', neighborhood: 'Al Olaya', country: 'Saudi Arabia', lat: 24.69, lng: 46.68 },
  });
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(B);
  await p.waitForSelector('#page-start.active');
  await p.waitForFunction(() => document.getElementById('st-where').value === 'Al Olaya, Riyadh');
  await p.waitForSelector('text=✓ Latest version');
  await p.screenshot({ path: S.dir + '/v1.png' });
  await p.route('**/api/version', r => r.fulfill({ json: { version: 'zzz' } }));
  await p.evaluate(() => checkVersion());
  await p.waitForSelector('text=New version ready');
  await p.unroute('**/api/version');
  await p.click('text=New version ready');
  await p.waitForSelector('text=✓ Latest version');
  await p.waitForFunction(() => document.getElementById('st-where')?.value === 'Al Olaya, Riyadh');
  let body;
  await p.route('**/api/searches', async r => {
    if (r.request().method() === 'POST') body = r.request().postDataJSON();
    await r.continue();
  });
  await p.selectOption('#st-cat', 'Perfume Shops');
  await p.click('[data-km="10"]');
  await p.click('#st-find');
  await p.waitForFunction(() => /Nothing new|failed/.test(document.getElementById('st-status').textContent), null, { timeout: 50000 });
  assert.equal(body.mode, 'efficient');
  assert.equal(body.lat, 24.69);
  assert.equal(body.radius_km, 10);
  assert.equal(body.category, 'Perfume Shops');
  assert.equal(body.skip_seen, true);
  const sid = db.prepare('select id from searches').get().id;

  const ins = db.prepare(
    "insert into leads(id,search_id,name,phone,ai_score,status,phone_source,maps_url,website) values(?,?,?,?,9,'new',?,'https://www.google.com/maps?cid=1',?)",
  );
  for (let i = 0; i < 12; i++) ins.run('l' + i, sid, 'عطور ' + i, '+9665000031' + String(i).padStart(2, '0'), 'listing', null);
  ins.run('w1', sid, 'Wrong number shop', '+966500003200', 'web', null);
  ins.run('old', sid, 'Old lead', '+966500003201', null, null);
  ins.run('bad', sid, 'حسن \uFFFD\uFFFDسكر', '+966500003202', 'listing', null);
  ins.run('land', sid, 'Landline Co', '+966114000934', 'listing', null);
  ins.run('site', sid, 'Has Site', '+966500003204', 'listing', 'https://x.sa');
  await p.click('#page-start >> text=Refresh');
  await p.waitForSelector('text=Check these first');
  const btn = () => p.innerText('[data-st=send]');
  // the list is visible before any name is typed; doubtful ones are unticked
  assert.equal(await btn(), 'Send to 10');
  assert(await p.isDisabled('#st-rest [data-lead=bad]'));
  for (const id of ['w1', 'old', 'bad']) assert(!(await p.isChecked(`#st-rest [data-lead=${id}]`)), id);
  assert.equal(await p.locator('text=Number not confirmed').count(), 2);
  await p.click('[data-st=send]');
  await p.waitForSelector('text=Type your name first');
  assert.equal(db.prepare('select count(*) c from outreach').get().c, 0);
  await p.uncheck('#st-rest [data-lead=l0]');
  await p.fill('#st-name', 'Sam');
  await p.evaluate(() => loadStart());
  assert.equal(await p.inputValue('#st-name'), 'Sam');
  assert.equal(await btn(), 'Send to 9');
  await p.screenshot({ path: S.dir + '/st1.png', fullPage: true });
  await p.evaluate(() => {
    document.querySelector('#st-rest').scrollIntoView();
  });
  await p.screenshot({ path: S.dir + '/st2.png' });
  for (let i = 1; i < 8; i++) if (await p.isChecked(`#st-rest [data-lead=l${i}]`)) await p.uncheck(`#st-rest [data-lead=l${i}]`);
  const n1 = Number((await btn()).match(/\d+/)[0]);
  await p.click('[data-st=send]');
  await p.waitForSelector(`text=${n1} waiting to go out`);
  await p.waitForSelector('text=No laptop is connected');
  assert(
    db
      .prepare('select message m from outreach')
      .all()
      .every(r => r.m.includes('Sam') && r.m.includes('عطور') && !r.m.includes('{')),
  );
  await p.waitForTimeout(700);
  await p.screenshot({ path: S.dir + '/st3.png' });
  assert((await p.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  // All Leads: select all, then only the messageable ones go
  await p.reload();
  await p.waitForSelector('#page-start.active');
  await p.waitForFunction(() => state.allLeads.length === 17);
  await p.evaluate(() => navigateTo('all-leads'));
  await p.waitForSelector('[data-pick-lead]');
  await p.click('#pick-all');
  assert.match(await p.innerText('#pick-send'), /to 17/);
  await p.screenshot({ path: S.dir + '/al1.png' });
  await p.click('#pick-send');
  await p.waitForSelector('#send-dialog[open]');
  const tx = await p.innerText('#send-dialog');
  assert.match(tx, new RegExp(`Send to ${12 - n1}`));
  assert.match(tx, new RegExp(`${n1 + 2} can't be messaged`));
  await p.screenshot({ path: S.dir + '/al2.png' });
  await p.evaluate(() => {
    [...document.querySelectorAll('#send-dialog [data-lead]:checked')].slice(1).forEach(c => c.click());
  });
  assert.equal(await p.innerText('#sd-go'), 'Send to 1');
  await p.click('#sd-go');
  await p.waitForSelector('#page-start.active');
  await p.waitForSelector(`text=${n1 + 1} waiting to go out`);
  // one business, from its own window, with its own message
  await p.evaluate(() => {
    navigateTo('all-leads');
    openLeadModal('w1');
  });
  await p.fill('#modal-outreach', 'Hello special');
  await p.click('text=Send WhatsApp >> visible=true >> nth=-1');
  await p.waitForSelector('#send-dialog[open]');
  await p.click('#sd-go');
  await p.waitForSelector(`text=${n1 + 2} waiting to go out`);
  assert.equal(db.prepare("select message m from outreach where lead_id='w1'").get().m, 'Hello special');
  const post = (u, d) => c.request.post(B + '/api/outreach/' + u, { data: d });
  assert.equal((await post('approve', { items: [{ lead_id: 'bad', message: 'hi \uFFFD' }] })).status(), 400);
  // old approvals are held, and one tap takes them all back
  const get = async () => (await (await c.request.get(B + '/api/outreach/sender/ready')).json()).ready;
  assert.equal(await get(), n1 + 2);
  const keep = db.prepare('select * from outreach').all();
  db.prepare("update outreach set approved_at=1000 where lead_id='w1'").run();
  assert.equal(await get(), 0);
  await p.evaluate(() => loadStart());
  await p.waitForSelector('text=will not go out by themselves');
  await p.screenshot({ path: S.dir + '/held.png' });
  await p.click('[data-st=back]');
  await p.waitForSelector('text=Nothing is waiting to go out');
  assert.equal(db.prepare('select count(*) c from outreach').get().c, 0);
  const put = db.prepare(`insert into outreach(${Object.keys(keep[0])}) values(${Object.keys(keep[0]).map(k => '@' + k)})`);
  keep.forEach(r => put.run(r));
  await p.evaluate(() => navigateTo('messages'));
  await p.click('#msg-root summary:has-text("waiting to go out")');
  await p.click('[data-back-all]');
  await p.waitForFunction(() => !document.querySelector('[data-back-all]'));
  assert.equal(db.prepare('select count(*) c from outreach').get().c, 0);
  keep.forEach(r => put.run(r));
  // one business straight into WhatsApp, no sender
  await c.route(/wa\.me|whatsapp\.com/, r => r.fulfill({ body: 'wa' }));
  await p.evaluate(() => {
    navigateTo('all-leads');
    openLeadModal('old');
  });
  await p.click('.owner-send >> text=Send WhatsApp >> visible=true >> nth=-1');
  await p.waitForSelector('#sd-open');
  await p.locator('#send-dialog').screenshot({ path: S.dir + '/open.png' });
  const [w] = await Promise.all([c.waitForEvent('page'), p.click('#sd-open')]);
  assert(decodeURIComponent(w.url()).includes('Old lead') && w.url().includes('966500003201'), w.url());
  await w.close();
  await p.waitForSelector('#page-start.active');
  await p.waitForTimeout(300);
  assert.equal(db.prepare("select state s from outreach where lead_id='old'").get().s, 'sent');
  db.prepare("delete from outreach where lead_id='old'").run();
  // keep three so the laptop part is short
  db.prepare('delete from outreach where rowid not in (select rowid from outreach limit 3)').run();
  // customers never see it
  const g = await (await br.newContext()).newPage();
  await g.goto(B);
  await g.evaluate(() => landingTryFree());
  await g.waitForSelector('#page-new-search.active');
  assert(!(await g.isVisible('#nav-start')));
  assert(!(await g.isVisible('#version-tick')));
  const folder = unpack(await (await c.request.get(B + '/api/outreach/sender/download')).body(), S.dir, t =>
    t.replace('delayInMinutes: 0.5, periodInMinutes: 1', 'delayInMinutes: 0.02, periodInMinutes: 0.03'),
  );
  await br.close();

  // laptop: the phone already pressed Send; the add-on starts by itself, sends all three once
  const { cx, close } = await laptop(folder, S.dir);
  db.prepare("update outreach set phone='9665000099'||(20+rowid*10+2)").run();
  await new Promise(r => setTimeout(r, 1500));
  assert.equal(cx.pages().filter(x => x.url().includes('sender.html')).length, 0, 'not logged in: stays quiet');
  await cx.request.post(B + '/api/auth/login', { data: { email: 'owner@example.com', password: 'testpassword123' } });
  const t0 = Date.now();
  while (db.prepare("select count(*) c from outreach where state='sent'").get().c < 3) {
    if (Date.now() - t0 > 25000)
      throw new Error('auto send ' + JSON.stringify(db.prepare('select state,phone from outreach').all()) + cx.pages().map(x => x.url()));
    await new Promise(r => setTimeout(r, 200));
  }
  const wa = cx.pages().find(x => x.url().includes('whatsapp'));
  assert(Object.values(await wa.evaluate(() => JSON.parse(localStorage.m))).every(a => a.length === 1));
  assert.equal(cx.pages().filter(x => x.url().includes('sender.html')).length, 1);
  // stopping by hand holds it, even when more is approved
  const sp = cx.pages().find(x => x.url().includes('sender.html'));
  await sp.waitForFunction(() => document.getElementById('now').textContent.startsWith('Finished'));
  const q = await cx.newPage();
  await q.goto(B);
  await q.waitForSelector('text=Your laptop is connected');
  await q.screenshot({ path: S.dir + '/st4.png', fullPage: true });
  await sp.evaluate(() => chrome.storage.session.set({ hold: Date.now() + 1e7 }));
  db.prepare("update outreach set state='approved' where rowid=(select max(rowid) from outreach)").run();
  db.prepare("update outreach set sent_at=null, phone='966500009972' where state='approved'").run();
  await q.waitForTimeout(5000);
  assert.equal(db.prepare("select count(*) c from outreach where state='approved'").get().c, 1, 'hold');
  await q.reload();
  await q.waitForSelector('[data-sender-start]');
  await q.evaluate(() => document.querySelector('[data-sender-start]').click());
  await q.waitForTimeout(800);
  assert.equal(db.prepare("select count(*) c from outreach where state='approved'").get().c, 1, 'script click');
  await q.click('[data-sender-start]');
  const t1 = Date.now();
  while (db.prepare("select count(*) c from outreach where state='sent'").get().c < 3) {
    if (Date.now() - t1 > 12000) throw new Error('send now');
    await new Promise(r => setTimeout(r, 200));
  }
  await close();
  assert.deepEqual(errs, []);
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e);
  process.exit(1);
});
