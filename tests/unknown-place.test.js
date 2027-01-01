// A place no map knows: said in plain words and not counted. A map service that is down is something else.
(async () => {
  const H = await require('./lib/harness')('unknown-place', { SCRAPE_DELAY_MS: '0' }), { W, owner, signup, row, sleep, db } = H;
  const { ok, end } = require('./lib/check'), WS = require('ws');
  let map = async () => ({ ok: true, status: 200, json: async () => [] }); // asked, and has nothing
  W.fetch = async u => (/nominatim/.test(u) ? map(u) : null);
  const search = async (u, body) => {
    const seen = [], cookie = Object.entries(u.jar).map(([k, v]) => k + '=' + v).join('; ');
    const w = new WS(`ws://localhost:${H.port}`, { headers: { cookie } });
    await new Promise((good, bad) => { w.on('open', good); w.on('error', bad); });
    w.on('message', m => seen.push(JSON.parse(m)));
    const r = await u.post('/api/searches', { category: 'Barber Shops', location: 'Xyzzyburg', country: 'Saudi Arabia', radius_km: 5, count: 3, ...body });
    for (let i = 0; i < 400 && !seen.some(e => /^search_(complete|error|stopped)$/.test(e.type)); i++) await sleep(25);
    w.close(); await sleep(50);
    return { status: r.status, end: seen.find(e => /^search_(complete|error|stopped)$/.test(e.type)) || {}, log: seen.filter(e => e.type === 'agent_log').map(e => e.message), row: db.prepare('select * from searches where id=?').get(r.json.search.id) };
  };

  let r = await search(owner, { mode: 'free' });
  ok('the owner, Free style: ' + r.end.error, r.end.type === 'search_error' && /^No map knows this place\./.test(r.end.error) && r.end.plain === true, r.end);
  ok('the log says the same, nothing about a crash', r.log.some(x => /No map knows this place/.test(x)) && !r.log.some(x => /Fatal|geocode "/i.test(x)), r.log);
  ok('no credit used', !W.serper.length, W.serper.length);
  const asked = W.fetches.filter(u => /nominatim/.test(u)).map(u => new URL(u).searchParams.get('q'));
  ok('the country alone is never searched', asked.length > 0 && !asked.slice(-2).includes('Saudi Arabia'), asked);

  const c = await signup(); W.serper404 = /./; // Google is down too
  r = await search(c, {});
  ok('a customer: ' + r.end.error, /^No map knows this place\. .*This search was not counted\.$/.test(r.end.error), r.end);
  ok('not counted', row(c).searches_used === 0, row(c).searches_used);

  map = async () => { throw new Error('connect ETIMEDOUT'); };
  r = await search(c, { location: 'Otherburg' });
  ok('the maps are down: ' + r.end.error, /^Something went wrong on our side\./.test(r.end.error) && /not counted\.$/.test(r.end.error), r.end);
  ok('not counted either', row(c).searches_used === 0, row(c).searches_used);

  W.serper404 = null; map = async () => ({ ok: true, status: 200, json: async () => [] });
  r = await search(c, { location: 'Smallplace' });
  ok('Google knows it, the map does not: it works', r.end.type === 'search_complete' && r.row.status === 'done', r.end);
  ok('no errors in the server', !H.errs.length, H.errs);
  end();
})().catch(e => { console.log('FAIL', e.stack.slice(0, 900)); process.exit(1); });
