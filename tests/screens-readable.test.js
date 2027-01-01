// Every screen, laptop and phone: links in the browser's own blue, text that is hard to read, buttons with text off-centre, things wider than the screen.
(async () => {
  const H = await require('./lib/harness')('screens-readable', { PAYPAL_MODE: 'sandbox', FREE_SEARCHES_PER_DAY: '900' }),
    { W, db, owner, sleep } = H,
    P = await require('./lib/browser')(H.port);
  const found = new Map();
  const c = await H.signup();
  for (const u of [c, owner]) {
    const sid = 's' + u.id;
    db.prepare(
      "INSERT INTO searches (id,user_id,category,location,country,radius_km,limit_count,status,leads_found) VALUES (?,?,'Barbers','Riyadh','Saudi Arabia',5,6,'done',2)",
    ).run(sid, u.id);
    [
      ['Moroccan Barber', 'moroccanbarber', 'mb', 'a@b.example', 'none', 'new'],
      ['Blade', 'blade', null, null, 'social_only', 'replied'],
      ['Fade', 'fade', null, null, 'good', 'skipped'],
      ['Cut', 'cut', null, null, 'outdated', 'converted'],
    ].forEach(([n, a, t, e, w, s], i) =>
      db
        .prepare(
          "INSERT INTO leads (id,search_id,name,category,city,address,phone,instagram_handle,tiktok_handle,email,website_status,ai_score,marketing_score,ai_reasoning,outreach_message,status,lat,lng) VALUES (?,?,?,'Barber shop','Riyadh','Al Yasmin, Riyadh','+966 55 000 397'||?,?,?,?,?,?,3,'No website. Busy place.','Hello',?,24.8,46.6)",
        )
        .run('l' + i + u.id, sid, n, i, a, t, e, w, [9, 6, 4, 5][i], s),
    );
  }
  await c.post('/api/contact', { email: 'x@example.com', name: 'X', message: 'Hello there' });
  const scan = (p, where) =>
    p
      .evaluate(() => {
        const lum = ([r, g, b]) => {
            const f = [r, g, b].map(v => {
              v /= 255;
              return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
          },
          parse = s => {
            const m = s.match(/[\d.]+/g).map(Number);
            return [m[0], m[1], m[2], m[3] === undefined ? 1 : m[3]];
          },
          over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3]));
        const out = [];
        const vis = e => {
          const r = e.getBoundingClientRect();
          if (!r.width || !r.height) return false;
          for (let x = e; x; x = x.parentElement) {
            const s = getComputedStyle(x);
            if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity < 0.05) return false;
          }
          const cx = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)),
            cy = r.top + r.height / 2;
          if (cy < 0 || cy >= innerHeight) return true;
          const t = document.elementFromPoint(cx, cy);
          return !t || t === e || e.contains(t) || t.contains(e) || getComputedStyle(e).pointerEvents === 'none';
        };
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n;
        while ((n = w.nextNode())) {
          const t = n.textContent.trim(),
            e = n.parentElement;
          if (!t || t.length < 2 || /^(SCRIPT|STYLE|OPTION|NOSCRIPT)$/.test(e.tagName) || !vis(e)) continue;
          const s = getComputedStyle(e);
          let bg = [10, 11, 13],
            al = 1;
          const st = [];
          for (let x = e; x; x = x.parentElement) {
            const cs = getComputedStyle(x);
            st.push(cs);
            al *= +cs.opacity;
          }
          for (const cs of st.reverse()) {
            const b = parse(cs.backgroundColor);
            bg = over(b, bg);
          }
          let f = parse(s.color);
          f[3] *= al;
          const fc = over(f, bg),
            L1 = lum(fc),
            L2 = lum(bg),
            ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
          const tag =
            e.tagName.toLowerCase() +
            (e.id ? '#' + e.id : '') +
            (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '');
          if (/rgb\(0, 0, 238\)|rgb\(85, 26, 139\)/.test(s.color)) out.push(['browser blue', tag, t.slice(0, 40)]);
          else if (ratio < 3 && !e.closest('[disabled],.locked,.landing-demo,.empty-icon'))
            out.push(['hard to read ' + ratio.toFixed(1), tag, t.slice(0, 40)]);
        }
        for (const b of document.querySelectorAll('button,.btn,.msg-b')) {
          if (!vis(b) || !b.textContent.trim() || b.closest('.nav-item,[aria-expanded]')) continue; // those that open something start at the left
          const r = document.createRange();
          r.selectNodeContents(b);
          const q = r.getBoundingClientRect(),
            z = b.getBoundingClientRect();
          if (z.width > q.width + 40 && Math.abs(q.left + q.width / 2 - (z.left + z.width / 2)) > 8)
            out.push(['text not in the middle', b.id || b.className || 'button', b.textContent.trim().slice(0, 40)]);
        }
        if (document.documentElement.scrollWidth > innerWidth + 1)
          out.push(['wider than the screen', 'page', document.documentElement.scrollWidth + ' of ' + innerWidth]);
        return out;
      })
      .then(r => {
        for (const x of r) {
          const k = x.join(' | ');
          found.set(k, (found.get(k) || new Set()).add(where));
        }
      });
  const walk = async (k, o) => {
    const p = await P.open(o),
      S = async n => {
        await sleep(330);
        await scan(p, k + ' ' + n);
        if (process.env.KEEP) await p.screenshot({ path: `${H.D}/${k}_${n.replace(/\W/g, '')}.png` });
      },
      E = f => p.evaluate(f);
    await p.goto(p.B);
    await S('front');
    await E(() => window.scrollTo(0, 1e5));
    await S('front end');
    await p.click('text=Log in');
    await S('log in');
    await p.click('#auth-toggle-link');
    await p.fill('#auth-password', 'abc12345');
    await S('sign up');
    await p.evaluate(() => setAuthMode('forgot'));
    await S('forgot');
    await p.evaluate(() => setAuthMode('reset'));
    await S('reset');
    await p.evaluate(() => closeAuthGate());
    for (const u of ['terms', 'privacy', 'refunds']) {
      await p.goto(p.B + '/' + u);
      await S(u);
    }
    await p.guest();
    await S('search');
    await E(() => openUpgrade());
    await S('plans guest');
    await E(() => closeUpgrade());
    await E(() => openContactForm());
    await S('help');
    await p.click('#contact-form button[type=submit]').catch(() => {});
    await E(() => closeContactForm && closeContactForm()).catch(() => {});
    for (const pg of ['all-leads', 'history', 'analytics']) {
      await p.evaluate(x => navigateTo(x), pg);
      await S('empty ' + pg);
    }
    const q = await P.open(o),
      Q = async n => {
        await sleep(330);
        await scan(q, k + ' ' + n);
        if (process.env.KEEP) await q.screenshot({ path: `${H.D}/${k}_${n.replace(/\W/g, '')}.png` });
      };
    await q.login(c.email);
    await q.waitForFunction(() => state.allLeads.length === 4);
    await q.evaluate(() => document.querySelector('.more-options-toggle').click());
    await Q('more options');
    for (const pg of ['all-leads', 'history', 'analytics']) {
      await q.evaluate(x => navigateTo(x), pg);
      await Q(pg);
    }
    await q.evaluate(() => openLeadModal(state.allLeads[0].id));
    await Q('details');
    await q.evaluate(() => closeLeadModal());
    await q.evaluate(() => openHistoryModal(state.allSearches[0].id));
    await Q('history window');
    await q.evaluate(() => closeHistoryModal());
    await q.evaluate(() => openUpgrade());
    await Q('plans');
    await q.evaluate(() => closeUpgrade());
    await q.evaluate(() => {
      navigateTo('all-leads');
      setLeadsView('map');
    });
    await Q('map');
  };
  const own = async (k, o) => {
    const p = await P.open(o),
      S = async n => {
        await sleep(330);
        await scan(p, k + ' owner ' + n);
        if (process.env.KEEP) await p.screenshot({ path: `${H.D}/${k}_o${n.replace(/\W/g, '')}.png` });
      };
    await p.login('owner@example.com');
    await p.waitForSelector('#page-start', { state: 'visible' });
    await p.waitForFunction(() => state.allLeads.length === 4);
    await S('start');
    for (const pg of ['messages', 'owner', 'new-search']) {
      await p.evaluate(x => navigateTo(x), pg);
      await S(pg);
    }
    await p.evaluate(() => document.querySelectorAll('#page-owner details').forEach(d => (d.open = true)));
    await p.evaluate(() => navigateTo('owner'));
    await S('owner open');
    await p.evaluate(() => {
      navigateTo('all-leads');
      openSend([state.allLeads[0].id]);
    });
    await S('send box');
  };
  await Promise.all([
    walk('laptop', { w: 1366, h: 768 }),
    walk('phone', { w: 390, h: 800 }),
    own('laptop', { w: 1366, h: 768 }),
    own('phone', { w: 390, h: 800 }),
  ]);
  console.log(
    found.size
      ? [...found].map(([k, v]) => k + '   [' + [...v].slice(0, 3).join(', ') + (v.size > 3 ? ' +' + (v.size - 3) : '') + ']').join('\n')
      : 'nothing found',
  );
  const { ok, end } = require('./lib/check');
  ok('everything can be read and fits', !found.size, found.size);
  ok('no errors in the page', !P.errs.length, P.errs);
  await P.close();
  end();
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 900));
  process.exit(1);
});
