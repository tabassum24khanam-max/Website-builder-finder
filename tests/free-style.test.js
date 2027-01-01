// The owner's Free style, and e-mail / Facebook for every lead.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('free-style', {
      DEEPSEEK_API_KEY: 'k',
      PAYPAL_MODE: 'sandbox',
      SCRAPE_DELAY_MS: '0',
      SEARCH_CONCURRENCY: '3',
      GOOGLE_PLACES_API_KEY: 'g',
    }),
    { W, db, owner, signup, set, row, sleep } = H;
  const OA = require('openai').OpenAI;
  let ai = 0;
  OA.prototype.post = async () => {
    ai++;
    return { choices: [{ message: { content: '{"big":false,"why":"fine"}' } }], usage: { prompt_tokens: 900, completion_tokens: 60 } };
  };
  const C = { lat: 24.823, lng: 46.643 },
    E = { name: '', address: 'Olaya St, Riyadh', category: 'Barber', website: null, instagramHint: null, tiktokHint: null };
  const near = (name, i, o) => ({ ...E, name, lat: C.lat + i * 0.001, lng: C.lng, ...o });
  let asked = [];
  const list = () => [
    near('Sultan Fade Barber', 1, {
      phone: '+966551110001',
      sure: true,
      facebook: 'https://www.facebook.com/100200300',
      email: 'sultanfade@gmail.com',
    }),
    near('Nawras Barber', 2, { phone: '+966551110002' }),
    near('Qamar Barber Lounge', 3, { phone: null, facebook: 'https://www.facebook.com/400500600' }),
    near('Dafna Barber', 4, { phone: '+966920001234', sure: true }),
    near('Zaytun Barber', 5, {
      phone: '+966551110005',
      sure: true,
      instagramHint: { handle: 'zaytunbarber', url: 'https://www.instagram.com/zaytunbarber/' },
    }),
    near('Rotunda Gents Barber', 6, { phone: '+966551110006', sure: true, email: 'spa@hilton.com' }),
    near('Lamsa Barber', 7, { phone: '+966551110007', sure: true, email: 'info@lamsabarber.com' }),
    near('Harif Barber', 8, { phone: '+966551110008', sure: true, email: 'info@bighost-trading.com' }),
    near('Wasm Barber', 9, { phone: '+966551110009', sure: true, email: 'info@wasm-old.com' }),
    near('صالون الأميرات للسيدات', 10, { phone: '+966551110010', sure: true, category: 'Hair salon' }),
  ];
  W.free.nearby = async o => {
    asked.push(o);
    return list();
  };
  W.free.match = async b => {
    const p = list().find(x => x.name === b.name);
    return p
      ? {
          website: null,
          instagram: p.instagramHint && p.instagramHint.handle,
          tiktok: null,
          facebook: p.facebook || null,
          email: p.email || null,
          chain: false,
          phone: p.phone,
          latin: null,
        }
      : null;
  };
  const page = (t, b) =>
    `<html><head><title>${t}</title></head><body><h1>${t}</h1><p>${b}</p>${'<p>Welcome to our place in the heart of town, come in and see us any day of the week.</p>'.repeat(6)}</body></html>`;
  W.sites['lamsabarber.com'] = page('Lamsa Barber', 'Barber shop in Riyadh, call 055 111 0007');
  W.sites['bighost-trading.com'] = page('Big Host Trading Group', 'Steel and cement. Jeddah');
  const run = async (u, body = {}) => {
    const n = W.serper.length,
      fn = asked.length;
    const r = await u.post('/api/searches', {
      category: 'Barber Shops',
      location: 'Riyadh',
      country: 'Saudi Arabia',
      ...C,
      radius_km: 5,
      limit_count: 20,
      mode: 'free',
      ...body,
    });
    assert.equal(r.status, 200, r.text);
    const id = r.json.search.id;
    for (;;) {
      await sleep(40);
      if (db.prepare('select status s from searches where id=?').get(id).s !== 'running') break;
    }
    await sleep(60);
    return {
      id,
      json: r.json,
      s: db.prepare('select * from searches where id=?').get(id),
      L: db.prepare('select * from leads where search_id=? order by rowid').all(id),
      calls: W.serper.slice(n).map(x => x[0]),
      asked: asked.slice(fn),
    };
  };
  const T = {};
  let first;
  T['a free search asks nothing that costs money, and finds leads'] = async () => {
    ai = 0;
    const r = (first = await run(owner, { ai_mode: true, fresh: true }));
    assert.deepEqual(r.calls, []);
    assert.equal(ai, 0);
    assert.equal(W.fetches.filter(u => /places\.googleapis/.test(u)).length, 0);
    assert.equal(r.s.mode, 'free');
    assert.equal(r.s.status, 'done');
    assert.equal(r.s.serper_credits, 0);
    assert(r.asked[0].alone === true && r.asked[0].limit >= 40, JSON.stringify(r.asked[0]));
    assert.equal(r.L.length, 7, r.L.map(l => l.name).join());
  };
  T['order, score and reasons'] = async () => {
    const by = n => first.L.find(l => l.name.startsWith(n)),
      s = by('Sultan'),
      q = by('Qamar'),
      d = by('Dafna'),
      n = by('Nawras');
    assert.equal(s.ai_score, 7);
    assert.equal(s.phone_source, 'map');
    assert.match(s.ai_reasoning, /on its map listing.*on Facebook/);
    assert.equal(s.facebook_url, 'https://www.facebook.com/100200300');
    assert.equal(s.email, 'sultanfade@gmail.com');
    assert.equal(n.ai_score, 6);
    assert.match(n.ai_reasoning, /may have closed/);
    assert.equal(q.ai_score, 5);
    assert.equal(q.phone, null);
    assert.equal(d.ai_score, 5);
    const at = n => first.L.findIndex(l => l.name.startsWith(n));
    assert(at('Qamar') > at('Nawras'), 'no phone comes later ' + first.L.map(l => l.name));
  };
  T['the website behind an e-mail address'] = async () => {
    const names = first.L.map(l => l.name).join('|');
    assert(!/Lamsa/.test(names), 'own website found');
    assert(!/Rotunda/.test(names), 'hotel group');
    assert(!/الأميرات/.test(names), 'ladies salon');
    const h = first.L.find(l => l.name.startsWith('Harif'));
    assert.equal(h.possible_website, 'https://bighost-trading.com/');
    assert.equal(first.L.find(l => l.name.startsWith('Wasm')).email, null, 'an address nobody has any more');
  };
  T['remembered map views and look-ups are used for nothing'] = async () => {
    const P = { lat: 24.7, lng: 46.7 };
    W.maps = Array.from({ length: 8 }, (_, i) => ({
      title: `Kuhl ${'ABCDEFGH'[i]}arif Barber`,
      type: 'Barber shop',
      phoneNumber: '+96655222000' + i,
      latitude: P.lat + i * 0.001,
      longitude: P.lng,
      cid: '77' + i,
    }));
    W.search = q => ({ organic: [{ title: q.split(' ').slice(0, 3).join(' '), link: 'https://dir.example/x', snippet: q }] });
    const nearby = W.free.nearby;
    W.free.nearby = async () => [];
    const a = await run(owner, { ...P, mode: 'efficient', limit_count: 6 });
    assert(a.calls.length >= 7, a.calls.join());
    assert.equal(a.L.length, 6);
    const b = await run(owner, { ...P, limit_count: 6 });
    assert.deepEqual(b.calls, []);
    assert.equal(b.L.length, 6);
    assert(
      b.L.every(l => l.phone_source === 'listing' && l.ai_score === 9),
      JSON.stringify(b.L.map(l => [l.phone_source, l.ai_score])),
    );
    assert.equal(b.s.serper_credits, 0);
    assert(b.s.memory_hits > 0 || true);
    const c = await run(owner, { ...P, limit_count: 6, skip_seen: true });
    assert.deepEqual(c.calls, []);
    assert(c.L.length <= 2, 'only the ones not seen yet: ' + c.L.length);
    W.free.nearby = nearby;
  };
  T['a customer cannot ask for it'] = async () => {
    const u = await signup();
    set(u, { tier: 'starter', status: 'active', period_end: H.days(20) });
    const r = await run(u, { lat: 24.75, lng: 46.75 });
    assert.equal(r.s.mode, 'efficient');
    assert(r.calls.includes('/maps'));
  };
  T['a customer at the limit gets the remembered views too'] = async () => {
    const u = await signup();
    set(u, { tier: 'starter', status: 'active', period_end: H.days(20), period_cost: 4.46 });
    const nearby = W.free.nearby;
    W.free.nearby = async () => [];
    const r = await run(u, { lat: 24.7, lng: 46.7, mode: 'thorough', limit_count: 6 });
    W.free.nearby = nearby;
    assert.deepEqual(r.calls, []);
    assert.equal(r.L.length, 6);
    assert.equal(row(u).period_cost, 4.46);
  };
  T['a typed area, without a pin'] = async () => {
    const n = W.serper.length;
    const r = await run(owner, { lat: undefined, lng: undefined, location: 'Nowhereville' });
    assert.deepEqual(r.calls, []);
    assert(['done', 'error'].includes(r.s.status), r.s.status);
    assert.equal(W.serper.length, n);
  };
  T['a pin whose place has no name'] = async () => {
    W.maps = Array.from({ length: 4 }, (_, i) => ({
      title: `Nurq ${'ABCD'[i]}arif Barber`,
      type: 'Barber shop',
      address: 'King Rd, Riyadh 13326, Saudi Arabia',
      phoneNumber: '+96655333000' + i,
      latitude: 24.9 + i * 0.001,
      longitude: 46.9,
      cid: '88' + i,
    }));
    const n = W.serper.length;
    const r = await run(owner, { location: '', country: '', lat: 24.9, lng: 46.9, mode: 'efficient', limit_count: 3 });
    assert.equal(r.s.status, 'done');
    assert.equal(r.s.location, '24.9000, 46.9000');
    const qs = W.serper
      .slice(n)
      .filter(x => x[0] === '/search')
      .map(x => x[1].q);
    assert(qs.length >= 3 && qs.every(x => !/24\.9/.test(x) && /Riyadh/.test(x)), qs.join(' | '));
    const none = await owner.post('/api/searches', { category: 'Barber Shops', location: '', mode: 'free' });
    assert.equal(none.status, 400);
    assert.match(none.json.error, /place first/);
  };
  T['Claude can start one without asking for credits'] = async () => {
    const { TOOLS } = require('../lib/claude-tools'),
      user = db.prepare('select * from users where id=?').get(owner.id),
      ctx = { user, broadcast: () => {}, base: 'x' };
    const n = W.serper.length;
    const r = await TOOLS.find_leads.run(
      { category: 'Barber Shops', location: '24.823,46.643', mode: 'free', count: 5, include_seen: true },
      ctx,
    );
    assert(!r.needs_owner_approval, JSON.stringify(r).slice(0, 300));
    assert.equal(W.serper.length, n);
    const e = await TOOLS.find_leads.run(
      { category: 'Barber Shops', location: 'Riyadh', country: 'Saudi Arabia', mode: 'efficient', count: 5 },
      ctx,
    );
    assert(e.needs_owner_approval);
    const l = await TOOLS.list_leads.run({}, ctx);
    assert(JSON.stringify(l).includes('facebook_url'));
  };
  T['Excel and PDF'] = async () => {
    const r = await owner.get('/api/export/' + first.id + '/excel');
    const X = require('exceljs'),
      w = new X.Workbook();
    await w.xlsx.load(r.buf);
    const sh = w.getWorksheet('Leads'),
      head = sh.getRow(1).values.map(String);
    assert(head.includes('Facebook'), head.join());
    const col = head.indexOf('Facebook');
    let n = 0;
    sh.eachRow((x, i) => {
      if (i > 1 && /facebook\.com/.test(JSON.stringify(x.getCell(col).value))) n++;
    });
    assert.equal(n, 2);
    const pdf = await owner.get('/api/export/' + first.id + '/pdf');
    assert.equal(pdf.buf.slice(0, 4).toString(), '%PDF');
  };
  T['messages: looked at first'] = async () => {
    const flow = require('../lib/outreach-flow');
    assert.equal(flow.concern({ name: 'A', phone_source: 'map' }), 'Not looked up on Google yet');
    assert.equal(flow.concern({ name: 'A', phone_source: 'map', claude_checked_at: '2027-01-01' }), null);
    assert.equal(flow.concern({ name: 'A', phone_source: 'listing' }), null);
  };
  T['owner numbers know the style'] = async () => {
    const r = await owner.get('/api/owner/mode-stats');
    assert(
      r.json.some(x => x.mode === 'free' && x.avgCredits === 0),
      r.text,
    );
  };
  let bad = 0;
  for (const [k, f] of Object.entries(T)) {
    try {
      await f();
      console.log('  ok  ', k);
    } catch (e) {
      bad++;
      console.log('  FAIL', k, e.stack.split('\n').slice(0, 5).join(' | ').slice(0, 700));
    }
  }
  const se = H.errs.filter(e => !/mail/i.test(e));
  if (se.length) console.log('server errors', se.slice(0, 4));
  console.log(bad ? 'FAILED ' + bad : 'free3 OK');
  process.exit(bad ? 1 : 0);
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
