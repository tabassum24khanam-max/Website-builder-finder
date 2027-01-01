// The sender add-on in a browser with a stand-in for WhatsApp Web: nothing twice, unclear ones are asked about, a warning pauses everything. (slow)
const assert = require('assert'),
  { launch } = require('./lib/browser'),
  { unpack, laptop } = require('./lib/whatsapp');
const D = require('better-sqlite3');

(async () => {
  const S = await require('./lib/program')('sender-addon'),
    B = S.url;
  const db = new D(S.dir + '/leadhunter.db');
  const u = db.prepare('select id from users').get().id;
  db.prepare('update users set outreach_json=\'{"name":"Sam"}\'').run();
  db.prepare(
    "insert into searches(id,category,location,country,user_id,status) values('s1','barber','Riyadh','Saudi Arabia',?,'done')",
  ).run(u);
  for (let i = 0; i < 7; i++)
    db.prepare("insert into leads(id,search_id,name,phone,ai_score,status) values(?,'s1',?,?,?,'new')").run(
      'l' + i,
      'Shop ' + i,
      '+96650000200' + i,
      9 - i,
    );
  const br = await launch();
  const c0 = await br.newContext();
  await c0.request.post(B + '/api/auth/login', { data: { email: 'owner@example.com', password: 'testpassword123' } });
  const folder = unpack(await (await c0.request.get(B + '/api/outreach/sender/download')).body(), S.dir);
  assert.equal((await (await br.newContext()).request.get(B + '/api/outreach/sender/download')).status(), 403);
  await br.close();
  const { cx, close } = await laptop(folder, S.dir);
  const sw = cx.serviceWorkers()[0] || (await cx.waitForEvent('serviceworker'));
  const url = sw.url().replace('background.js', 'sender.html');
  const p = await cx.newPage();
  await p.goto(url);
  await p.waitForSelector('text=Log in to LeadHunter');
  await cx.request.post(B + '/api/auth/login', { data: { email: 'owner@example.com', password: 'testpassword123' } });
  const q = (await (await cx.request.get(B + '/api/outreach')).json()).queue;
  await cx.request.post(B + '/api/outreach/approve', {
    data: { items: q.slice(0, 6).map(x => ({ lead_id: x.lead_id, message: x.message + '\n😀 "ok" & 50%' })) },
  });
  await p.reload();
  await p.waitForSelector('text=6 approved');
  const go = async () => {
    await p.click('#start');
    await p.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 100000 });
    return p.innerText('#now');
  };
  const st = () =>
    Object.fromEntries(
      db
        .prepare('select lead_id,state from outreach')
        .all()
        .map(r => [r.lead_id, r.state]),
    );
  let m = await go();
  console.log(m, st());
  assert(m.includes('Not sure'));
  assert.deepEqual([st().l0, st().l1, st().l2, st().l3, st().l4], ['sent', 'unreachable', 'sent', 'sending', 'approved']);
  assert((await go()).includes('Did this one send'));
  const wa = cx.pages().find(x => x.url().includes('whatsapp'));
  await cx.request.post(B + '/api/outreach/settle', { data: { phone: '966500002003', sent: false } });
  await wa.evaluate(() => {
    localStorage.ok = '1';
  });
  m = await go();
  console.log(m, st());
  assert(m.startsWith('Finished'));
  for (const k of ['l3', 'l4', 'l5']) assert.equal(st()[k], 'sent');
  const all = await wa.evaluate(() => JSON.parse(localStorage.m));
  assert(
    Object.values(all).every(a => a.length === 1),
    'double send',
  );
  // warning pauses everything
  db.prepare("delete from outreach where lead_id='l5'").run();
  db.prepare("update leads set status='new' where id='l5'").run();
  await wa.evaluate(() => {
    localStorage.clear();
  });
  await cx.request.post(B + '/api/outreach/approve', { data: { items: [{ lead_id: 'l5', message: 'hello' }] } });
  m = await go();
  assert(m.includes('warning'), m);
  assert(JSON.parse(db.prepare('select outreach_json j from users').get().j).paused);
  assert((await go()).includes('paused'));
  await p.screenshot({ path: S.dir + '/sender.png' });
  await close();
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e);
  process.exit(1);
});
