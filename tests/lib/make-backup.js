// Started by the restore tests as its own program: fills an app with accounts, searches and leads, and saves its backup.
//   node lib/make-backup.js <folder>     writes <folder>/backup.db and <folder>/info.json (what is in it)
const fs = require('fs'), path = require('path'), { ok, end } = require('./check');
(async () => {
  const out = process.argv[2], { db, mk, signup, owner, days, set, sleep } = await require('./harness')('make-backup');
  const c1 = await signup(), c2 = await signup(), search = { category: 'contractor', location: 'Al Yasmin, Riyadh', country: 'Saudi Arabia', lat: 24.82, lng: 46.64, radius_km: 5, mode: 'efficient' };
  await mk('7.7.7.7').post('/api/auth/guest');
  set(c1, { tier: 'pro', status: 'active', paypal_subscription_id: 'I-1', period_start: days(-5), period_end: days(25), searches_used: 7, searches_used_lifetime: 9, period_cost: 1.25 });
  await owner.post('/api/searches', { ...search, limit_count: 6 });
  const r = await c1.post('/api/searches', { ...search, limit_count: 10 }); ok('customer search ran', r.status === 200, r.text);
  for (let i = 0; i < 200 && db.prepare("select count(*) n from searches where status='running'").get().n; i++) await sleep(50);
  await c2.post('/api/contact', { email: c2.email, name: 'Sam', message: 'Hello there' });
  const lead = db.prepare('select l.id, l.name from leads l join searches s on s.id=l.search_id where s.user_id=?').get(owner.id);
  require('../../lib/samples').saveSample(owner.id, lead, '<html><body>Hi</body></html>');
  await owner.post('/api/outreach/mark', { lead_id: lead.id, state: 'sent' });
  db.prepare("insert into searches (id,category,location,user_id,status) values ('run1','x','y',?,'running')").run(c1.id); // cut off in the middle
  db.prepare("insert into serper_cache (cache_key,path,data,fetched_at) values ('both','/search','old',?)").run(Date.now() - 5e6);
  db.prepare("insert into oauth_grants values ('stolen','c','Old Claude',?,1,1)").run(owner.id);
  const b = await owner.get('/api/owner/backup'); fs.writeFileSync(path.join(out, 'backup.db'), b.buf);
  const n = Object.fromEntries(['users', 'searches', 'leads', 'seen_businesses', 'outreach', 'samples', 'contacts', 'subscriptions', 'serper_cache'].map(t => [t, db.prepare(`select count(*) n from ${t}`).get().n]));
  fs.writeFileSync(path.join(out, 'info.json'), JSON.stringify({ size: b.buf.length, owner: owner.id, c1: { id: c1.id, email: c1.email }, c2: { id: c2.id, email: c2.email }, n }));
  ok('backup came', b.status === 200 && b.buf.slice(0, 15).toString() === 'SQLite format 3', b.status);
  ok('there is something in it', n.leads > 5 && n.samples === 1 && n.outreach === 1, n);
  const s = await owner.get('/api/owner/restore'); ok('last backup known', !!s.json.lastBackup && s.json.undo === null, s.json);
  end();
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
