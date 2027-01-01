// Claude connected to the app: sign-in, its tools, messages approved on the phone, the daily limit, replies, sample sites, disconnecting.
const assert = require('assert'),
  crypto = require('crypto');
const { launch } = require('./lib/browser'),
  Database = require('better-sqlite3');
let B;
const J = (u, m = 'GET', b, h = {}) =>
  fetch(B + u, {
    method: m,
    redirect: 'manual',
    headers: { 'content-type': 'application/json', ...h },
    body: b ? JSON.stringify(b) : undefined,
  });
(async () => {
  const S = await require('./lib/program')('claude-connection');
  B = S.url;
  let r = await J('/mcp', 'POST', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(r.status, 401);
  assert(/resource_metadata=/.test(r.headers.get('www-authenticate')));
  r = await J('/.well-known/oauth-protected-resource/mcp');
  assert.equal((await r.json()).resource, B + '/mcp');
  const bad = await J('/oauth/register', 'POST', { redirect_uris: ['https://evil.com/api/mcp/auth_callback'] });
  assert.equal(bad.status, 400);
  const cb = 'https://claude.ai/api/mcp/auth_callback';
  const c = await (await J('/oauth/register', 'POST', { client_name: 'Claude', redirect_uris: [cb] })).json();
  const ver = crypto.randomBytes(40).toString('base64url'),
    ch = crypto.createHash('sha256').update(ver).digest('base64url');
  const au = `/oauth/authorize?client_id=${c.client_id}&redirect_uri=${encodeURIComponent(cb)}&response_type=code&code_challenge=${ch}&code_challenge_method=S256&state=xyz&resource=${encodeURIComponent(B + '/mcp')}`;
  assert.equal((await J(au.replace('claude.ai', 'evil.com'))).status, 400);
  const br = await launch();
  const cx = await br.newContext({ viewport: { width: 390, height: 844 } });
  const pg = await cx.newPage();
  const errs = [];
  pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(B + au);
  await pg.fill('[name=email]', 'owner@example.com');
  await pg.fill('[name=password]', 'wrongpass1');
  await pg.click('button');
  await pg.waitForFunction(() => document.getElementById('err').textContent);
  await pg.fill('[name=password]', 'testpassword123');
  await pg.click('button');
  await pg.waitForSelector('text=Allow');
  await pg.screenshot({ path: S.dir + '/consent.png' });
  let loc;
  await pg.route('**/oauth/authorize', async x => {
    if (x.request().method() !== 'POST') return x.continue();
    const rr = await x.fetch({ maxRedirects: 0 });
    loc = rr.headers().location;
    await x.fulfill({ status: 200, contentType: 'text/html', body: '<p>done</p>' });
  });
  await pg.click('button[value=allow]');
  await pg.waitForSelector('text=done');
  const q = new URL(loc).searchParams;
  assert.equal(q.get('state'), 'xyz');
  const code = q.get('code');
  assert(code);
  const tok = b => fetch(B + '/oauth/token', { method: 'POST', body: new URLSearchParams(b) });
  const good = { grant_type: 'authorization_code', code, client_id: c.client_id, redirect_uri: cb, code_verifier: ver };
  let t = await (await tok(good)).json();
  assert(t.access_token);
  assert.equal((await tok(good)).status, 400);
  const rt = await (await tok({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: c.client_id })).json();
  assert(rt.access_token);
  t = rt;
  const rpc = async (m, p) => {
    const x = await J('/mcp', 'POST', { jsonrpc: '2.0', id: 1, method: m, params: p }, { authorization: 'Bearer ' + t.access_token });
    return { s: x.status, ...(await x.json()) };
  };
  const call = async (n, a = {}) => {
    const x = await rpc('tools/call', { name: n, arguments: a });
    const txt = x.result.content[0].text;
    return x.result.isError ? { err: txt } : JSON.parse(txt);
  };
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).result.serverInfo.name, 'leadhunter');
  console.log('tools', (await rpc('tools/list')).result.tools.length);
  assert.equal((await rpc('tools/list')).s, 200);
  // seed
  const db = new Database(S.dir + '/leadhunter.db');
  const u = db.prepare("select id from users where email='owner@example.com'").get().id;
  db.prepare(
    "insert into searches(id,category,location,country,user_id,status) values('s1','barber','Riyadh','Saudi Arabia',?,'done')",
  ).run(u);
  db.prepare(
    "insert into searches(id,category,location,country,user_id,status) values('sX','barber','Riyadh','Saudi Arabia','other','done')",
  ).run();
  const ins = db.prepare(
    "insert into leads(id,search_id,name,city,phone,ai_score,status,phone_source) values(?,?,?,?,?,?,'new','listing')",
  );
  for (let i = 0; i < 14; i++) ins.run('l' + i, 's1', 'Shop ' + i, 'Riyadh', '+96650000' + (1000 + i), 9);
  ins.run('lX', 'sX', 'Other', 'Riyadh', '+966500009999', 9);
  assert((await call('update_lead', { lead_id: 'lX', score: 1 })).err);
  assert((await call('update_lead', { lead_id: 'l5', email: 'a@b.co' })).err.includes('source'));
  let v = await call('update_lead', {
    lead_id: 'l5',
    score: 8,
    reason: 'Busy <b>shop</b>',
    checked: true,
    email: 'a@b.co',
    source: 'https://maps.google.com/x',
  });
  assert(v.checked_by_claude && v.notes.includes('Source'));
  assert.equal((await call('list_leads')).leads[0].id, 'l5');
  assert((await call('save_message', { lead_id: 'l5', message: 'Hi {business}' })).err);
  assert((await call('save_message', { lead_id: 'l5', message: 'Hello Shop 5, personal <i>note</i> & "hi"' })).saved);
  assert((await call('start_send')).err.includes('Nothing is approved'));
  // UI
  await pg.goto(B);
  await pg.waitForTimeout(1500);
  await pg.evaluate(() => navigateTo('messages'));
  await pg.waitForSelector('#msg-name');
  await pg.fill('#msg-name', 'Sam');
  await pg.click('#msg-root >> text=Save name');
  await pg.waitForSelector('[data-approve]');
  assert((await pg.inputValue('textarea[data-kind]')).startsWith('Hello Shop 5'));
  await pg.screenshot({ path: S.dir + '/m1.png', fullPage: true });
  await pg.fill('textarea[data-kind]', 'Hello Shop 5, edited');
  await pg.click('[data-approve]');
  await pg.waitForSelector('text=1 waiting to go out');
  assert.equal(db.prepare("select message from outreach where lead_id='l5'").get().message, 'Hello Shop 5, edited');
  await pg.click('text=Send today');
  await pg.uncheck('[data-pick="0"]');
  await pg.screenshot({ path: S.dir + '/m2.png', fullPage: true });
  await pg.locator('[data-approve-all]').first().click();
  await pg.waitForSelector('text=9 waiting to go out');
  const ap = await call('get_approved');
  assert.equal(ap.messages.length, 9);
  assert(!/[{}]/.test(ap.messages[3].message));
  assert(ap.messages[3].message.includes('Sam'));
  let s = await call('start_send');
  assert.equal(s.message, 'Hello Shop 5, edited');
  assert((await call('start_send')).err.includes('never finished'));
  await call('finish_send', { phone: s.phone, result: 'sent' });
  assert.equal(db.prepare("select status from leads where id='l5'").get().status, 'contacted');
  assert((await call('finish_send', { phone: s.phone, result: 'sent' })).err);
  s = await call('start_send');
  await pg.click('text=↻ Refresh >> visible=true');
  await pg.waitForSelector('text=DID THIS ONE SEND?');
  await pg.screenshot({ path: S.dir + '/m3.png', fullPage: true });
  await pg.click('[data-settle="1"]');
  await pg.waitForFunction(() => !document.body.innerText.includes('DID THIS ONE SEND'));
  s = await call('start_send');
  const f = await call('finish_send', { phone: s.phone, result: 'warning', detail: 'account restricted' });
  assert(f.paused);
  assert((await call('start_send')).err.includes('paused'));
  await pg.click('text=↻ Refresh >> visible=true');
  await pg.click('[data-pause="0"]');
  await pg.waitForFunction(() => !document.body.innerText.includes('sending is paused'));
  s = await call('start_send');
  await call('finish_send', { phone: s.phone, result: 'not_on_whatsapp' });
  for (let i = 0; i < 6; i++) {
    s = await call('start_send');
    assert(s.phone, JSON.stringify(s));
    await call('finish_send', { phone: s.phone, result: 'sent' });
  }
  // approve more, then hit the limit
  for (const x of (await (await pg.request.get(B + '/api/outreach')).json()).queue)
    await pg.request.post(B + '/api/outreach/approve', { data: { items: [{ lead_id: x.lead_id, message: x.message }] } });
  let n = 0;
  for (;;) {
    s = await call('start_send');
    if (s.err) break;
    n++;
    await call('finish_send', { phone: s.phone, result: 'sent' });
  }
  assert.equal(n, 2);
  assert(s.err.includes('limit'), s.err);
  assert.equal((await pg.request.post(B + '/api/outreach/limit', { data: { limit: 500 } })).status(), 400);
  await pg.click('text=↻ Refresh >> visible=true');
  await pg.waitForTimeout(500);
  await pg.click('[data-limit="20"]');
  await pg.waitForSelector('[data-limit="20"][aria-pressed=true]');
  assert.equal((await call('get_approved')).left, 10);
  const P = '966500001005';
  assert((await call('record_reply', { phone: '966500009999', outcome: 'stop', note: 'x' })).err);
  await call('record_reply', { phone: P, outcome: 'question', note: 'asks price' });
  assert.equal((await call('record_reply', { phone: P, outcome: 'ready_to_pay', note: 'wants to pay' })).state, 'ready_to_pay');
  const o = (await call('list_conversations')).waiting_for_reply;
  await call('record_reply', { phone: o[0].phone, outcome: 'interested', note: 'yes' });
  assert.equal((await call('record_reply', { phone: o[1].phone, outcome: 'no_website_needed', note: 'no' })).state, 'offer_ready');
  await call('record_reply', { phone: o[2].phone, outcome: 'stop', note: 'no' });
  assert((await call('record_reply', { phone: o[2].phone, outcome: 'interested', note: 'no' })).err);
  const site = await call('save_sample_site', {
    lead_id: 'l5',
    html: '<!doctype html><html><head><title>x</title></head><body><h1>Shop</h1><script>try{document.title=document.cookie+localStorage.length}catch(e){document.title="blocked"}</script></body></html>',
  });
  const p2 = await cx.newPage();
  await p2.goto(site.link);
  assert.equal(await p2.title(), 'blocked');
  assert((await p2.innerText('body')).includes('Not their official website'));
  const d = await call('daily_summary');
  assert.equal(d.ready_to_pay.length, 1);
  assert.equal(d.interested.length, 1);
  console.log(JSON.stringify(d).slice(0, 600));
  await pg.click('text=↻ Refresh >> visible=true');
  await pg.waitForSelector('text=READY TO PAY');
  await pg.screenshot({ path: S.dir + '/m4.png', fullPage: true });
  // manual flow still works
  const W = await pg.evaluate(() => document.documentElement.scrollWidth);
  assert(W <= 390, 'overflow ' + W);
  // estimate gate + free search path
  db.prepare("update searches set status='done',serper_credits=20,limit_count=10,mode='efficient' where id='s1'").run();
  console.log('find', JSON.stringify(await call('find_leads', { category: 'barber' })));
  // owner page + disconnect
  await pg.evaluate(() => navigateTo('owner'));
  await pg.waitForSelector('[data-disconnect]');
  await pg.locator('#owner-claude').screenshot({ path: S.dir + '/o.png' });
  await pg.click('[data-disconnect]');
  await pg.click('#ask-yes');
  await pg.waitForSelector('text=Nothing is connected');
  assert.equal(
    (await J('/mcp', 'POST', { jsonrpc: '2.0', id: 1, method: 'ping' }, { authorization: 'Bearer ' + t.access_token })).status,
    401,
  );
  // guests blocked
  const g = await br.newContext();
  await g.request.post(B + '/api/auth/guest');
  assert.equal((await g.request.post(B + '/api/outreach/approve', { data: { items: [] } })).status(), 403);
  assert.equal((await g.request.get(B + '/api/claude/connections')).status(), 403);
  assert.deepEqual(errs, []);
  await br.close();
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e);
  process.exit(1);
});
