// Names, notes and links with code in them, everywhere the app shows them: nothing runs, nothing breaks.
(async () => {
  const H = await require('./lib/harness')('screens-nasty-text'),
    { W, db, sleep } = H,
    P = await require('./lib/browser')(H.port);
  const { ok, end } = require('./lib/check');
  const cols = t => db.prepare(`select name from pragma_table_info('${t}')`).pluck().all(),
    put = (t, o) => {
      const c = cols(t),
        k = Object.keys(o).filter(x => c.includes(x));
      db.prepare(`insert into ${t}(${k.join()}) values(${k.map(x => '@' + x).join()})`).run(Object.fromEntries(k.map(x => [x, o[x]])));
    };
  const E = n =>
    `x${n}"><img src=x onerror="window.__evil=(window.__evil||[]).concat('${n}')"><script>window.__evil=['s${n}']</script>'-alert(1)-'\`\${alert(1)}`;
  const J = n => `javascript:window.__evil=['j${n}']`;
  const fill = (uid, sid) => {
    put('searches', {
      id: sid,
      user_id: uid,
      category: E('cat'),
      location: E('loc'),
      country: E('cty'),
      status: 'done',
      leads_found: 3,
      limit_count: 20,
      radius_km: 5,
      mode: 'efficient',
      created_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    });
    for (let i = 0; i < 3; i++)
      put('leads', {
        id: `${sid}-${i}`,
        search_id: sid,
        name: E('name'),
        phone: i ? '+96655100100' + i : E('phone'),
        city: E('city'),
        address: E('addr'),
        category: E('lcat'),
        ai_score: 9,
        marketing_score: 4,
        rating: i ? 4.5 : E('rat'),
        review_count: i ? 12 : E('rev'),
        website: i === 1 ? J('web') : null,
        website_status: i ? 'none' : E('ws'),
        possible_website: i === 2 ? J('maybe') : i === 0 ? 'https://x.com/"><img src=x onerror=window.__evil=1>' : null,
        instagram_handle: E('ig'),
        instagram_url: J('ig'),
        instagram_followers: 5,
        tiktok_handle: E('tt'),
        tiktok_url: J('tt'),
        email: E('mail'),
        linkedin_company_url: J('li'),
        linkedin_owner_name: E('own'),
        linkedin_owner_url: J('lo'),
        owner_phone: E('op'),
        maps_url: J('map'),
        photo_url: J('photo'),
        ai_reasoning: E('why'),
        outreach_message: E('msg'),
        notes: E('note'),
        lat: 24.8,
        lng: 46.6,
        status: i ? 'new' : E('st'),
      });
  };
  const u = await H.signup();
  H.set(u, { tier: 'pro', status: 'active', period_end: H.days(9), paypal_subscription_id: 'I-E' });
  W.subs.set('I-E', { id: 'I-E', status: 'ACTIVE', plan_id: 'P-P', billing_info: { next_billing_time: H.days(9) } });
  fill(u.id, 'e1');
  const oid = db.prepare("select id from users where email='owner@example.com'").pluck().get();
  fill(oid, 'e2');
  put('contacts', { id: 'c1', email: E('cm'), name: E('cn'), message: E('ct') });
  put('admin_actions', { action: E('aa'), target_user_id: 'x', target_email: E('ae'), detail: E('ad') });
  db.prepare('insert into users(id,email,password_hash) values(?,?,?)').run('evil-user', E('ue'), 'x');
  put('subscriptions', { id: 'evil-sub', user_id: 'evil-user', tier: 'free', status: E('ust') });
  const evil = async (p, n) => {
    await sleep(250);
    const e = await p.evaluate(() => {
      const js = [...document.querySelectorAll('a[href],img[src],iframe[src]')]
        .map(a => a.getAttribute('href') || a.getAttribute('src'))
        .filter(h => /^\s*javascript:/i.test(h));
      return { ran: window.__evil || null, js, tags: document.querySelectorAll('img[src="x"]').length };
    });
    ok(n, !e.ran && !e.js.length && !e.tags, e);
  };
  for (const [who, mail, sid] of [
    ['customer', u.email, 'e1'],
    ['owner', 'owner@example.com', 'e2'],
  ]) {
    const p = await P.open({ w: who === 'owner' ? 1366 : 390, h: 800 });
    await p.login(mail);
    await sleep(600);
    await evil(p, who + ' first page');
    for (const t of ['all-leads', 'history', 'analytics', ...(who === 'owner' ? ['start', 'messages', 'owner'] : [])]) {
      await p.evaluate(t => navigateTo(t), t);
      await sleep(500);
      await evil(p, who + ' ' + t);
    }
    for (const i of [0, 1, 2]) {
      await p.evaluate(x => openLeadModal(x), sid + '-' + i);
      await evil(p, who + ' details ' + i);
      await p.evaluate(() => closeLeadModal());
    }
    await p.evaluate(x => openHistoryModal(x), sid);
    await evil(p, who + ' one search');
    await p.evaluate(() => closeHistoryModal());
    await p.evaluate(x => {
      deleteLead(x);
    }, sid + '-0');
    await evil(p, who + ' question');
    await p.keyboard.press('Escape');
    await p.evaluate(x => {
      document.body.appendChild(buildLeadCard(state.allLeads.find(l => l.id === x)));
    }, sid + '-2');
    await p.evaluate(x => {
      document.body.appendChild(buildLeadCard(state.allLeads.find(l => l.id === x)));
    }, sid + '-0');
    await evil(p, who + ' card');
    await p.evaluate(() => navigateTo('all-leads'));
    await p.evaluate(() => {
      const b = [...document.querySelectorAll('#page-all-leads button')].find(x => /Map/.test(x.textContent));
      if (b) b.click();
    });
    await sleep(700);
    await evil(p, who + ' leads on the map');
    if (who === 'owner') {
      await p.evaluate(() => {
        openOwnerUser('evil-user');
      });
      await evil(p, 'owner: a customer');
      await p.evaluate(() => closeOwnerUser());
    }
    await p.cx.close();
  }
  const x = await u.get('/api/export/e1/excel');
  ok('Excel is made', x.status === 200 && x.buf.slice(0, 2).toString() === 'PK');
  const y = await u.get('/api/export/e1/pdf');
  ok('PDF is made', y.status === 200 && y.buf.slice(0, 4).toString() === '%PDF');
  console.log(
    'page errors',
    [...new Set(P.errs)].slice(0, 5),
    'server errors',
    H.errs.slice(0, 3),
    'outside',
    [...new Set(P.outside)].slice(0, 4),
  );
  await P.close();
  ok('no errors in the page', !P.errs.length, P.errs);
  end();
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 900));
  process.exit(1);
});
