// The free map: Overture Maps "Places", an open worldwide list of businesses with phone
// numbers, websites and social pages (from Facebook, Foursquare, Microsoft …), renewed every
// month. A few small squares of it are read around the searched spot, straight from the
// public files, so it costs nothing and nothing has to be installed.
//
//   match(biz, where)   what it knows about a business Google listed: { website, phone, email, facebook, instagram, tiktok, chain } or null.
//                       If it knows their website, the paid look-up of that business is not needed at all.
//   nearby({…})         reachable businesses of the searched kind without a website, nearest first.
//
// It is an extra, never a need: when it is slow or gone, both answer "nothing" and searches
// run without it. Switch it off with OPEN_PLACES=off.
//
// The reading happens in a program of its own: Manhattan alone is 45 MB, which would hold up
// everybody else and make the server big for good. It needs up to 190 MB, is closed after a
// few quiet minutes, and if it ever dies the server does not notice.

const { fork } = require('child_process');
const path = require('path');

const QUIET_MS = 3 * 60000;
let reader = null, lastId = 0, quiet = null, offUntil = 0, deaths = 0;
const waiting = new Map(); // id → { answer, timer, from }

const enabled = () => String(process.env.OPEN_PLACES || '').toLowerCase() !== 'off' && Date.now() > offUntil;

function start() {
  // It reads files from the internet, so it gets none of the keys.
  const env = { MALLOC_ARENA_MAX: '2', MALLOC_MMAP_THRESHOLD_: '1000000' }; // big blocks go back to the system at once
  for (const k of ['PATH', 'HTTPS_PROXY', 'NO_PROXY', 'NODE_USE_ENV_PROXY', 'NODE_EXTRA_CA_CERTS', 'NODE_NO_WARNINGS']) if (process.env[k]) env[k] = process.env[k];
  const c = fork(path.join(__dirname, 'open-places-reader.js'), [], { env, execArgv: ['--max-old-space-size=100', '--max-semi-space-size=2', '--expose-gc'] });
  const gone = (why) => {
    if (reader === c) reader = null;
    for (const [id, o] of waiting) if (o.from === c) settle(id, null);
    if (c.closing || c.counted) return;
    c.counted = true;
    console.log(`Free map stopped (${why}). Searches go on without it.`);
    if (++deaths >= 3) { deaths = 0; offUntil = Date.now() + 30 * 60000; }
  };
  c.on('message', ({ id, answer }) => settle(id, answer));
  c.on('error', e => gone(e.message));
  c.on('exit', (code, signal) => gone(signal || code));
  return c;
}
function close() {
  const c = reader; reader = null;
  if (c) { c.closing = true; c.kill(); }
}
// While nobody waits for it, it does not keep a script running.
const hold = (c, on) => { if (!c || !c.channel) return; if (on) { c.ref(); c.channel.ref(); } else { c.unref(); c.channel.unref(); } };
function settle(id, answer) {
  const o = waiting.get(id);
  if (!o) return;
  waiting.delete(id); clearTimeout(o.timer); o.answer(answer);
  if (waiting.size) return;
  hold(reader, false);
  clearTimeout(quiet);
  quiet = setTimeout(close, QUIET_MS); quiet.unref();
}
function ask(what, args, ms) {
  if (!enabled()) return Promise.resolve(null);
  return new Promise(answer => {
    clearTimeout(quiet);
    const id = ++lastId;
    waiting.set(id, { answer, timer: setTimeout(() => settle(id, null), ms) });
    try {
      reader = reader || start();
      waiting.get(id).from = reader;
      hold(reader, true);
      reader.send({ id, what, args }, e => { if (e) settle(id, null); });
    } catch (_) { settle(id, null); }
  });
}
const at = p => p && typeof p.lat === 'number' && typeof p.lng === 'number';

const match = (biz, where) => (at(biz) ? ask('match', [{ name: biz.name, phone: biz.phone, lat: biz.lat, lng: biz.lng }, where], 7000) : Promise.resolve(null));
const nearby = async (o) => (at(o) ? (await ask('nearby', [o], o.alone ? 24000 : 12000)) || [] : []);
const warm = (lat, lng) => { if (at({ lat, lng })) ask('warm', [lat, lng], 9000); };

module.exports = { match, nearby, warm, enabled };
