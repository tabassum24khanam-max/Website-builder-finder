// The Free style and the Facebook / e-mail fields on screen, phone and laptop. With KEEP=1 the pictures stay.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('screens-free-style', {
      PAYPAL_MODE: 'sandbox',
      SCRAPE_DELAY_MS: '0',
      FREE_SEARCHES_PER_DAY: '900',
    }),
    { W, db, owner, signup, sleep } = H,
    P = await require('./lib/browser')(H.port),
    out = process.env.KEEP && H.D;
  const near = (C, name, i, o) => ({
    name,
    address: 'Olaya St, Riyadh',
    category: 'Barber',
    website: null,
    instagramHint: null,
    tiktokHint: null,
    lat: C.lat + i * 0.001,
    lng: C.lng,
    ...o,
  });
  const list = C => [
    near(C, 'Sultan Fade Barber', 1, {
      phone: '+966551110001',
      sure: true,
      facebook: 'https://www.facebook.com/100200300',
      email: 'sultanfade@gmail.com',
    }),
    near(C, 'Nawras Barber', 2, { phone: '+966551110002' }),
    near(C, 'Qamar Barber Lounge', 3, { phone: null, facebook: 'https://www.facebook.com/400500600' }),
    near(C, 'Zaytun Barber', 5, {
      phone: '+966551110005',
      sure: true,
      instagramHint: { handle: 'zaytunbarber', url: 'https://www.instagram.com/zaytunbarber/' },
    }),
  ];
  W.free.nearby = async o => list({ lat: o.lat, lng: o.lng });
  W.free.match = async b => {
    const p = list({ lat: b.lat, lng: b.lng }).find(x => x.name === b.name);
    return p
      ? {
          website: null,
          instagram: p.instagramHint && p.instagramHint.handle,
          tiktok: null,
          facebook: p.facebook || null,
          email: p.email || null,
          chain: false,
          phone: p.phone,
          latin: null,
        }
      : null;
  };
  W.maps = null;
  W.places = Array.from({ length: 12 }, (_, i) => ({
    title: `Kuhl ${'ABCDEFGHIJKL'[i]}arif Barber`,
    type: 'Barber shop',
    phoneNumber: '+96655222000' + (i % 10) + (i > 9 ? '' : ''),
    latitude: 24.823 + i * 0.001,
    longitude: 46.643,
    cid: '77' + i,
  }));
  const shot = async (p, n) => {
    if (out) await p.screenshot({ path: `${out}/${n}.png` });
  };
  let turn = Promise.resolve(); // one owner: two searches at the same time would share the screen
  const T = {};
  const SZ = { laptop: { w: 1366, h: 768 }, phone: { w: 390, h: 800 } };
  for (const [k, o] of Object.entries(SZ)) {
    T[k + ': owner, New search, Free style'] = () => {
      const mine = turn.then(one);
      turn = mine.catch(() => {});
      return mine;
    };
    const one = async () => {
      const p = await P.open({ ...o, scale: out ? 2 : 1 });
      await p.login('owner@example.com');
      await p.waitForSelector('#page-start', { state: 'visible' });
      await p.evaluate(() => navigateTo('new-search'));
      await p.click('.mode-btn[data-mode=free]');
      assert(await p.evaluate(() => document.getElementById('page-new-search').classList.contains('free-style')));
      const grey = await p.evaluate(() =>
        [...document.querySelectorAll('#page-new-search .not-free')].map(e => getComputedStyle(e).pointerEvents),
      );
      assert.deepEqual(grey, ['none', 'none']);
      await p.evaluate(() => document.querySelector('.mode-btn[data-mode=free]').scrollIntoView({ block: 'center' }));
      await sleep(250);
      await shot(p, k + '-style');
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'too wide');
      await p.evaluate(() => setSearchMode('efficient'));
      assert.equal(await p.evaluate(() => document.getElementById('page-new-search').classList.contains('free-style')), false);
      await p.evaluate(() => setSearchMode('free'));
      await p.pick('Barbershops');
      await p.where('Al Yasmin, Riyadh');
      await p.press('#location-input', 'Tab');
      await p.waitForFunction(() => document.getElementById('where-status').textContent.length > 5);
      await p.evaluate(() => {
        document.getElementById('skip-seen').checked = false;
      });
      const n = W.serper.length;
      await p.click('#start-btn');
      await p.waitForFunction(() => /^Done/.test(document.getElementById('status-bar-text').textContent), null, { timeout: 15000 });
      await sleep(900);
      assert.equal(W.serper.length, n, 'paid requests');
      const text = await p.innerText('body');
      assert(/🆓 Free · final/.test(text), 'cost line: ' + (text.match(/.{0,60}final.{0,20}/) || ['none'])[0]);
      assert(/Nawras Barber/.test(text));
      await shot(p, k + '-results');
      await p.evaluate(() => {
        const c = [...document.querySelectorAll('.lead-card')].find(x => /Sultan/.test(x.innerText));
        c && c.scrollIntoView({ block: 'center' });
      });
      await sleep(250);
      await shot(p, k + '-card');
      const card = await p.evaluate(() => {
        const c = [...document.querySelectorAll('.lead-card')].find(x => /Sultan/.test(x.innerText));
        return c && { t: c.innerText, fb: [...c.querySelectorAll('a')].map(a => a.href).filter(h => /facebook/.test(h)) };
      });
      assert(card && card.fb.length === 1 && card.fb[0] === 'https://www.facebook.com/100200300', JSON.stringify(card));
      await p.evaluate(() => navigateTo('all-leads'));
      await sleep(500);
      await shot(p, k + '-all');
      const row = await p.evaluate(
        () => [...document.querySelectorAll('#page-all-leads a')].map(a => a.href).filter(h => /facebook/.test(h)).length,
      );
      assert(row >= 2, 'links in All leads ' + row);
      const id = await p.evaluate(() => state.allLeads.find(l => /Sultan/.test(l.name)).id);
      await p.evaluate(i => openLeadModal(i), id);
      await sleep(400);
      const m = await p.evaluate(() => [...document.querySelectorAll('.modal a, #lead-modal a')].map(a => a.href));
      assert(m.includes('https://www.facebook.com/100200300'), m.join());
      await shot(p, k + '-details');
      await p.evaluate(() => closeLeadModal());
      await p.evaluate(() => navigateTo('history'));
      await sleep(400);
      assert(/🆓 Free/.test(await p.innerText('#page-history')));
      await shot(p, k + '-history');
    };
    T[k + ': owner, Start page'] = async () => {
      const p = await P.open({ ...o, scale: out ? 2 : 1 });
      p.on('websocket', ws =>
        ws.on('framereceived', f => /search_error|"level":"error"/.test(f.payload) && console.log(k, String(f.payload).slice(0, 400))),
      );
      await p.login('owner@example.com');
      await p.waitForSelector('#st-find', { state: 'visible' });
      await p.waitForFunction(() => document.getElementById('st-cat').options.length > 3);
      assert.equal(await p.isChecked('#st-free'), false);
      await p.click('#st-free');
      await shot(p, k + '-start');
      await p.reload();
      await p.waitForFunction(() => document.getElementById('st-cat') && document.getElementById('st-cat').options.length > 3);
      await sleep(300);
      assert.equal(await p.isChecked('#st-free'), true, 'not remembered');
      await p.evaluate(() => {
        const s = document.getElementById('st-cat');
        s.value = [...s.options].find(x => /barber/i.test(x.text)).value;
        s.onchange && s.onchange();
      });
      await p.fill('#st-where', k === 'phone' ? '21.5437, 39.1728' : '25.2854, 51.5310');
      const n = W.serper.length,
        had = db.prepare('select count(*) n from searches').get().n;
      await p.click('#st-find');
      await p
        .waitForFunction(
          () =>
            /new|done|found|nothing/i.test(document.getElementById('st-status').innerText) &&
            !/Looking|Searching|Starting/i.test(document.getElementById('st-status').innerText),
          null,
          { timeout: 15000 },
        )
        .catch(() => {});
      await sleep(500);
      assert.equal(W.serper.length, n, 'paid requests');
      assert(db.prepare("select count(*) n from searches where mode='free'").get().n >= 1);
      assert(db.prepare('select count(*) n from searches').get().n > had, 'no search: ' + (await p.innerText('#st-status')));
      assert.match(await p.innerText('#st-status'), /^Done\. 4 new/);
      await shot(p, k + '-start-done');
    };
    T[k + ': a customer does not see it'] = async () => {
      const c = await signup();
      const p = await P.open(o);
      await p.cx.addInitScript(() => {
        try {
          localStorage.setItem('lh_mode', 'free');
        } catch (_) {}
      });
      await p.login(c.email);
      await p.evaluate(() => navigateTo('new-search'));
      await sleep(500);
      assert.equal(await p.isVisible('.mode-btn[data-mode=free]'), false);
      assert.equal(await p.evaluate(() => searchMode), 'efficient');
      assert.equal(await p.evaluate(() => document.getElementById('page-new-search').classList.contains('free-style')), false);
      assert(!/credit/i.test(await p.innerText('#page-new-search')), "credits are the owner's business");
    };
  }
  T['Start: a place no map knows is said in plain words'] = async () => {
    const p = await P.open(SZ.phone);
    await p.login('owner@example.com');
    await p.waitForSelector('#page-start', { state: 'visible' });
    const mine = turn.then(async () => {
      W.fetch = async u => (/nominatim/.test(u) ? { ok: true, status: 200, json: async () => [] } : null);
      await p.evaluate(() => {
        document.getElementById('st-cat').value = '';
        document.getElementById('st-custom').value = 'Barber';
      });
      await p.fill('#st-where', 'Xyzzyburg');
      await p.evaluate(() => (document.getElementById('st-free').checked = true));
      await p.evaluate(() => startFind());
      await p.waitForFunction(() => /No map knows/.test(document.getElementById('st-status').textContent), null, { timeout: 20000 });
      assert.match(await p.innerText('#st-status'), /Check the spelling, or paste a link from Google Maps\.$/);
      W.fetch = null;
    });
    turn = mine.catch(() => {});
    return mine;
  };
  await P.run('free style', T, H);
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 900));
  process.exit(1);
});
