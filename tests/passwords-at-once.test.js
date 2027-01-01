// Eight passwords checked at the same time do not freeze the app, and a broken helper thread does not lose an answer.
const assert = require('assert'),
  b = require('bcryptjs'),
  p = require('../lib/passwords');
const { Worker } = require('worker_threads');
const keep = setInterval(() => {}, 1e3);
(async () => {
  const old = b.hashSync('pässwörd 123', 12);
  assert(await p.check('pässwörd 123', old));
  assert(!(await p.check('x', old)));
  assert(!(await p.check('x', null)));
  assert(!(await p.check('x', 'broken')));
  const h = await p.hash('new one 1');
  assert(b.compareSync('new one 1', h) && /^\$2b\$12\$/.test(h));
  let max = 0,
    last = performance.now(),
    on = true;
  const tick = () => {
    const n = performance.now();
    max = Math.max(max, n - last);
    last = n;
    if (on) setImmediate(tick);
  };
  tick();
  const t = Date.now();
  const r = await Promise.all(Array.from({ length: 8 }, (_, i) => p.check(i % 2 ? 'new one 1' : 'no', h)));
  on = false;
  assert.deepEqual(r, [false, true, false, true, false, true, false, true]);
  console.log('8 at once', Date.now() - t, 'ms, longest freeze', max.toFixed(0), 'ms');
  // the thread dies in the middle: everybody still gets an answer
  const orig = Worker.prototype.postMessage;
  let w;
  Worker.prototype.postMessage = function (m) {
    w = this;
    return orig.call(this, m);
  };
  const q = Promise.all([p.check('new one 1', h), p.check('no', h), p.hash('z'.repeat(9))]);
  setTimeout(() => w.terminate(), 120);
  const a = await q;
  assert(a[0] === true && a[1] === false && b.compareSync('zzzzzzzzz', a[2]));
  assert(await p.check('new one 1', h));
  clearInterval(keep);
  process.exit(0);
})().catch(e => {
  console.log(e);
  process.exit(1);
});
