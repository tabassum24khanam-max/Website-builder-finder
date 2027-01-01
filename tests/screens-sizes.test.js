// Lists, downloads, times and the running search at fourteen screen widths and in three time zones. (slow)
const assert = require('assert'),
  fs = require('fs');
(async () => {
  const H = await require('./lib/harness')('screens-sizes', { PAYPAL_MODE: 'sandbox', FREE_SEARCHES_PER_DAY: '900' }),
    { W, db, owner, sleep } = H,
    P = await require('./lib/browser')(H.port);
  const T = {};
  const names = ['Moroccan Barber', 'BELLEZZA LOUNGE', 'تاج الباشا للحلاقة', 'Gents Cut', 'Royal Barbershop', 'Blade Barber', 'Fade House'],
    kinds = ['Barber shop', 'Beauty salon', 'Barber shop', 'Hair salon', 'Barber shop', 'Barber shop', 'Hair salon'];
  W.maps = W.maps.map((m, i) => ({ ...m, title: names[i], category: kinds[i] }));
  W.serperDelay = 350;
  P.nomDelay = 900;
  const go = async (p, what = 'Barbers') => {
    await p.pick(what);
    await p.where('Al Yasmin, Riyadh');
    await p.evaluate(() => document.getElementById('start-btn').scrollIntoView({ block: 'center' }));
    await p.click('#start-btn');
  };
  const pos = p =>
    p.evaluate(() => ({
      top: Math.round(document.getElementById('agent-log-container').getBoundingClientRect().top),
      btn: document.getElementById('start-btn').innerText,
      bar: document.getElementById('status-bar-text').textContent,
      h: innerHeight,
      card: Math.round(document.querySelector('.lead-card')?.getBoundingClientRect().top || 0),
    }));
  const settle = p => p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const done = p =>
    p.waitForFunction(() => /^(Done|Stopped|Nothing)/.test(document.getElementById('status-bar-text').textContent), null, {
      timeout: 40000,
    });
  const near = (t, tz) =>
    [0, 1, 2, 3].some(m =>
      t.includes(new Date(Date.now() - m * 6e4).toLocaleString('en-US', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' })),
    );

  for (const [k, o] of [
    ['small', { w: 960, h: 600 }],
    ['laptop', { w: 1366, h: 700 }],
    ['phone', { w: 390, h: 740 }],
  ])
    T['start_' + k] = async () => {
      const p = await P.open({ ...o, motion: true });
      await p.guest();
      const s = p.evaluate(
        () =>
          new Promise(r => {
            const b = document.getElementById('start-btn');
            b.addEventListener(
              'click',
              () => {
                const t = performance.now();
                setTimeout(
                  () =>
                    r([b.innerText, Math.round(performance.now() - t), document.getElementById('agent-log-container').offsetHeight > 0]),
                  50,
                );
              },
              { once: true },
            );
          }),
      );
      await go(p);
      const [txt, ms, shown] = await s;
      assert(/Searching…/.test(txt) && shown, `after ${ms} ms: ${txt}`);
      await sleep(1300);
      let a = await pos(p);
      assert(a.top >= 0 && a.top < 120, JSON.stringify(a));
      await done(p);
      await sleep(1200);
      a = await pos(p);
      assert(a.top >= 0 && a.top < 80 && a.btn === 'Find businesses' && a.card < a.h - 150, JSON.stringify(a));
    };
  T.staysWhereYouScroll = async () => {
    const p = await P.open({ w: 960, h: 600, motion: true });
    await p.guest();
    await go(p);
    await sleep(700);
    await p.mouse.move(600, 300);
    await p.mouse.wheel(0, -400);
    await sleep(500);
    const a = await p.evaluate(() => document.getElementById('main').scrollTop);
    await done(p);
    await sleep(900);
    const b = await p.evaluate(() => document.getElementById('main').scrollTop);
    assert(Math.abs(a - b) < 60, `moved ${a} to ${b}`);
  };
  T.backgroundTab = async () => {
    const p = await P.open({ w: 960, h: 600, motion: true });
    await p.guest();
    await p.evaluate(() => Object.defineProperty(document, 'hidden', { get: () => true }));
    const s = p.evaluate(
      () =>
        new Promise(r =>
          document
            .getElementById('start-btn')
            .addEventListener(
              'click',
              () => setTimeout(() => r(Math.round(document.getElementById('agent-log-container').getBoundingClientRect().top)), 0),
              { once: true },
            ),
        ),
    );
    await go(p);
    const t = await s;
    assert(t >= 0 && t < 60, 'top ' + t);
  };
  T.stopAndErrors = async () => {
    W.serperDelay = 1500;
    const p = await P.open();
    await p.guest();
    await go(p);
    await p.waitForFunction(() => state.activeSearchId);
    await p.click('#start-btn');
    await p.waitForSelector('text=A search is still running');
    await p.click('#stop-btn');
    await done(p);
    assert.equal((await pos(p)).btn, 'Find businesses');
    await p.route('**/api/searches', r =>
      r.request().method() === 'POST' ? r.fulfill({ status: 402, json: { error: 'You used your 5 free searches.' } }) : r.fallback(),
    );
    await p.evaluate(() => {
      clearLog();
      document.getElementById('live-leads-grid').innerHTML = '';
    });
    await go(p);
    await p.waitForSelector('#upgrade-panel', { state: 'visible' });
    let a = await p.evaluate(() => [
      document.getElementById('start-btn').innerText,
      document.getElementById('start-btn').disabled,
      document.getElementById('live-leads-container').classList.contains('visible'),
      document.body.className,
    ]);
    assert.deepEqual(a.slice(0, 3), ['Find businesses', false, false], JSON.stringify(a));
    await p.unroute('**/api/searches');
    await p.evaluate(() => closeUpgrade());
    await p.route('**/api/searches', r => (r.request().method() === 'POST' ? r.abort() : r.fallback()));
    await go(p);
    await sleep(1800);
    assert.equal((await pos(p)).btn, 'Find businesses');
  };

  // a customer and the owner with full, long and missing details
  const seed = async c => {
    const sid = 's-' + c.id;
    db.prepare(
      "INSERT INTO searches (id,user_id,category,location,radius_km,limit_count,status,leads_found) VALUES (?,?,'Barbers','Al Yasmin, Riyadh',5,6,'done',5)",
    ).run(sid, c.id);
    [
      [
        'Moroccan Barber',
        '+966 55 000 3979',
        'moroccanbarber',
        'moroccanbarber.riyadh',
        'hello@moroccanbarber.example',
        'https://linkedin.com/company/x',
      ],
      ['تاج الباشا للحلاقة والعناية بالرجل فرع الياسمين', '+966 55 000 4873', null, null, null, null],
      [
        'A Very Long Business Name For Barbers And Gentlemen In Riyadh',
        '+966 11 400 3000',
        'averyveryverylonghandle_riyadh_official',
        null,
        'averylongaddress.for.the.business@example-company.example',
        null,
      ],
      ['Fade House', null, null, 'fade', null, null],
      ['Blade', '+966 55 100 0005', 'blade', null, null, null],
    ].forEach(([n, ph, ig, tt, em, li], i) =>
      db
        .prepare(
          "INSERT INTO leads (id,search_id,name,category,city,phone,instagram_handle,tiktok_handle,email,linkedin_company_url,website_status,ai_score,marketing_score,status,lat,lng) VALUES (?,?,?,'Barber shop','Al Yasmin, Riyadh',?,?,?,?,?,'none',9,3,'new',24.8,?)",
        )
        .run(sid + i, sid, n, ph, ig, tt, em, li, 46.6 + i * 0.01),
    );
    return sid;
  };
  const cust = await H.signup('7.7.7.7'),
    sid = await seed(cust),
    osid = await seed(owner);
  const listOk = (p, id, who) =>
    p.evaluate(
      ([id, who]) => {
        const t = document.getElementById(id),
          w = t.parentElement,
          m = document.getElementById('main'),
          bad = [];
        if (!w.clientWidth) bad.push('not shown');
        if (w.scrollWidth > w.clientWidth + 1) bad.push(`cut off ${w.scrollWidth} in ${w.clientWidth}`);
        if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('page too wide');
        for (const x of t.querySelectorAll('.c-phone'))
          if (x.textContent.length < 20 && x.offsetHeight > 0) {
            const r = document.createRange();
            r.selectNodeContents(x);
            if (r.getClientRects().length > 1) bad.push('phone on more lines: ' + x.textContent);
          }
        for (const x of t.querySelectorAll('button,a.btn')) {
          const r = x.getBoundingClientRect(),
            c = x.closest('td').getBoundingClientRect(),
            W = w.getBoundingClientRect();
          if (r.right > W.right + 1 || r.left < W.left - 1) bad.push('button outside: ' + x.textContent);
        }
        const txt = t.innerText;
        for (const s of [
          '@moroccanbarber',
          '@moroccanbarber.riyadh',
          'hello@moroccanbarber.example',
          'LinkedIn',
          '+966 55 000 3979',
          '@blade',
          'No Website',
          'New',
        ])
          if (!txt.includes(s)) bad.push('missing ' + s);
        if (who === 'owner' && id === 'leads-table' && [...t.querySelectorAll('[data-pick-lead]')].some(x => !x.offsetWidth))
          bad.push('no tick box');
        return [t.classList.contains('cards') ? 'cards' : 'table', bad];
      },
      [id, who],
    );
  for (const [who, email] of [
    ['customer', cust.email],
    ['owner', 'owner@example.com'],
  ])
    T['lists_' + who] = async () => {
      const p = await P.open({ w: 1366, h: 760 });
      await p.login(email);
      await p.waitForFunction(() => state.allLeads.length === 5);
      const seen = [];
      for (const w of [360, 390, 540, 700, 820, 901, 960, 1100, 1200, 1280, 1366, 1440, 1536, 1920]) {
        await p.evaluate(() => {
          navigateTo('new-search');
          document.getElementById('main').scrollTop = 400;
        });
        await p.setViewportSize({ width: w, height: 760 });
        await settle(p);
        await p.evaluate(() => navigateTo('all-leads'));
        const top = await p.evaluate(() => document.getElementById('main').scrollTop);
        assert.equal(top, 0, 'title hidden at ' + w);
        const [how, bad] = await listOk(p, 'leads-table', who);
        seen.push(w + ' ' + how);
        assert.deepEqual(bad, [], who + ' ' + w + ' ' + bad.join('; '));
        if ([390, 960, 1280, 1366].includes(w)) await p.screenshot({ path: `${H.D}/${who}_${w}.png` });
        await p.evaluate(i => openHistoryModal(i), who === 'owner' ? osid : sid);
        const [h2, b2] = await listOk(p, 'hm-table', who);
        assert.deepEqual(b2, [], `history window ${who} ${w}: ${b2.join('; ')}`);
        if ([390, 960].includes(w)) await p.screenshot({ path: `${H.D}/${who}_history_${w}.png` });
        await p.evaluate(() => closeHistoryModal());
        seen[seen.length - 1] += '/' + h2;
      }
      console.log('   ', who, 'list / history window:', seen.join(', '));
      await p.evaluate(() => navigateTo('all-leads'));
      for (const w of [1536, 420, 1536]) {
        await p.setViewportSize({ width: w, height: 760 });
        await settle(p);
        await settle(p);
        const [how, bad] = await listOk(p, 'leads-table', who);
        assert(!bad.length && how === (w > 1000 ? 'table' : 'cards'), w + how + bad);
      }
      await p.setViewportSize({ width: 420, height: 760 });
      await settle(p);
      await p.click('#view-map-btn');
      await p.fill('#leads-search', 'a');
      await p.fill('#leads-search', '');
      await p.click('#view-table-btn');
      const [how, bad] = await listOk(p, 'leads-table', who);
      assert(how === 'cards' && !bad.length, how + bad);
      if (who === 'owner') {
        await p.click('#pick-all');
        assert.equal(
          await p.evaluate(() => pickedLeads.size),
          await p.evaluate(() => document.querySelectorAll('#leads-tbody [data-pick-lead]:checked').length),
        );
        assert(/Send WhatsApp to \d/.test(await p.text('#pick-send')));
      } else assert.equal(await p.locator('#leads-tbody [data-pick-lead]:visible').count(), 0);
    };

  for (const tz of ['Asia/Riyadh', 'America/New_York', 'Asia/Kolkata'])
    T['times_' + tz] = async () => {
      const p = await P.open({ tz });
      await p.login(cust.email);
      await p.evaluate(() => navigateTo('history'));
      const a = await p.text('.history-card-date');
      assert(near(a, tz), a);
      assert(/5 km/.test(await p.text('.history-card')));
      await p.click('.history-card');
      await p.waitForSelector('#history-modal.open');
      const b = await p.text('#hm-sub');
      assert(near(b, tz), b);
      for (const [btn, ext] of [
        ['Export Excel', 'xlsx'],
        ['Export PDF', 'pdf'],
      ]) {
        await p.evaluate(() => {
          closeHistoryModal();
          navigateTo('all-leads');
        });
        const dl = p.waitForEvent('download', { timeout: 9000 });
        await p.click(`#page-all-leads >> text=${btn}`);
        await p.waitForSelector('text=Look in your Downloads folder');
        const d = await dl;
        const f = `${H.D}/${tz.replace(/\W/g, '')}.${ext}`;
        await d.saveAs(f);
        assert(fs.statSync(f).size > 2000);
      }
      const wb = new (require('exceljs').Workbook)();
      await wb.xlsx.readFile(`${H.D}/${tz.replace(/\W/g, '')}.xlsx`);
      const ws = wb.worksheets[0],
        h = ws.getRow(1).values,
        when = ws.getRow(2).getCell(h.indexOf('Found On')).value,
        want = [0, 1, 2, 3].map(m =>
          new Date(Date.now() - m * 6e4).toLocaleString('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            timeZone: tz,
          }),
        );
      assert(want.includes(when), when + ' ' + want[0]);
    };
  T.ownerTimes = async () => {
    await H.mk('8.8.8.8').post('/api/contact', { email: 'x@example.com', name: 'X', message: 'Hello there, a test' });
    const p = await P.open({ tz: 'Asia/Riyadh' });
    await p.login('owner@example.com');
    await p.evaluate(() => navigateTo('owner'));
    await p.waitForSelector('text=Hello there, a test', { state: 'attached' });
    const box = await p.evaluate(() => document.getElementById('owner-messages-list').textContent.replace(/\s+/g, ' '));
    assert(near(box, 'Asia/Riyadh'), box.slice(0, 200));
  };
  T.slowLoad = async () => {
    const p = await P.open();
    let hold = true;
    await p.cx.route(/\/api\/(searches|leads)$/, async r => {
      while (hold) await sleep(40);
      r.fallback();
    });
    await p.login(cust.email);
    await p.waitForSelector('#page-new-search', { state: 'visible' });
    for (const [pg, box, ok] of [
      ['all-leads', '#leads-empty', null],
      ['history', '#history-empty', '.history-card'],
    ]) {
      await p.evaluate(x => navigateTo(x), pg);
      const t = await p.evaluate(
        b => [getComputedStyle(document.querySelector(b), '::after').content, document.querySelector(b).innerText.trim()],
        box,
      );
      assert.deepEqual(t, ['"Loading…"', ''], pg + JSON.stringify(t));
    }
    hold = false;
    await p.waitForSelector('.history-card');
    await p.evaluate(() => navigateTo('all-leads'));
    assert.equal(await p.locator('#leads-tbody tr').count(), 5);
    const q = await P.open();
    await q.cx.route(/\/api\/leads$/, r => r.abort());
    await q.login(cust.email);
    await q.waitForSelector('text=Could not load your saved leads');
  };
  T.reset = async () => {
    const p = await P.open();
    await p.goto(p.B + '/');
    await p.click('text=Log in');
    await p.click('text=Forgot password?');
    await p.fill('#auth-email', 'a@example.com');
    await p.click('#auth-submit-btn');
    await p.waitForSelector('#auth-info', { state: 'visible' });
    assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById('auth-info')).color), 'rgb(240, 165, 0)');
  };
  T.kinds = async () => {
    const run = async what => {
      const c = await H.signup();
      const r = await c.post('/api/searches', {
        category: what,
        location: 'Al Yasmin, Riyadh',
        radius_km: 5,
        count: 6,
        no_website_only: true,
      });
      assert.equal(r.status, 200, r.text);
      for (let i = 0; i < 100; i++) {
        await sleep(200);
        const s = await c.get('/api/searches/' + r.json.search.id);
        if (s.json.status === 'done') return s.json.leads.map(l => l.name);
      }
      throw new Error('slow');
    };
    const [b, h, s] = await Promise.all([run('Barbers'), run('hair salon'), run('Salons')]);
    assert(!b.includes('BELLEZZA LOUNGE') && b.length === 6, b.join());
    assert(h.length === 6 && names.filter(n => !h.includes(n)).length === 1);
    assert(
      s.includes('BELLEZZA LOUNGE') && !s.includes('Moroccan Barber') && !s.includes('Blade Barber') && s.includes('Gents Cut'),
      s.join(),
    );
  };
  T.maps = async () => {
    const p = await P.open();
    let free;
    await p.cx.route('**/*google.com/maps*', async r => {
      await new Promise(x => (free = x));
      r.fulfill({ contentType: 'text/html', body: '<p>map</p>' });
    });
    await p.guest();
    await p.where('Riyadh');
    await p.press('#location-input', 'Tab');
    await p.click('.more-options-toggle');
    const ph = () =>
      p.evaluate(() => {
        const x = document.getElementById('picker-placeholder');
        return [x.style.display, x.textContent];
      });
    await sleep(900);
    assert.deepEqual(await ph(), ['flex', 'Loading the map…']);
    assert(free, 'map asked');
    free();
    await sleep(500);
    assert.equal((await ph())[0], 'none');
  };
  T.listMap = async () => {
    const p = await P.open();
    let hold = true;
    await p.cx.route('**/*tile.openstreetmap*/**', async r => {
      while (hold) await sleep(50);
      r.fulfill({
        contentType: 'image/png',
        body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'),
      });
    });
    await p.login(cust.email);
    await p.evaluate(() => navigateTo('all-leads'));
    await p.click('#view-map-btn');
    await p.waitForSelector('.leaflet-marker-icon');
    const lab = () => p.evaluate(() => getComputedStyle(document.getElementById('leads-map'), '::after').content);
    assert(/Loading the map/.test(await lab()));
    hold = false;
    await sleep(600);
    assert.equal(await lab(), 'none');
  };
  await P.run('sizes', T, H);
})().catch(e => {
  console.log('SETUP', e.stack);
  process.exit(1);
});
