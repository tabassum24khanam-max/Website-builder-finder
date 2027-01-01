// The shared memory of answers: packed, old plain ones, damaged ones, and how much room it takes on a small disk.
const fs = require('fs');
require('./lib/clean').alone('shared-memory');
const check = require('./lib/check');
let disk = null;
const real = fs.statfsSync;
fs.statfsSync = (...a) => (disk ? { bsize: 4096, blocks: disk.total / 4096, bavail: disk.free / 4096 } : real(...a));
const m = require('../agent/memory.js'),
  { db, storage } = require('../db');
const ok = (good, name) => check.ok(name, good);
const answer = {
  searchParameters: { q: 'avindar riyadh' },
  organic: Array.from({ length: 10 }, (_, i) => ({
    title: 'Avindar Lounge | أفندار لاونج ' + i,
    link: 'https://www.instagram.com/avindar_' + i + '/',
    snippet:
      'Avindar Lounge in Riyadh, Al Malqa. 12.5K Followers, 300 Following, 412 Posts - See Instagram photos and videos. ' +
      'قهوة مختصة '.repeat(4) +
      i,
    position: i + 1,
  })),
};
m.putSerper('/search', { q: 'avindar riyadh', gl: 'sa' }, answer, 1, 'cid:1');
const row = db.prepare('select * from serper_cache').get();
ok(Buffer.isBuffer(row.data), `kept packed: ${JSON.stringify(answer).length} letters take ${row.data.length} bytes`);
const back = m.getSerper('/search', { q: 'something else' }, 'cid:1');
ok(JSON.stringify(back.data) === JSON.stringify(answer) && back.credits === 1, 'comes back the same');
ok(m.knows('/search', 'cid:1') && !m.knows('/search', 'cid:2'), 'knows what is remembered');
db.prepare('insert into serper_cache(cache_key,path,data,fetched_at,credits,hits) values(?,?,?,?,?,0)').run(
  m.keyFor('/maps', { q: 'cafe', ll: '@24.7,46.6,15z' }),
  '/maps',
  JSON.stringify({ places: [{ title: 'قهوة' }] }),
  Date.now(),
  3,
);
ok(m.getSerper('/maps', { q: 'cafe', ll: '@24.7,46.6,15z' }).data.places[0].title === 'قهوة', 'an old plain answer is still read');
db.prepare('insert into serper_cache(cache_key,path,data,fetched_at,credits,hits) values(?,?,?,?,?,0)').run(
  m.keyFor('/maps', { q: 'bad' }),
  '/maps',
  Buffer.from('not packed at all'),
  Date.now(),
  3,
);
ok(m.getSerper('/maps', { q: 'bad' }) === null, 'a damaged one counts as not remembered');
// an older version of the app that reads a packed answer: it must see "nothing", not fail
let old = null;
try {
  old = JSON.parse(row.data);
} catch {
  old = 'nothing';
}
ok(old === 'nothing', 'an older version simply does not find it');
const BASE = Date.now() - 1e6;
const fill = (n, kb) => {
  const i = db.prepare('insert into serper_cache(cache_key,path,data,fetched_at,credits,hits) values(?,?,randomblob(?),?,1,0)');
  db.transaction(() => {
    for (let k = 0; k < n; k++) i.run('x' + Math.random(), '/search', kb * 1000, BASE + k);
  })();
};
const size = () => db.prepare('select coalesce(sum(octet_length(data)),0) s from serper_cache').get().s / 1e6,
  count = () => db.prepare('select count(*) n from serper_cache').get().n;
disk = { total: 500e6, free: 400e6 };
fill(1400, 100);
let a = size();
m.purge();
ok(a > 139 && size() > 95 && size() <= 125, `0.5 GB disk: ${a.toFixed(0)} MB → ${size().toFixed(0)} MB (a quarter of the disk at most)`);
const oldest = db.prepare("select min(fetched_at) t from serper_cache where cache_key like 'x%'").get().t;
ok(oldest > BASE + 300, 'the oldest went first');
let s = storage();
ok(s.totalMb === 500 && s.freeMb > 400 + 30, `its room is free again: ${JSON.stringify(s)}`);
a = size();
m.purge();
ok(size() === a, 'nothing more goes the next time');
disk = { total: 500e6, free: 10e6 };
db.exec('vacuum');
a = size();
m.purge();
s = storage();
ok(size() < a && s.freeMb >= 60, `nearly full disk: ${a.toFixed(0)} MB → ${size().toFixed(0)} MB, ${s.freeMb} MB free`);
a = size();
m.purge();
m.purge();
ok(size() === a, 'and not more than needed');
disk = { total: 5000e6, free: 4000e6 };
fill(1300, 100);
a = size();
m.purge();
ok((size() <= 200 && size() === a) || size() <= 200, `5 GB disk: ${a.toFixed(0)} → ${size().toFixed(0)} MB`);
process.env.MEMORY_MAX_MB = '50';
m.purge();
ok(size() <= 50, `MEMORY_MAX_MB=50: ${size().toFixed(0)} MB`);
const t = Date.now();
for (let i = 0; i < 300; i++) m.putSerper('/search', { q: 't' + i }, answer, 1, 't:' + i);
const t1 = Date.now() - t,
  t2 = Date.now();
for (let i = 0; i < 300; i++) m.getSerper('/search', { q: 't' + i }, 't:' + i);
console.log(`       300 answers kept in ${t1} ms, read in ${Date.now() - t2} ms`);
db.close();
check.end();
