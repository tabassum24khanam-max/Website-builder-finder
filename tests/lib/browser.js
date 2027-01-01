// A real browser (Chromium through Playwright) on the app. Every outside address is answered here; nothing leaves the computer.
// Playwright is not part of the app: without it the screen tests are left out (see tests/README.md).
//
//   const P = await require('./lib/browser')(H.port);
//   const p = await P.open({ w: 390, h: 800 });  a new visitor in a window of that size
//   p.guest(), p.login(email)   get into the app      p.pick(kind), p.where(place)  fill in the search form
//   p.toasts(), p.text(sel)     read the page         P.errs  errors in the page    P.outside  addresses nobody answered
//   await P.run('name', { one: async () => {…}, two: … }, H)  runs these at the same time and ends the program
const { leaveOut } = require('./clean');
let chromium; try { ({ chromium } = require('playwright')); } catch { leaveOut('needs Playwright'); }

const place = (name, type, o, lat, lng) => ({ type: 'Feature', properties: { name, type, osm_value: type, country: 'Saudi Arabia', ...o }, geometry: { coordinates: [lng, lat] } });
const found = (name, addresstype, address, lat, lon, h = .05, w = .05) => ({
  name, addresstype, class: 'boundary', importance: /city|country/.test(addresstype) ? .6 : .14, namedetails: { name }, lat: String(lat), lon: String(lon),
  display_name: name + ', x', address, boundingbox: [lat - h / 2, lat + h / 2, lon - w / 2, lon + w / 2].map(String),
});
const SA = { country: 'Saudi Arabia' };
// what the map services say: suggestions while typing, and the exact look-up
const suggestions = q => q.startsWith('riy')
  ? [place('Riyadh', 'city', { state: 'Riyadh Region' }, 24.64, 46.72), place('Riyadh Street', 'street', { city: 'Jeddah' }, 21.5, 39.2), place('Al Khabra', 'district', { city: 'Riyadh Al Khabra', state: 'Al-Qassim' }, 26, 43)]
  : q.startsWith('bro') ? [place('Brooklyn', 'district', { city: 'New York', state: 'New York', country: 'United States' }, 40.65, -73.95)]
    : [place('Al Yasmin', 'street', { city: 'Riyadh' }, 24.8, 46.6)];
const lookUp = q => /yasmin/.test(q)
  ? [found('Al Yasmin District', 'suburb', { ...SA, suburb: 'Al Yasmin District', city: 'Riyadh', state: 'Riyadh Region', postcode: '13322' }, 24.817, 46.636), found('Al Yasmin', 'neighbourhood', { ...SA, city: 'Yanbu', state: 'Madinah Region' }, 24.1, 38.05)]
  : /malqa/.test(q) ? [found('Al Malqa', 'residential', { ...SA, city: 'Riyadh' }, 24.81, 46.6)]
    : /saudi/.test(q) && !/riyadh/.test(q) ? [found('Saudi Arabia', 'country', SA, 25.6, 42.3, 16, 21)]
      : /riyadh/.test(q) ? [found('Riyadh', 'city', { ...SA, city: 'Riyadh', state: 'Riyadh Region' }, 24.639, 46.716, .32, .32)] : [];
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PAYPAL = `window.paypal = { Buttons: o => ({ isEligible: () => true, render: el => {
  const b = document.createElement('button'); b.textContent = 'PayPal ' + (o.style && o.style.label || ''); b.className = 'pp';
  b.onclick = async () => { const id = await o.createSubscription({}, { subscription: { create: async a => { window.__plan = a; return window.__sub || 'S-UI'; } } }); await o.onApprove({ subscriptionID: id }, {}); };
  (typeof el === 'string' ? document.querySelector(el) : el).append(b); return Promise.resolve(); } }) };`;

const launch = async () => { try { return await chromium.launch(); } catch (e) { leaveOut('the browser of Playwright does not start: ' + e.message.split('\n')[0]); } };

