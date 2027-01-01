// A shop of the same name in another state: its number, Instagram, TikTok and e-mail are not theirs. Made-up answers.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('same-name-elsewhere', { PAYPAL_MODE: 'sandbox', SEARCH_DELAY: '0', SCRAPE_DELAY_MS: '0' }),
    { W, db, signup, set, sleep } = H;
  const C = { lat: 40.744, lng: -74.03 },
    quiet = new Set(['Sweet Kitten', 'Roma Beauty Salon', 'Vita Nails', 'Blue Fern Salon', 'Old Friend Salon']);
  const names = [
    'Sweet Kitten',
    'Roma Beauty Salon',
    'Vita Nails',
    'Blue Fern Salon',
    'Old Friend Salon',
    'Amber Lane Hair',
    'Nova Crest Nails',
    'Tidal Glow Spa',
    'Ivory Moss Hair',
    'Cobalt Reed Nails',
    'Sunny Thistle Spa',
  ];
  W.places = names.map((title, i) => ({
    title,
    type: 'Beauty salon',
    latitude: C.lat + i * 0.0005,
    longitude: C.lng,
    cid: 'e' + i,
    rating: 4.5,
    ratingCount: 30,
    address: `${i} Washington St, Hoboken, NJ 07030`,
    ...(quiet.has(title) ? {} : { phoneNumber: `+1 201-555-01${10 + i}` }),
  }));
  const r = (title, link, snippet) => ({ title, link, snippet }),
    A = {
      'Sweet Kitten': [
        r(
          'Sweet Kitten Hair Salon (@sweetkittenhairsalon) • Instagram',
          'https://www.instagram.com/sweetkittenhairsalon/',
          'You can text 484-555-0190 or check in online. someone.else@yahoo.com',
        ),
        r(
          'Sweet Kitten Hair Salon (@sweetkittenhairsalon) | TikTok',
          'https://www.tiktok.com/@sweetkittenhairsalon',
          'Watch the latest video',
        ),
        r(
          'Sweet Kitten - 12 Washington St, Hoboken, NJ',
          'https://www.yelp.com/biz/sweet-kitten-hoboken',
          'Sweet Kitten, Hoboken NJ. (201) 555-0177. Hair salon',
        ),
      ],
      Roma: [
        r(
          'Roma Beauty Salon - Lancaster, PA',
          'https://www.yelp.com/biz/roma-lancaster',
          'Roma Beauty Salon, Lancaster, PA 17603. (223) 555-0174',
        ),
      ],
      Vita: [r('Vita Nails - Hoboken, NJ', 'https://www.yelp.com/biz/vita', 'Vita Nails, 3 Washington St, Hoboken, NJ. (484) 555-1212')],
      'Blue Fern': [
        r(
          'Blue Fern Salon on Instagram: "New hair colour"',
          'https://www.instagram.com/reel/Cxyz123/',
          'Blue Fern Salon (@bluefernsalon) New hair colour, come by',
        ),
        r('Someone Else (@otherone) reel', 'https://www.instagram.com/reel/Cabc/', 'text 484-555-0190 for hair'),
      ],
      'Amber Lane': [r('Amber Lane Hair (@amberlanehair) | TikTok', 'https://www.tiktok.com/@amberlanehair/video/1', 'New look')],
      'Old Friend': [r('Old Friend Salon - Hoboken NJ', 'https://www.yelp.com/biz/oldfriend', 'Old Friend Salon Hoboken (201) 555-7788')],
    };
  W.search = q => ({
    organic: (Object.entries(A).find(([k]) => q.includes(k)) || [0, [r('Hoboken salons', 'https://www.yelp.com/', 'Hoboken')]])[1],
  });
  // remembered from before: somebody else's Instagram
  require('../db').putBusinessCache('Old Friend Salon', 'Hoboken, New Jersey', 'United States', {
    website: null,
    phone: '+14845550000',
    ig: { handle: 'oldfriendsalon', url: 'x', bio: 'Old Friend Salon text 484-555-0000' },
    v: 2,
  });
  const run = async (u, o = {}) => {
    const s = await u.post('/api/searches', {
      category: 'Salons',
      location: 'Hoboken, New Jersey',
      country: 'United States',
      lat: C.lat,
      lng: C.lng,
      radius_km: 5,
      limit_count: 20,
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
    return db.prepare('select name, phone, instagram_handle ig, tiktok_handle tt, email from leads where search_id=?').all(id);
  };
  for (const mode of ['efficient', 'thorough']) {
    const u = await signup();
    set(u, { tier: 'pro' });
    if (mode === 'thorough') db.prepare('delete from business_cache').run();
    const L = await run(u, { mode }),
      of = n => L.find(x => x.name === n);
    console.log(
      mode,
      L.filter(x => quiet.has(x.name)),
    );
    const pk = of('Sweet Kitten');
    assert(pk, 'Sweet Kitten is a lead');
    assert.equal(String(pk.phone).replace(/\D/g, '').slice(-10), '2015550177');
    assert.equal(pk.ig, null);
    assert.equal(pk.tt, null);
    assert.equal(pk.email, null);
    const roma = of('Roma Beauty Salon');
    assert(!roma || !roma.phone, 'the number of Lancaster');
    assert(/4845551212/.test(String(of('Vita Nails').phone).replace(/\D/g, '')), 'the page names the town');
    assert.equal(of('Blue Fern Salon').ig, 'bluefernsalon');
    assert.equal(of('Blue Fern Salon').tt, null, 'an Instagram result says nothing about TikTok');
    assert.equal(of('Amber Lane Hair').tt, 'amberlanehair');
    assert.equal(of('Amber Lane Hair').ig, null);
    const old = of('Old Friend Salon');
    assert(/2015557788/.test(String(old.phone).replace(/\D/g, '')), 'remembered wrong number is looked up again');
    assert.equal(old.ig, null);
  }
  console.log('server errors', H.errors ? H.errors() : W.log.filter(x => /error/i.test(x)).slice(0, 3));
  console.log('ELSEWHERE OK');
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.message, (e.stack || '').split('\n')[1]);
  process.exit(1);
});
