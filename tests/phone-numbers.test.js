// Who gets which phone number: from the listing, from the web, a landline, closed and too far away. The search engine is made up.
require('./lib/clean').alone('phone-numbers');
process.env.SERPER_API_KEY = 'fake';
const assert = require('assert'),
  https = require('https'),
  { EventEmitter } = require('events');
const R = '../';
const C = { lat: 24.82, lng: 46.64 },
  at = km => C.lat + km / 111.2;
const maps = [
  { title: 'شركة الأولى للمقاولات', phoneNumber: '+966 55 100 0001', latitude: at(1), longitude: C.lng, cid: '1', ratingCount: 5 },
  { title: 'مؤسسة الغانم للمقاولات العامة', latitude: at(1.5), longitude: C.lng, cid: '2', ratingCount: 7 },
  {
    title: 'فن البناء للمقاولات',
    phoneNumber: '+966 55 100 0003',
    latitude: at(1),
    longitude: C.lng,
    cid: '3',
    openState: 'Temporarily closed',
  },
  { title: 'شركة البعيدة للمقاولات', phoneNumber: '+966 55 100 0004', latitude: at(6), longitude: C.lng, cid: '4' },
  { title: 'شركة الحافة للمقاولات', phoneNumber: '+966 55 100 0005', latitude: at(4.8), longitude: C.lng, cid: '5' },
  { title: 'شركة الخط الساخن للمقاولات', phoneNumber: '920001234', latitude: at(2), longitude: C.lng, cid: '6' },
];
const org = q =>
  /الغانم/.test(q)
    ? ['دليل الشركات', 'مؤسسة الغانم الرياض 055 000 1558']
    : /الأولى/.test(q)
      ? ['other 1', '055 999 9999']
      : /الساخن/.test(q)
        ? ['دليل الشركات', 'الخط الساخن للمقاولات 055 000 1482']
        : null;
https.request = (o, cb) => {
  const q = new EventEmitter();
  let b = '';
  q.write = x => {
    b += x;
  };
  q.setTimeout = () => {};
  q.destroy = () => {};
  q.end = () =>
    setImmediate(() => {
      if ((o.hostname || '') !== 'google.serper.dev') return q.emit('error', new Error('offline'));
      const j = JSON.parse(b),
        s = org(j.q);
      const out =
        o.path === '/search'
          ? { organic: s ? [1, 2, 3, 4, 5].map(i => ({ title: s[0], snippet: s[1], link: 'https://dir' + i + '.example/x' })) : [] }
          : { places: j.page > 1 ? [] : maps };
      const r = new EventEmitter();
      r.setEncoding = () => {};
      r.headers = {};
      r.statusCode = 200;
      cb(r);
      r.emit('data', JSON.stringify(out));
      r.emit('end');
    });
  return q;
};
https.get = (o, a, b) => {
  const q = new EventEmitter();
  q.setTimeout = () => {};
  q.destroy = () => {};
  q.end = () => {};
  setImmediate(() => q.emit('error', new Error('offline')));
  return q;
};
globalThis.fetch = async () => {
  throw new Error('offline');
};
(async () => {
  const { db } = require(R + 'db');
  db.prepare("insert into users(id,email,password_hash) values('u','a@b.c','x')").run();
  const A = require(R + 'agent');
  for (const mode of ['efficient']) {
    const id = 's-' + mode;
    db.prepare(
      "insert into searches(id,category,location,country,user_id,status) values(?,'Contracting','Riyadh','Saudi Arabia','u','running')",
    ).run(id);
    await A.runSearch(
      {
        id,
        user_id: 'u',
        category: 'Contracting',
        location: 'Riyadh',
        city: 'Riyadh',
        neighborhood: 'Al Yasmin',
        country: 'Saudi Arabia',
        radius_km: 5,
        limit_count: 10,
        no_website_only: true,
        mode,
        ...C,
      },
      () => {},
    );
    const m = Object.fromEntries(
      db
        .prepare('select name,phone,phone_source s,ai_score a from leads where search_id=?')
        .all(id)
        .map(r => [r.name.split(' ')[1], r]),
    );
    console.log(m);
    assert.equal(m['الأولى'].s, 'listing');
    assert(/55 ?100 ?0001/.test(m['الأولى'].phone));
    assert.equal(m['الأولى'].a, 9);
    assert.equal(m['الغانم'].s, 'web');
    assert.equal(m['الغانم'].a, 6);
    assert.equal(m['الخط'].s, 'web');
    assert(!m['البناء'], 'closed');
    assert(!m['البعيدة'], '6km');
    assert(m['الحافة']);
  }
  process.exit();
})().catch(e => {
  console.error('FAIL', e);
  process.exit(1);
});
