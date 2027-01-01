// The app's own question window: every place that asks before it does something, yes, no, Escape, phone and laptop.
(async () => {
  const H = await require('./lib/harness')('screens-questions'),
    { W, db, owner, sleep } = H,
    P = await require('./lib/browser')(H.port);
  const { ok, end } = require('./lib/check');
  const lead = (uid, sid, n) => {
    for (let i = 0; i < n; i++)
      db.prepare('insert into leads(id,search_id,business_name,phone,city,category,ai_score) values(?,?,?,?,?,?,?)').run(
        sid + '-l' + i,
        sid,
        'Shop ' + i + ' of ' + sid,
        '+96655100000' + i,
        'Riyadh',
        'Barber Shops',
        8,
      );
  };
  const cols = db.prepare("select name from pragma_table_info('leads')").pluck().all(),
    sc = db.prepare("select name from pragma_table_info('searches')").pluck().all();
  const search = (uid, id, n) => {
    const o = {
      id,
      user_id: uid,
      category: 'Barber Shops',
      location: 'Riyadh',
      status: 'done',
      leads_found: n,
      limit_count: 20,
      radius_km: 5,
      created_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    };
    const k = Object.keys(o).filter(c => sc.includes(c));
    db.prepare(`insert into searches(${k.join()}) values(${k.map(c => '@' + c).join()})`).run(Object.fromEntries(k.map(c => [c, o[c]])));
    for (let i = 0; i < n; i++) {
      const l = {
        id: `${id}-l${i}`,
        search_id: id,
        user_id: uid,
        name: `Shop ${i} of ${id}`,
        phone: '+96655100000' + i,
        city: 'Riyadh',
        category: 'Barber Shops',
        ai_score: 8,
      };
      const q = Object.keys(l).filter(c => cols.includes(c));
      db.prepare(`insert into leads(${q.join()}) values(${q.map(c => '@' + c).join()})`).run(Object.fromEntries(q.map(c => [c, l[c]])));
    }
  };
  for (const [k, o] of [
    ['laptop', { w: 1366, h: 768 }],
    ['phone', { w: 390, h: 800 }],
  ]) {
    const u = await H.signup();
    search(u.id, 's-' + k + '1', 3);
    search(u.id, 's-' + k + '2', 1);
    const p = await P.open(o);
    await p.login(u.email);
    await p.waitForSelector('#page-new-search', { state: 'visible' });
    const open = () => p.evaluate(() => document.getElementById('ask-box').classList.contains('open')),
      n = () => db.prepare('select count(*) n from leads where search_id=?').get('s-' + k + '1').n;
    await p.evaluate(() => navigateTo('all-leads'));
    await p.waitForFunction(() => /Shop 0/.test(document.getElementById('page-all-leads').innerText));
    const del = p.locator('#page-all-leads button.btn-red:visible').first();
    await del.click();
    ok(k + ' lead: asks', await open());
    await sleep(250);
    await p.screenshot({ path: `${H.D}/ask-${k}-lead.png` });
    const box = await p.locator('#ask-box .modal').boundingBox();
    ok(k + ' box fits the screen', box.x >= 0 && box.y >= 0 && box.x + box.width <= o.w && box.y + box.height <= o.h, box);
    ok(k + ' the safe button is ready', (await p.evaluate(() => document.activeElement.id)) === 'ask-no');
    await p.keyboard.press('Escape');
    ok(k + ' Escape: nothing is deleted', !(await open()) && n() === 3, n());
    await del.click();
    await p.click('#ask-no');
    ok(k + ' Cancel: nothing is deleted', !(await open()) && n() === 3);
    await del.click();
    await p.mouse.click(5, 5);
    ok(k + ' tap beside it: nothing is deleted', !(await open()) && n() === 3);
    await del.click();
    const text = await p.innerText('#ask-box');
    await p.click('#ask-yes');
    await p.waitForFunction(() => /Lead deleted/.test(document.getElementById('toast-container').innerText));
    ok(k + ' Delete: gone', n() === 2 && /Shop/.test(text), text);
    // from the lead's own window
    await p.evaluate(k => openLeadModal('s-' + k + '1-l1'), k);
    await p.waitForSelector('#lead-modal.open');
    await p.click('#lead-modal >> text=🗑 Delete');
    await p.keyboard.press('Escape');
    ok(k + ' Escape closes only the question', await p.evaluate(() => document.getElementById('lead-modal').classList.contains('open')));
    // history
    await p.evaluate(() => {
      closeLeadModal();
      navigateTo('history');
    });
    await p.waitForFunction(() => /Barber/.test(document.getElementById('page-history').innerText));
    await p.evaluate(k => {
      deleteSearch('s-' + k + '1');
    }, k);
    await p.waitForSelector('#ask-box.open');
    const t2 = await p.innerText('#ask-box');
    await p.click('#ask-yes');
    await p.waitForFunction(() => /Search deleted/.test(document.getElementById('toast-container').innerText));
    ok(k + ' search deleted with its leads', n() === 0 && /2 leads/.test(t2), t2);
    // cancel a plan
    H.set(u, { tier: 'pro', status: 'active', paypal_subscription_id: 'I-' + k, period_end: H.days(20) });
    W.subs.set('I-' + k, { id: 'I-' + k, status: 'ACTIVE', plan_id: 'P-P', billing_info: { next_billing_time: H.days(20) } });
    await p.reload();
    await p.waitForFunction(() => (window.state ? 1 : typeof state !== 'undefined' && state.currentUser));
    await p.evaluate(() => {
      document.getElementById('upgrade-panel').style.display = 'block';
      cancelSubscription();
    });
    await p.waitForSelector('#ask-box.open');
    await sleep(250);
    await p.screenshot({ path: `${H.D}/ask-${k}-plan.png` });
    await p.click('text=Keep it');
    ok(k + ' plan kept', W.subs.get('I-' + k).status === 'ACTIVE');
    await p.evaluate(() => {
      cancelSubscription();
    });
    await p.click('#ask-yes');
    await p.waitForFunction(() => /cancelled/i.test(document.getElementById('upgrade-msg').textContent));
    ok(k + ' plan cancelled', W.subs.get('I-' + k).status === 'CANCELLED');
    ok(k + ' no browser pop-up', p.dialogs.length === 0, p.dialogs);
    await p.cx.close();
    // owner
    const a = await P.open(o);
    await a.login('owner@example.com');
    await a.evaluate(() => navigateTo('owner'));
    await a.waitForFunction(e => document.getElementById('owner-users-tbody').innerText.includes(e), u.email);
    const who = await H.signup();
    await a.evaluate(() => ownerRefreshUsers());
    await a.waitForFunction(e => document.getElementById('owner-users-tbody').innerText.includes(e), who.email);
    await a.evaluate(id => openOwnerUser(id), who.id);
    await a.click('text=Give free plan');
    await a.selectOption('#grant-months', '3');
    await sleep(250);
    await a.screenshot({ path: `${H.D}/ask-${k}-grant.png` });
    await a.click('text=Give it');
    await a.waitForFunction(() => /Done\. Pro until/.test(document.getElementById('owner-user-msg').textContent));
    const r = H.row(who);
    ok(k + ' gave Pro for 3 months', r.tier === 'pro' && Math.abs((new Date(r.period_end) - Date.now()) / 864e5 - 91) < 4, r.period_end);
    await a.click('text=Delete account');
    ok(k + ' delete needs the address', await a.evaluate(() => document.getElementById('ask-yes').disabled));
    await a.fill('#ask-typed', 'someone@example.com');
    ok(k + ' a wrong one is not enough', await a.evaluate(() => document.getElementById('ask-yes').disabled));
    await a.keyboard.press('Enter');
    ok(k + ' nor with Enter', !!db.prepare('select 1 from users where id=?').get(who.id));
    await a.fill('#ask-typed', who.email.toUpperCase() + ' ');
    await sleep(250);
    await a.screenshot({ path: `${H.D}/ask-${k}-account.png` });
    await a.click('#ask-yes');
    await a.waitForFunction(() => /Account deleted/.test(document.getElementById('toast-container').innerText));
    ok(k + ' account deleted', !db.prepare('select 1 from users where id=?').get(who.id));
    await a.evaluate(() => {
      runPaypalSetup();
    });
    await a.waitForSelector('#ask-box.open');
    const t3 = await a.innerText('#ask-box');
    await a.click('#ask-no');
    ok(k + ' PayPal set-up asks first', /live mode/.test(t3) && !W.log.some(x => /POST .*(products|plans)/.test(x)), t3);
    ok(k + ' no browser pop-up for the owner', a.dialogs.length === 0, a.dialogs);
    await a.cx.close();
  }
  console.log('page errors', P.errs.slice(0, 4), 'server errors', H.errs.slice(0, 3), 'outside', P.outside.slice(0, 3));
  await P.close();
  ok('no errors in the page', !P.errs.length, P.errs);
  end();
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 1200));
  process.exit(1);
});
