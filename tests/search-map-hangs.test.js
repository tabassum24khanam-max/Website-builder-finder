// A free map or address look-ups that never answer, or crash, do not hold a search up. (slow)
const assert = require('assert');
(async () => {
  const { H, B, W, db, row, sleep } = await require('./lib/busy-city')('search-map-hangs');
  const u = await B.paid();
  let r, id, n;
  W.search = B.results;
  W.serperDelay = 10;
  // 3. A free map that never answers must not hold the search up for long
  W.free.match = () => new Promise(() => {});
  W.free.nearby = () => new Promise(() => {});
  B.world(20);
  id = await B.start(u, { limit_count: 3 });
  r = await B.wait(id, 60000);
  assert.equal(r.status, 'done');
  assert.equal(r.L.length, 3);
  B.ok('hanging free map', r.ms + 'ms');
  W.free.match = async () => null;
  W.free.nearby = async () => [];
  W.free.match = async () => {
    throw new Error('boom');
  };
  W.free.nearby = async () => {
    throw new Error('boom');
  };
  id = await B.start(u, { limit_count: 20 });
  r = await B.wait(id);
  assert.equal(r.status, 'done');
  assert(r.L.length >= 18);
  W.free.match = async () => null;
  W.free.nearby = async () => [];
  B.ok('crashing free map', r.L.length + ' leads');
  // 3b. address look-ups that never answer
  W.dnsDown = true;
  W.dnsDelay = 3000;
  id = await B.start(u, { limit_count: 6 });
  r = await B.wait(id, 60000);
  assert.equal(r.status, 'done');
  assert.equal(r.L.length, 6);
  B.ok('address look-ups dead', r.ms + 'ms');
  W.dnsDown = false;
  W.dnsDelay = 1;

  console.log('server errors', H.errs.slice(0, 5));
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
