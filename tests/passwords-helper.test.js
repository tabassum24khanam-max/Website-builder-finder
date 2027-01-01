// The password helper thread: right and wrong ones, many at once, ends when quiet, starts again, survives a crash.
const fs = require('fs'),
  path = require('path'),
  lib = path.join(__dirname, '..', 'lib');
// a copy that ends after 0.4 seconds of quiet instead of a minute
const src = fs.readFileSync(path.join(lib, 'passwords.js'), 'utf8').replace('60000', '400'),
  f = path.join(lib, `.test-passwords-${process.pid}.js`);
fs.writeFileSync(f, src);
process.on('exit', () => fs.rmSync(f, { force: true }));
const check = require('./lib/check');
if (!fs.existsSync('/proc/self/status')) require('./lib/clean').leaveOut('needs Linux (it counts threads)');
const ok = (good, name) => check.ok(name, good),
  rss = () => Math.round(+fs.readFileSync('/proc/self/status', 'utf8').match(/VmRSS:\s+(\d+)/)[1] / 1024),
  sleep = ms => new Promise(r => setTimeout(r, ms)),
  threads = () => +fs.readFileSync('/proc/self/status', 'utf8').match(/Threads:\s+(\d+)/)[1];
const keep = setInterval(() => {}, 1000);
const wt = require('worker_threads');
let last = null,
  made = 0;
const W = wt.Worker;
wt.Worker = class extends W {
  constructor(...a) {
    super(...a);
    last = this;
    made++;
  }
};
const p = require(f);
(async () => {
  const t0 = threads();
  const h = await p.hash('testpassword123');
  ok(
    (await p.check('testpassword123', h)) && !(await p.check('wrong', h)) && !(await p.check('x', 'not a hash')),
    'right, wrong and nonsense',
  );
  const on = rss(),
    t1 = threads();
  await sleep(900);
  ok(threads() < t1, `ends when quiet (threads ${t1} → ${threads()}, memory ${on} → ${rss()} MB)`);
  ok((await p.check('testpassword123', h)) && made === 2, 'starts again when needed');
  const many = await Promise.all(Array.from({ length: 6 }, (_, i) => p.check(i % 2 ? 'testpassword123' : 'no', h)));
  ok(many.join() === 'false,true,false,true,false,true', 'six at once');
  await sleep(200);
  const late = await p.check('testpassword123', h);
  ok(late, 'asked again while it was about to end');
  const q = p.check('testpassword123', h);
  await sleep(30);
  last.terminate();
  ok((await q) === true, 'the thread breaks in the middle: still answered');
  ok(await p.check('testpassword123', h), 'and goes on afterwards');
  clearInterval(keep);
  await sleep(900);
  check.end();
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
