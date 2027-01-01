// Out of search credit altogether: the free map and the free search engine carry on.
const assert = require('assert');
(async () => {
  const { H, B, W, db, row, sleep } = await require('./lib/busy-city')('search-without-credit');
  const u = await B.paid();
  let r, id, n;
  W.search = B.results;
  W.serperDelay = 10;
  B.world(20);
  W.serper404 = /./;
  W.free.nearby = async () =>
    ['Zamra Garden', 'Kolpi Corner', 'Hadran Palace', 'Mirso Oven', 'Tulane Grove', 'Basira Fork', 'Orvane Table'].map((name, i) => ({
      name,
      category: 'Restaurant',
      phone: '+96655200109' + i,
      lat: 24.8,
      lng: 46.61 + i / 1000,
    }));
  W.sites['html.duckduckgo.com'] = x => {
    const q = x.searchParams.get('q');
    return `<a rel="nofollow" class="result__a" href="https://dir.example/${encodeURIComponent(q)}">${q.split(' ').slice(0, 2).join(' ')} Riyadh</a><div class="result__snippet">${q} menu and photos</div>`;
  };
  id = await B.start(u, { lat: 24.8, lng: 46.61 });
  r = await B.wait(id, 70000);
  console.log('   ', r.status, r.L.map(l => l.name + ' ' + l.phone).join(' | '), r.serper_credits, 'credits', r.ms + 'ms');
  assert.equal(r.status, 'done');
  assert.equal(r.L.length, 6);
  assert.equal(r.serper_credits, 0);
  B.ok('no credit left: still 6 leads for nothing');
  console.log('server errors', H.errs.slice(0, 5));
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
