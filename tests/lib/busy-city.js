// A made-up city full of restaurants, for the tests that try to break a search.
const assert = require('assert');
module.exports = async name => {
  const H = await require('./harness')(name, { PAYPAL_MODE: 'sandbox', SEARCH_DELAY: '0', FREE_SEARCHES_PER_DAY: '1000', FREE_SEARCHES_PER_IP: '1000' });
  const { W, db, signup, set, row, sleep } = H;
  const B = { spot: 0 };
  // every search goes to a new place, so nothing is remembered from the one before
  B.lat = (ahead = 0) => 24.1 + (B.spot + ahead) * 0.1;
  B.place = () => { B.spot++; return { lat: +B.lat().toFixed(2), lng: 46.61 }; };
  // Google shows n restaurants wherever it is asked; o.noPhone: without a number; o.site(i): which have a website
  B.world = (n, o = {}) => Object.defineProperty(W, 'places', {
    configurable: true,
    get: () => {
      const j = W.serper[W.serper.length - 1][1], m = /@([\d.-]+),([\d.-]+),(\d+)/.exec(j.ll || '') || [0, 24.8, 46.61, 14], k = Math.round(m[1] * 10);
      return Array.from({ length: n }, (_, i) => ({
        title: `Kolmar ${String.fromCharCode(97 + i % 26)}${i}x${k} Kitchen`, type: 'Restaurant', phoneNumber: o.noPhone ? undefined : `+966 55 ${100 + k % 800} ${1000 + i}`,
        latitude: +m[1] + i * .0004, longitude: +m[2], cid: `${m[1]}-${i}`, rating: 4, ratingCount: 9, address: 'Riyadh', website: o.site && o.site(i) ? `https://kolmar${i}.com/` : undefined,
      }));
    },
  });
  // a web search that finds the business it was asked about
  B.results = q => ({ organic: [{ title: q.split(' ').slice(0, 3).join(' '), link: 'https://dir.example/' + encodeURIComponent(q), snippet: q + ' in Riyadh' }] });
  B.start = async (u, body = {}) => {
    const r = await u.post('/api/searches', { category: 'Restaurants', location: 'Riyadh', country: 'Saudi Arabia', ...B.place(), radius_km: 5, limit_count: 6, mode: 'efficient', ...body });
    assert.equal(r.status, 200, r.text); return r.json.search.id;
  };
  const read = id => db.prepare('select * from searches where id=?').get(id);
  B.wait = async (id, most = 40000) => { // the finished search, with its leads in L
    const t = Date.now();
    while (read(id).status === 'running') { if (Date.now() - t > most) throw new Error('never ended'); await sleep(25); }
    await sleep(80); return { ...read(id), ms: Date.now() - t, L: db.prepare('select * from leads where search_id=?').all(id) };
  };
  B.paid = async () => { const u = await signup(); set(u, { tier: 'pro', status: 'active', period_end: H.days(20) }); return u; };
  B.used = u => row(u).searches_used;
  B.ok = (what, x = '') => console.log('  ok  ', what, x);
  return { ...H, H, B };
};
