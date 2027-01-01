// The same search with and without AI, with the bad cases seen on the live site. The AI is made up.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('with-and-without-ai', {
      PAYPAL_MODE: 'sandbox',
      DEEPSEEK_API_KEY: 'ds',
      SEARCH_DELAY: '0',
      SCRAPE_DELAY_MS: '0',
    }),
    { W, db, owner, signup, set, sleep } = H;
  const C = { lat: 24.8, lng: 46.61 };
  const pl = (title, x, i, o = {}) => ({
    title,
    type: x,
    latitude: C.lat + i * 0.0005,
    longitude: C.lng,
    cid: 'c' + title,
    rating: 4,
    ratingCount: 20,
    address: 'Al Malqa, Riyadh 13521',
    ...o,
  });
  W.places = [
    ...Array.from({ length: 14 }, (_, i) =>
      pl('Has Site ' + String.fromCharCode(65 + i) + 'bcde', 'Restaurant', i, {
        website: 'https://site' + i + '.com',
        phoneNumber: '+966 55 300 00' + (10 + i),
      }),
    ),
    pl('دجاج كنتاكي', 'Chicken restaurant', 20),
    pl('تاكو ميهيكو', 'Mexican restaurant', 21),
    pl('عصير وبيتزا الملقا', 'Pizza restaurant', 22, { phoneNumber: '+966 55 000 6839' }),
    pl('حمام عبده الملقا', 'Egyptian restaurant', 23, { phoneNumber: '+966 55 000 6000' }),
    pl('Strock', 'Steak house', 24),
    pl('عيادات البركة الاولى', 'Restaurant', 25, { phoneNumber: '+966 9200 00996' }),
    pl('Gulf Giant Foods', 'Restaurant', 26, { phoneNumber: '+966 55 777 0001' }),
    pl('Hidden Spoon', 'Restaurant', 27, { phoneNumber: '+966 55 777 0002' }),
    pl('Laila Table', 'Restaurant', 28),
  ];
  const R = {
    ميهيكو: [
      {
        title: 'Tacoville (@tacoville.sa) • Instagram',
        link: 'https://www.instagram.com/tacoville.sa/',
        snippet: 'تاكو الملقا الرياض 0550000384',
      },
    ],
    عصير: [{ title: 'Maenza Pizza (@maenzapizza)', link: 'https://www.instagram.com/maenzapizza/', snippet: 'بيتزا الملقا الرياض' }],
    حمام: [{ title: 'حمام عبده (@hamamabdohsa) • Instagram', link: 'https://www.instagram.com/hamamabdohsa/', snippet: 'مطعم حمام عبده' }],
    Strock: [
      { title: 'Steak House Riyadh', link: 'https://x.example/a', snippet: 'call 920000739' },
      { title: 'Strock steak Riyadh', link: 'https://x.example/b', snippet: '920000739' },
    ],
    Hidden: [{ title: 'Our menu', link: 'https://hs-riyadh.example.com/menu', snippet: 'Hidden Spoon Riyadh, book a table' }],
    Laila: [{ title: 'Laila Table Riyadh', link: 'https://dir.example/laila', snippet: 'Laila Table, Al Malqa. 0551234567' }],
    Gulf: [{ title: 'Gulf Giant Foods', link: 'https://news.example/x', snippet: '200 branches' }],
  };
  W.search = q => ({ organic: (Object.entries(R).find(([k]) => q.includes(k)) || [0, []])[1] });
  W.sites['hs-riyadh.example.com'] =
    '<html><title>Our menu</title><body>' + 'Welcome to Hidden Spoon, Riyadh. Our restaurant serves grills. '.repeat(12) + '</body></html>';
  let ai = 'ok',
    prompts = [];
  const fake = async (u, o) => {
    const j = JSON.parse(o.body);
    if (ai === 'dead')
      return new Response('{"error":{"message":"Insufficient Balance"}}', { status: 402, headers: { 'content-type': 'application/json' } });
    const p = j.messages.map(m => String(m.content || '')).join('\n');
    if (j.tools || !/NO website of their own/.test(p))
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: j.tools ? 'NOT_FOUND' : '[]' } }],
          usage: { prompt_tokens: 5, completion_tokens: 1 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    prompts.push(j);
    const a = {
      big: false,
      website: null,
      phone: null,
      phone_ok: true,
      instagram: null,
      instagram_ok: true,
      tiktok: null,
      tiktok_ok: true,
      why: 'A small place that people love.',
    };
    if (/Business: "Gulf/.test(p)) a.big = true;
    if (/Business: "Hidden/.test(p)) a.website = 'https://hs-riyadh.example.com/menu';
    if (/Business: "Laila/.test(p)) {
      a.phone = '0559999999';
      a.website = 'https://invented.example';
    }
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: '```json\n' + JSON.stringify(a) + '\n```' } }],
        usage: { prompt_tokens: 900, completion_tokens: 80 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };
  const OA = require('openai').OpenAI;
  OA.prototype.post = async function (path, o) {
    const r = await fake(path, { body: JSON.stringify(o.body) });
    if (r.status !== 200) throw Object.assign(new Error('402 Insufficient Balance'), { status: 402 });
    return r.json();
  };
  const run = async (u, ai_mode, mode) => {
    const r = await u.post('/api/searches', {
      category: 'Restaurants',
      location: 'Al Malqa, Riyadh',
      country: 'Saudi Arabia',
      lat: C.lat,
      lng: C.lng,
      radius_km: 5,
      limit_count: 10,
      no_website_only: true,
      ai_mode,
      mode,
    });
    assert.equal(r.status, 200, r.text);
    const id = r.json.search.id;
    for (let i = 0; i < 300; i++) {
      await sleep(60);
      if (db.prepare('select status s from searches where id=?').get(id).s !== 'running') break;
    }
    await sleep(120);
    return db.prepare('select name,phone,instagram_handle ig,ai_score score,ai_reasoning why from leads where search_id=?').all(id);
  };
  const by = (l, n) => l.find(x => x.name.includes(n));
  for (const mode of ['efficient', 'thorough']) {
    const u = await signup();
    set(u, { tier: 'starter' });
    const a = await run(u, false, mode);
    console.log(mode, 'no AI:', a.map(x => [x.name, x.phone, x.ig, x.score].join(' ')).join(' | '));
    assert(!by(a, 'كنتاكي'));
    assert(!by(a, 'Strock'));
    assert(!by(a, 'ميهيكو'));
    assert.equal(by(a, 'عصير').ig, null);
    assert.equal(by(a, 'حمام').ig, 'hamamabdohsa');
    assert.equal(by(a, 'Laila').phone.replace(/\D/g, ''), '0551234567');
    assert.equal(by(a, 'البركة').score, 5);
    assert(!a.some(x => /Has Site/.test(x.name)));
    assert(by(a, 'Gulf') && by(a, 'Hidden'));
    assert.equal(prompts.length, 0);
    const n = W.serper.length;
    const b = await run(u, true, mode);
    console.log(mode, 'AI   :', b.map(x => x.name).join(' | '), '| extra lookups', W.serper.length - n, '| AI requests', prompts.length);
    assert(!by(b, 'Gulf') && !by(b, 'Hidden'));
    assert.equal(by(b, 'Laila').phone.replace(/\D/g, ''), '0551234567');
    assert.match(by(b, 'Laila').why, /small place/);
    assert(prompts.every(p => p.thinking.type === 'disabled'));
    prompts = [];
    const used = () => db.prepare('select ai_searches_used n from subscriptions where user_id=?').get(u.id).n;
    assert.equal(used(), 1);
    ai = 'dead';
    const c = await run(u, true, mode);
    assert(by(c, 'Gulf'));
    assert.equal(used(), 1, 'given back');
    ai = 'ok';
  }
  console.log('server errors', H.errs.slice(0, 3));
  console.log('Q1 OK');
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 900));
  process.exit(1);
});
