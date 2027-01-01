// Stop in the middle of a search, and the search company being down: what the customer gets, and that it is not counted. (slow)
const assert = require('assert');
(async () => {
  const { H, B, W, db, row, sleep } = await require('./lib/busy-city')('search-stopped-or-down');
  const u = await B.paid();
  let r, id, n;
  // 1. Stop in the middle: ends at once, nothing is asked afterwards
  B.world(20);
  W.search = B.results;
  W.serperDelay = 400;
  id = await B.start(u, { limit_count: 20 });
  await sleep(900);
  const t = Date.now();
  await u.post(`/api/searches/${id}/stop`);
  r = await B.wait(id);
  assert.equal(r.status, 'stopped');
  assert(Date.now() - t < 700, 'slow stop');
  n = W.serper.length;
  await sleep(1200);
  assert.equal(W.serper.length, n, 'asked after Stop');
  B.ok('stop', `${Date.now() - t - 1200}ms`);
  // 1b. Stop during the very first view and during the free map
  W.serperDelay = 1500;
  id = await B.start(u);
  await sleep(150);
  await u.post(`/api/searches/${id}/stop`);
  r = await B.wait(id);
  assert.equal(r.status, 'stopped');
  W.serperDelay = 10;
  B.ok('stop during the first step', r.ms + 'ms');
  W.free.nearby = () => new Promise(() => {});
  B.world(3);
  id = await B.start(u, { limit_count: 20 });
  await sleep(500);
  await u.post(`/api/searches/${id}/stop`);
  r = await B.wait(id);
  assert.equal(r.status, 'stopped');
  assert(r.ms < 500);
  W.free.nearby = async () => [];
  B.ok('stop while the free map hangs');

  // 2. The search company is down: nothing at all, or only the look-ups
  B.world(20);
  W.serper404 = /./;
  n = B.used(u);
  id = await B.start(u);
  r = await B.wait(id);
  assert.equal(r.status, 'error');
  assert.equal(B.used(u), n, 'not charged');
  B.ok('everything down');
  W.serper404 = /search/;
  n = B.used(u);
  id = await B.start(u);
  r = await B.wait(id, 70000);
  assert.equal(r.status, 'done');
  assert.equal(r.L.length, 6);
  assert(r.L.every(l => /Look at Google first/.test(l.ai_reasoning) && l.phone));
  assert.equal(B.used(u), n + 1);
  B.ok('look-ups down: goes on with quick checks and says so', `${r.serper_credits} credits, ${r.ms}ms`);
  process.env.DEEPSEEK_API_KEY = 'k';
  n = B.used(u);
  const nai = row(u).ai_searches_used;
  id = await B.start(u, { ai_mode: true });
  r = await B.wait(id, 70000);
  assert.equal(r.status, 'error');
  assert.equal(r.L.length, 0);
  assert.equal(B.used(u), n);
  assert.equal(row(u).ai_searches_used, nai);
  delete process.env.DEEPSEEK_API_KEY;
  B.ok('look-ups down with AI: ends and is given back', r.ms + 'ms');
  W.serper404 = null;

  console.log('server errors', H.errs.slice(0, 5));
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
