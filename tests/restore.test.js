// Restore backup: who may, wrong files, what comes back, undo, backups of older versions.
const fs = require('fs'),
  path = require('path'),
  Database = require('better-sqlite3');
const { ok, end } = require('./lib/check'),
  { dataFolder } = require('./lib/clean');
(async () => {
  const S = dataFolder('restore-files'),
    F = S + '/backup.db',
    I = S + '/info.json';
  console.log(
    require('child_process')
      .execFileSync(process.execPath, [path.join(__dirname, 'lib/make-backup.js'), S])
      .toString()
      .trimEnd(),
  );
  const info = JSON.parse(fs.readFileSync(I));
  const srv = await require('./lib/harness')('restore'),
    { db, mk, signup, owner, D, errs } = srv;
  const n = t => db.prepare(`select count(*) n from ${t}`).get().n;
  const up = (buf, who = owner, h = {}) =>
    who('POST', '/api/owner/restore', Buffer.isBuffer(buf) ? buf : Buffer.from(buf), { 'content-type': 'application/octet-stream', ...h });
  const fresh = await signup('8.1.1.1');
  const ownerId0 = owner.id;
  db.prepare("insert into serper_cache (cache_key,path,data,fetched_at) values ('both','/search','new',?),('mine','/search','x',?)").run(
    Date.now(),
    Date.now(),
  );
  db.prepare("insert into oauth_grants values ('mine','c','My Claude',?,1,1)").run(owner.id);
  const before = JSON.stringify([n('users'), n('searches'), n('leads')]);
  // who may
  ok('a customer may not', (await up('x', fresh)).status === 403);
  ok('a stranger may not', (await up('x', mk('8.8.8.8'))).status === 403);
  ok(
    'a customer may not finish it',
    (await fresh.post('/api/owner/restore/abc')).status === 403 &&
      (await fresh.post('/api/owner/restore/undo')).status === 403 &&
      (await fresh.get('/api/owner/restore')).status === 403,
  );
  // wrong files
  let r = await up('hello this is a text');
  ok('text file refused', r.status === 400 && /not a LeadHunter backup/.test(r.json.error), r.text);
  r = await up('');
  ok('empty file refused', r.status === 400 && /not a LeadHunter/.test(r.json.error), r.text);
  const good = fs.readFileSync(F);
  r = await up(good.subarray(0, Math.floor(good.length * 0.6)));
  ok('half a file refused', r.status === 400 && /damaged/.test(r.json.error), r.text);
  const broken = Buffer.from(good);
  broken.fill(0x5a, 4096 * 3, 4096 * 9);
  r = await up(broken);
  ok('damaged file refused', r.status === 400 && /damaged/.test(r.json.error), r.text);
  const o = S + '/rest-other.db';
  fs.rmSync(o, { force: true });
  const od = new Database(o);
  od.exec('create table recipes (id int); insert into recipes values (1)');
  od.close();
  r = await up(fs.readFileSync(o));
  ok('a database of another app refused', r.status === 400 && /not a LeadHunter/.test(r.json.error), r.text);
  r = await owner('POST', '/api/owner/restore', { a: 1 });
  ok('JSON refused', r.status === 400, r.text);
  r = await owner.post('/api/owner/restore/0123');
  ok('unknown id', r.status === 404 && /choose it again/.test(r.json.error), r.text);
  r = await owner.post('/api/owner/restore/undo');
  ok('nothing to undo', r.status === 404, r.text);
  ok('nothing changed by all that', JSON.stringify([n('users'), n('searches'), n('leads')]) === before);
  ok(
    'no files left behind',
    fs.readdirSync(require('os').tmpdir()).filter(f => /^leadhunter-restore/.test(f)).length === 0,
    fs.readdirSync(require('os').tmpdir()).filter(f => /^leadhunter-restore/.test(f)),
  );
  // look
  r = await up(good);
  ok(
    'looked at',
    r.status === 200 &&
      r.json.backup.accounts === 3 &&
      r.json.backup.leads === info.n.leads &&
      r.json.now.accounts === 2 &&
      r.json.now.leads === 0 &&
      !!r.json.backup.newest,
    r.text,
  );
  const id = r.json.id;
  ok('still nothing changed', JSON.stringify([n('users'), n('searches'), n('leads')]) === before);
  // running search
  db.prepare("insert into searches (id,category,location,user_id,status) values ('now1','x','y',?,'running')").run(fresh.id);
  r = await owner.post('/api/owner/restore/' + id);
  ok('not while a search runs', r.status === 409 && /running/.test(r.json.error), r.text);
  db.prepare("delete from searches where id='now1'").run();
  // two clicks
  const both = await Promise.all([owner.post('/api/owner/restore/' + id), owner.post('/api/owner/restore/' + id)]);
  ok(
    'two clicks: one works',
    both
      .map(x => x.status)
      .sort()
      .join() === '200,409' ||
      both
        .map(x => x.status)
        .sort()
        .join() === '200,404',
    both.map(x => x.text),
  );
  r = both.find(x => x.status === 200);
  ok('says what is there now', r.json.accounts === 3 && r.json.leads === info.n.leads && r.json.ownerWasThere === true, r.text);
  for (const t of ['users', 'searches', 'leads', 'seen_businesses', 'outreach', 'samples', 'contacts'])
    ok(t + ' all back', n(t) === info.n[t], [n(t), info.n[t]]);
  const me = await owner.get('/api/auth/me');
  ok(
    'owner still logged in, as the old account',
    me.status === 200 && me.json.user.id === info.owner && me.json.user.isOwner,
    me.text.slice(0, 300),
  );
  const all = await owner.get('/api/leads');
  ok('owner sees the old leads', all.json.length > 0, all.text.slice(0, 200));
  ok(
    'password of now works',
    (await mk('3.3.3.1').post('/api/auth/login', { email: 'owner@example.com', password: 'testpassword123' })).status === 200,
  );
  const c = mk('3.3.3.2');
  ok(
    'old customer logs in with their password',
    (await c.post('/api/auth/login', { email: info.c1.email, password: 'testpassword123' })).status === 200,
  );
  const cs = await c.get('/api/auth/me');
  ok('their plan is there', cs.json.subscription?.tier === 'pro' || cs.json.user.tier === 'pro', cs.text.slice(0, 400));
  const sub = db.prepare('select * from subscriptions where user_id=?').get(info.c1.id);
  ok(
    'the search cut off in the backup was given back',
    sub.searches_used === 7 && db.prepare("select status from searches where id='run1'").get().status === 'error',
    sub,
  );
  ok('customer of the new app is gone, logged out', (await fresh.get('/api/searches')).status === 401, 0);
  ok(
    'newer answer kept, others added',
    db.prepare("select data from serper_cache where cache_key='both'").get().data === 'new' &&
      !!db.prepare("select 1 from serper_cache where cache_key='mine'").get() &&
      n('serper_cache') >= info.n.serper_cache,
    n('serper_cache'),
  );
  ok(
    'Claude connection of now belongs to them, an old one did not come back',
    db.prepare("select user_id from oauth_grants where id='mine'").get().user_id === info.owner &&
      !db.prepare("select 1 from oauth_grants where id='stolen'").get(),
  );
  ok(
    'no broken links',
    db.pragma('foreign_key_check').length === 0 &&
      db.pragma('foreign_keys', { simple: true }) === 1 &&
      db.pragma('integrity_check', { simple: true }) === 'ok',
  );
  ok(
    'written down',
    /restore/.test((await owner.get('/api/owner/audit')).json[0].action),
    (await owner.get('/api/owner/audit')).json.slice(0, 2),
  );
  ok('sample site back', (await mk('4.4.4.4').get('/s/' + db.prepare('select slug from samples').get().slug)).status === 200);
  ok('wal is small again', fs.statSync(D + '/leadhunter.db-wal').size < 200000, fs.statSync(D + '/leadhunter.db-wal').size);
  ok('files', !fs.readdirSync(D).some(f => /\.new|-restore.db-/.test(f)), fs.readdirSync(D));
  // a search works afterwards
  const s = await owner.post('/api/searches', {
    category: 'contractor',
    location: 'Al Yasmin, Riyadh',
    country: 'Saudi Arabia',
    lat: 24.82,
    lng: 46.64,
    limit_count: 6,
    radius_km: 5,
    mode: 'efficient',
  });
  for (let i = 0; i < 200 && db.prepare("select count(*) n from searches where status='running'").get().n; i++)
    await new Promise(r => setTimeout(r, 50));
  ok('a new search works', s.status === 200 || s.status === 201, s.text.slice(0, 200));
  // undo
  r = await owner.get('/api/owner/restore');
  ok('undo offered', !!r.json.undo && r.json.undo.until > Date.now() + 6 * 864e5, r.text);
  r = await owner.post('/api/owner/restore/undo');
  ok('undone', r.status === 200 && r.json.accounts === 2 && r.json.leads === 0, r.text);
  ok('owner still logged in as the new one', (await owner.get('/api/auth/me')).json.user.id === ownerId0);
  ok(
    'the new customer is back and can log in',
    (await fresh.post('/api/auth/login', { email: fresh.email, password: 'testpassword123' })).status === 200 &&
      (await fresh.get('/api/searches')).status === 200,
  );
  r = await owner.post('/api/owner/restore/undo');
  ok(
    'undo can be undone',
    r.status === 200 && r.json.leads >= info.n.leads && (await owner.get('/api/auth/me')).json.user.id === info.owner,
    r.text,
  );
  // a backup without the owner, and one from an old version
  const oldf = S + '/rest-old.db';
  fs.writeFileSync(oldf, good);
  let x = new Database(oldf);
  x.pragma('journal_mode=DELETE');
  x.pragma('foreign_keys=OFF');
  x.prepare("update users set email='someone@example.com' where email='owner@example.com'").run();
  x.exec(
    'drop table outreach;drop table samples;drop table area_cache;alter table leads drop column phone_source;alter table searches drop column mode;',
  );
  x.close();
  r = await up(fs.readFileSync(oldf));
  ok('old version looked at', r.status === 200 && r.json.backup.accounts === 3, r.text);
  r = await owner.post('/api/owner/restore/' + r.json.id);
  ok('old version restored, owner added', r.status === 200 && r.json.ownerWasThere === false && r.json.accounts === 4, r.text);
  ok(
    'owner still in',
    (await owner.get('/api/auth/me')).json.user.isOwner === true && (await owner.get('/api/owner/stats')).status === 200,
  );
  ok('no broken links 2', db.pragma('foreign_key_check').length === 0);
  // the kept copy goes after a week
  fs.utimesSync(D + '/before-restore.db', new Date(Date.now() - 8 * 864e5), new Date(Date.now() - 8 * 864e5));
  r = await owner.get('/api/owner/restore');
  ok('kept copy gone after a week', r.json.undo === null && !fs.existsSync(D + '/before-restore.db'), r.text);
  // too big
  r = await new Promise(res => {
    const q = require('http').request(
      {
        port: srv.port,
        method: 'POST',
        path: '/api/owner/restore',
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': 500e6,
          cookie: Object.entries(owner.jar)
            .map(([k, v]) => k + '=' + v)
            .join('; '),
        },
      },
      y => {
        let t = '';
        y.on('data', d => (t += d));
        y.on('end', () => {
          res({ status: y.statusCode, text: t });
          q.destroy();
        });
      },
    );
    q.on('error', e => res({ status: 0, text: e.message }));
    q.write('x');
  });
  ok('too big refused at once', r.status === 413, r);
  ok('no errors logged', errs.length === 0, errs.slice(0, 3));
  end();
})().catch(e => {
  console.log('FAIL crashed', e.stack);
  process.exit(1);
});