module.exports = async port => {
  const br = await launch();
  // P.photon / P.nom: what was asked; P.nomDelay, P.nomDown: a slow or dead look-up; P.real: recorded answers by address
  const P = { photon: [], nom: [], errs: [], nomDelay: 0, nomDown: false, outside: [], real: null }; let n = 0;
  P.open = async (o = {}) => {
    const cx = await br.newContext({
      viewport: { width: o.w || 1200, height: o.h || 850 }, deviceScaleFactor: o.scale || 1, timezoneId: o.tz,
      extraHTTPHeaders: { 'x-real-ip': o.ip || `10.${port % 200}.${++n}.1` }, reducedMotion: o.motion ? 'no-preference' : 'reduce',
    });
    await cx.route(u => !u.href.startsWith('http://localhost:'), async r => {
      const u = r.request().url(), q = () => new URL(u).searchParams.get('q').toLowerCase();
      if (u.includes('photon.komoot.io')) { P.photon.push(u); return r.fulfill({ json: { type: 'FeatureCollection', features: suggestions(q()) } }); }
      if (u.includes('nominatim')) {
        P.nom.push(u);
        if (P.real) { if (!P.real[u]) console.log('not recorded', u); return r.fulfill({ json: P.real[u] || [] }).catch(() => {}); }
        if (P.nomDelay) await new Promise(x => setTimeout(x, P.nomDelay));
        return (P.nomDown ? r.abort() : r.fulfill({ json: lookUp(q()) })).catch(() => {});
      }
      if (u.includes('tile.openstreetmap')) return r.fulfill({ contentType: 'image/png', body: PIXEL });
      if (u.includes('paypal.com/sdk')) return r.fulfill({ contentType: 'text/javascript', body: PAYPAL });
      if (/google\.com\/maps|maps\.google/.test(u)) return r.fulfill({ contentType: 'text/html', body: '<p>map</p>' });
      if (/fonts\.(googleapis|gstatic)/.test(u)) return r.fulfill({ contentType: 'text/css', body: '' });
      P.outside.push(u); return r.abort();
    });
    const pg = await cx.newPage(); pg.setDefaultTimeout(12000); pg.on('pageerror', e => P.errs.push(e.message));
    pg.dialogs = []; pg.answer = true; pg.on('dialog', d => { pg.dialogs.push(d.message()); pg.answer ? d.accept() : d.dismiss(); });
    return Object.assign(pg, {
      cx, B: `http://localhost:${port}`,
      toasts: () => pg.evaluate(() => document.querySelector('#toast-container, .toast-container')?.innerText || ''),
      guest: async () => { await pg.goto(pg.B); await pg.click('.landing-hero >> text=Try 5 searches free'); await pg.waitForSelector('#page-new-search', { state: 'visible' }); },
      where: async t => { await pg.click('#location-input'); await pg.fill('#location-input', ''); await pg.type('#location-input', t, { delay: 15 }); },
      pick: t => pg.fill('#custom-category', t),
      text: s => pg.innerText(s),
      login: async (email, password = 'testpassword123') => { const r = await cx.request.post(pg.B + '/api/auth/login', { data: { email, password } }); if (!r.ok()) throw new Error('login ' + await r.text()); await pg.goto(pg.B); },
    });
  };
  P.close = () => br.close();
  P.run = async (name, tests, H) => {
    let bad = 0;
    const lines = await Promise.all(Object.entries(tests).map(async ([k, f]) => {
      const t = Date.now();
      try { await f(); return `  ok   ${k} (${Date.now() - t} ms)`; } catch (e) { bad++; return `  FAIL ${k}: ${e.stack.split('\n').slice(0, 4).join(' | ').slice(0, 700)}`; }
    }));
    console.log(lines.join('\n'));
    if (P.errs.length) { bad++; console.log('  FAIL errors in the page:', [...new Set(P.errs)].slice(0, 8)); }
    if (P.outside.length) console.log('outside:', [...new Set(P.outside)].slice(0, 8));
    const logged = H.errs.filter(e => !/Email not|mail/i.test(e)); if (logged.length) console.log('server errors:', logged.slice(0, 6));
    await P.close(); process.exit(bad ? 1 : 0);
  };
  return P;
};
Object.assign(module.exports, { chromium, launch });
