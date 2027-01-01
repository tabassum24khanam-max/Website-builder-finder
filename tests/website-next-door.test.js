// A website in the answers belongs to them, to the shop next door, or to nobody. Made-up answers.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('website-next-door', {
      PAYPAL_MODE: 'sandbox',
      DEEPSEEK_API_KEY: 'ds',
      SEARCH_DELAY: '0',
      SCRAPE_DELAY_MS: '0',
    }),
    { W, db, signup, set, sleep } = H;
  const C = { lat: 40.744, lng: -74.03 },
    pl = (title, i) => ({
      title,
      type: 'Beauty salon',
      latitude: C.lat + i * 0.0005,
      longitude: C.lng,
      cid: 'c' + i,
      rating: 4.5,
      ratingCount: 30,
      address: `${i} Washington St, Hoboken, NJ 07030`,
      phoneNumber: `+1 201-555-01${10 + i}`,
    });
  const names = [
    'Studio A Salon',
    'Nail Concepts',
    'Monica Salon',
    'Velvet Orchid Salon',
    'Marilyn Stone Salon',
    'Dorian Hale Hair',
    'Mystique Beauty',
    'Sable Fern Nails',
    'Quiet Willow Spa',
    'Copper Lark Salon',
  ];
  W.places = names.map(pl);
  const page = (t, x) =>
    `<html><head><title>${t}</title></head><body>${(x + ' Hair and nail salon, beauty treatments. ').repeat(10)}</body></html>`;
  Object.assign(W.sites, {
    'salongatto.com': page('Salon Gatto Hoboken', 'Salon Gatto in Hoboken.'),
    'nailedithoboken.com': page('Nailed It Hoboken', 'Nailed It nail salon Hoboken.'),
    'moxiesalon.com': page('Moxie Salon', 'Moxie Salon Hoboken. Our stylists: Ana, Monica, Lea.'),
    'velvetorchidnj.com': page('Velvet Orchid', 'Velvet Orchid in Hoboken.'),
    'marilynstonesalon.com': page('Marilyn Stone', 'Hoboken'),
    'dorianhalehair.com': '<html><title>Best online casino slots</title><body>This domain is for sale</body></html>',
  });
  const r = (title, link, snippet) => ({ title, link, snippet }),
    gatto = r('Salon Gatto - Hair Salon Hoboken', 'https://www.salongatto.com/', 'Hair salon in Hoboken'),
    nailed = r('Nailed It Hoboken', 'https://nailedithoboken.com/', 'Nail salon Hoboken NJ'),
    moxie = r('Moxie Salon and Beauty Bar', 'https://moxiesalon.com/', 'Hoboken beauty salon');
  const A = {
    'Studio A': [gatto, moxie],
    'Nail Concepts': [nailed, gatto],
    Monica: [moxie, nailed],
    Velvet: [r('Velvet Orchid Salon | Hoboken, NJ', 'https://velvetorchidnj.com/about', 'Book at Velvet Orchid Salon in Hoboken')],
    Marilyn: [gatto, r('Marilyn Stone Salon', 'https://www.marilynstonesalon.com/', 'Hair by Marilyn Stone')],
    Dorian: [r('Dorian Hale Hair - Hoboken', 'https://dorianhalehair.com/', 'Dorian Hale Hair Hoboken')],
    Mystique: [moxie],
    Sable: [nailed],
    Quiet: [],
    Copper: [gatto],
  };
  let extra = {};
  W.search = q => ({
    organic: (Object.entries(A).find(([k]) => q.includes(k)) || [0, []])[1],
    ...(Object.entries(extra).find(([k]) => q.includes(k)) || [0, {}])[1],
  });
  const run = async (u, o = {}) => {
    const s = await u.post('/api/searches', {
      category: 'Salons',
      location: 'Hoboken, New Jersey',
      country: 'United States',
      lat: C.lat,
      lng: C.lng,
      radius_km: 5,
      limit_count: 10,
      no_website_only: true,
      ai_mode: false,
      mode: 'efficient',
      ...o,
    });
    assert.equal(s.status, 200, s.text);
    const id = s.json.search.id;
    for (let i = 0; i < 400; i++) {
      await sleep(60);
      if (['done', 'error', 'stopped'].includes(db.prepare('select status from searches where id=?').get(id).status)) break;
    }
    return db.prepare('select name, website, possible_website pw from leads where search_id=?').all(id);
  };
  const u = await signup();
  set(u, { tier: 'pro' });
  const lookups = () => W.serper.filter(x => x[0] === '/search').length;
  // an entry from before: a neighbour's website, and a right one
  const put = (n, d) => require('../db').putBusinessCache(n, 'Hoboken, New Jersey', 'United States', d);
  put('Sable Fern Nails', { website: 'https://nailedithoboken.com', phone: '+12015550117' });
  put('Velvet Orchid Salon', { website: 'https://velvetorchidnj.com', phone: '+12015550113' });
  put('Copper Lark Salon', { website: 'https://salongatto.com', v: 2 });
  let L = await run(u);
  const has = n => L.find(x => x.name === n);
  console.log(L.map(x => x.name + (x.pw ? ' ⚠️ ' + x.pw : '')).join(' | '), '| look-ups', lookups());
  for (const n of ['Studio A Salon', 'Nail Concepts', 'Monica Salon', 'Mystique Beauty', 'Sable Fern Nails', 'Quiet Willow Spa']) {
    assert(has(n), n + ' must stay');
    assert(!has(n).pw, n + ' has no website at all');
  }
  assert(!has('Velvet Orchid Salon'), 'has its own');
  assert(!has('Marilyn Stone Salon'), 'has its own');
  assert(has('Dorian Hale Hair'), 'its address is for sale: a lead');
  assert(/dorianhale/.test(has('Dorian Hale Hair').pw));
  assert(!has('Copper Lark Salon'), 'saved with the new rule');
  assert.equal(lookups(), 7, 'Velvet and Copper came from memory, Marilyn was found by its address for free');
  // the info box of somebody else, and of themselves
  extra = {
    'Studio A': {
      knowledgeGraph: { title: 'Salon Gatto', type: 'Hair salon', website: 'https://www.salongatto.com/', address: 'Hoboken' },
    },
    Quiet: {
      knowledgeGraph: {
        title: 'Quiet Willow Spa',
        type: 'Spa',
        website: 'https://qws-booking.com/',
        address: '9 Washington St, Hoboken, NJ 07030',
      },
    },
  };
  db.prepare('delete from business_cache').run();
  require('../agent/memory').forget && 0;
  db.prepare('delete from sqlite_sequence where 0').run === 0;
  const u2 = await signup();
  set(u2, { tier: 'pro' });
  for (const t of ['web_memory', 'serper_memory', 'lookup_cache', 'memory']) {
    try {
      db.prepare(`delete from ${t}`).run();
    } catch {}
  }
  L = await run(u2, { mode: 'thorough' });
  console.log(L.map(x => x.name + (x.pw ? ' ⚠️ ' + x.pw : '')).join(' | '));
  assert(has('Studio A Salon'), 'box of somebody else');
  assert(!has('Quiet Willow Spa'), 'their own box');
  // the AI names a website: read before it counts
  let said = {};
  const OA = require('openai').OpenAI;
  OA.prototype.post = async (p, o) => {
    const t = o.body.messages.map(m => String(m.content || '')).join('\n'),
      k = Object.keys(said).find(k => t.includes(`Business: "${k}`));
    const a = {
      big: false,
      website: k ? said[k] : null,
      phone: null,
      phone_ok: true,
      instagram: null,
      instagram_ok: true,
      tiktok: null,
      tiktok_ok: true,
      why: 'Nice.',
    };
    return { choices: [{ message: { content: JSON.stringify(a) } }], usage: { prompt_tokens: 900, completion_tokens: 60 } };
  };
  said = { 'Nail Concepts': 'https://nailedithoboken.com/', Mystique: 'https://moxiesalon.com/' };
  W.sites['nailedithoboken.com'] = page('Nailed It Hoboken', 'Nailed It nail salon Hoboken, formerly Nail Concepts.');
  const u3 = await signup();
  set(u3, { tier: 'pro' });
  L = await run(u3, { ai_mode: true });
  console.log('AI:', L.map(x => x.name + (x.pw ? ' ⚠️ ' + x.pw : '')).join(' | '));
  assert(!has('Nail Concepts'), 'the page names them: theirs');
  assert(has('Mystique Beauty') && /moxie/.test(has('Mystique Beauty').pw), 'the page speaks of somebody else: only a warning');
  console.log('server errors', H.errs.slice(0, 3));
  console.log('NB OK');
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 900));
  process.exit(1);
});
