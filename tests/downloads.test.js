// The Excel and PDF files: what is in them, and that empty columns are left out.
(async () => {
  const H = await require('./lib/harness')('downloads'),
    { db } = H;
  const { ok, end } = require('./lib/check');
  const X = require('exceljs');
  const cols = t => db.prepare(`select name from pragma_table_info('${t}')`).pluck().all();
  const put = (t, o) => {
    const c = cols(t),
      k = Object.keys(o).filter(x => c.includes(x));
    db.prepare(`insert into ${t}(${k.join()}) values(${k.map(x => '@' + x).join()})`).run(Object.fromEntries(k.map(x => [x, o[x]])));
  };
  const u = await H.signup();
  const base = {
    country: 'Saudi Arabia',
    status: 'done',
    limit_count: 20,
    radius_km: 5,
    mode: 'efficient',
    created_at: '2026-12-31 20:15:00',
  };
  put('searches', { id: 'plain', user_id: u.id, category: 'Barber', location: 'Riyadh', ...base });
  put('searches', { id: 'full', user_id: u.id, category: 'Cafe', location: 'Riyadh', ...base });
  const lead = (id, s, o) =>
    put('leads', {
      id,
      search_id: s,
      name: 'Shop ' + id,
      city: 'Riyadh',
      category: 'Barber',
      phone: '+966551001001',
      ai_score: 7,
      marketing_score: 3,
      website_status: 'none',
      status: 'new',
      scraped_at: '2026-12-31 20:16:00',
      ai_reasoning: 'No website found.',
      ...o,
    });
  lead('a', 'plain', {});
  lead('b', 'plain', { instagram_handle: 'shopb' });
  lead('c', 'full', { possible_website: 'https://shopc.example' });
  lead('d', 'full', {
    owner_phone: '+966551001002',
    tiktok_handle: 'shopd',
    tiktok_url: 'https://www.tiktok.com/@shopd',
    linkedin_company_url: 'https://linkedin.com/company/d',
    instagram_handle: 'shopd',
    instagram_followers: 120,
  });
  lead('e', 'full', { name: '=1+1', website: 'https://shope.example', website_status: 'bad', possible_website: 'https://other.example' });
  lead('ar', 'full', { name: 'صالون الأناقة', notes: 'x'.repeat(40000).slice(0, 32000) });
  const read = async id => {
    const r = await u.get(`/api/export/${id}/excel?tz=Asia/Riyadh`);
    const wb = new X.Workbook();
    await wb.xlsx.load(r.buf);
    const ws = wb.getWorksheet('Leads');
    const rows = [];
    ws.eachRow(x => rows.push(x.values.slice(1).map(v => (v === undefined ? null : v))));
    return { r, ws, head: rows[0], rows: rows.slice(1) };
  };
  const p = await read('plain');
  ok('plain: answer', p.r.status === 200, p.r.status);
  ok('plain: no empty columns', !p.head.some(h => /Owner|May Be|TikTok|LinkedIn|Followers|Posts|Last/.test(h)), p.head);
  ok(
    'plain: the normal ones are there',
    [
      'Business Name',
      'Category',
      'City',
      'Address',
      'Phone',
      'Website',
      'Website Status',
      'Rating',
      'Reviews',
      'Score',
      'Marketing Score',
      'Why',
      'Email',
      'Instagram',
      'Outreach Message',
      'Status',
      'Notes',
      'Found On',
    ].every(h => p.head.includes(h)),
    p.head,
  );
  ok('plain: two businesses', p.rows.length === 2, p.rows.length);
  ok(
    'plain: time by their clock',
    p.rows.every(r => /31 Dec 2026, 23:16/.test(r.join('|'))),
    p.rows[0],
  );
  ok(
    'plain: filter reaches the last column',
    /^A1:R1$/.test(
      p.ws.autoFilter && (typeof p.ws.autoFilter === 'string' ? p.ws.autoFilter : p.ws.autoFilter.from + ':' + p.ws.autoFilter.to),
    ),
    p.ws.autoFilter,
  );
  const f = await read('full'),
    at = h => f.head.indexOf(h),
    row = n => f.rows.find(r => r[0] === n);
  ok(
    'full: extra columns',
    ['Owner Phone', 'May Be Their Website (look first)', 'TikTok', 'TikTok URL', 'LinkedIn', 'IG Followers'].every(h => at(h) >= 0),
    f.head,
  );
  ok('full: columns nobody has are out', at('Owner LinkedIn') < 0 && at('IG Last Post') < 0 && at('Owner') < 0, f.head);
  ok(
    'full: possible website in its column',
    row('Shop c')[at('May Be Their Website (look first)')] === 'https://shopc.example',
    row('Shop c'),
  );
  ok('full: owner phone in its column', row('Shop d')[at('Owner Phone')] === '+966551001002');
  ok(
    'full: score coloured',
    JSON.stringify(f.ws.getRow(2).getCell(at('Score') + 1).fill).includes('FFf0a500'),
    f.ws.getRow(2).getCell(at('Score') + 1).fill,
  );
  ok(
    'full: a name that looks like a formula stays text',
    !!row('=1+1'),
    f.rows.map(r => r[0]),
  );
  ok('full: Arabic', !!row('صالون الأناقة'));
  const all = await read('all');
  ok('all: everything in one file', all.rows.length === 6, all.rows.length);
  const none = await (async () => {
    put('searches', { id: 'none', user_id: u.id, category: 'Gym', location: 'Riyadh', ...base });
    return read('none');
  })();
  ok('empty: only the headings', none.r.status === 200 && none.rows.length === 0 && none.head.length === 18, none.head);
  const other = await H.signup();
  ok(
    'somebody else cannot download it',
    (await other.get('/api/export/full/excel')).status === 404 && (await other.get('/api/export/full/pdf')).status === 404,
  );
  const pdf = await u.get('/api/export/full/pdf?tz=Asia/Riyadh');
  ok('PDF', pdf.status === 200 && pdf.buf.slice(0, 4).toString() === '%PDF');
  console.log('server errors', H.errs.slice(0, 3));
  end();
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 900));
  process.exit(1);
});
