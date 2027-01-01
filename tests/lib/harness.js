// The whole app inside this process. Everything outside is made up here: Google (Serper), PayPal, the AI, mail, maps, websites, DNS.
// Nothing reaches the internet and no credits are spent.
//
//   const H = await require('./lib/harness')('name', { SOME_SETTING: '1' });
//   H.W        what the outside world answers, and what it was asked (see below)
//   H.signup() a new customer: c.get / c.post / c.put / c.del, c.id, c.email      H.owner  the owner, logged in
//   H.mk(ip)   a visitor without an account      H.db  the database      H.set(c, {...}) / H.row(c)  a customer's plan
//   H.hook(type, resource)  a notice from PayPal      H.errs  errors the server logged      H.port, H.D (data folder)
const https = require('https'), http = require('http'), dns = require('dns'), { EventEmitter } = require('events');
const { APP, alone } = require('./clean');

module.exports = async (name, env = {}) => {
  const R = APP + '/', D = alone(name);
  Object.assign(process.env, {
    DATA_DIR: D, PORT: '0', NODE_ENV: 'test', RAILWAY_PROJECT_ID: 'x', APP_BASE_URL: 'https://app.example',
    OWNER_EMAIL: 'owner@example.com', OWNER_PASSWORD: 'testpassword123', SERPER_API_KEY: 'f',
    PAYPAL_MODE: 'live', PAYPAL_CLIENT_ID: 'x', PAYPAL_CLIENT_SECRET: 'y', PAYPAL_PLAN_ID_STARTER: 'P-S', PAYPAL_PLAN_ID_PRO: 'P-P', PAYPAL_WEBHOOK_ID: 'w',
  }, env);

  const W = {
    // Google through Serper: W.places (or W.maps) are the businesses, W.search(question) answers a web search
    serper: [], places: null, search: null, serperDelay: 20, serper404: null,
    // PayPal: subscriptions, payments, notices set up; W.fail = { 'POST /v1/…': 500 }, W.down = true
    subs: new Map(), tx: new Map(), hooks: [], log: [], raw: null, down: false, fail: {},
    // websites: W.sites['shop.com'] = '<html>…' (or a function, or { status, html, location }); W.mx = mail servers
    sites: {}, mx: {}, pages: [], names: 0, pageDelay: 3, dnsDelay: 1, dnsDown: false,
    // everything else the app fetches: W.fetch(url, options) may answer
    fetches: [], fetch: null,
    // the free map
    free: { match: async () => null, nearby: async () => [] },
  };
  const C = { lat: 24.82, lng: 46.64 };
  W.maps = ['شركة الأولى للمقاولات', 'Al Noor Contracting', 'Riyadh Build Co', 'Sahara Interiors', 'Najd Contracting', 'Blue Tower Contracting', 'Oasis Works']
    .map((title, i) => ({ title, phoneNumber: '+966 55 100 000' + i, latitude: C.lat + i * .002, longitude: C.lng, cid: String(i + 1), ratingCount: 5 + i, rating: 4.2, address: 'Al Yasmin, Riyadh' }));

  const nothing = () => {};
  const answer = (cb, status, body, headers = {}) => {
    const r = Object.assign(new EventEmitter(), { statusCode: status, headers, setEncoding: nothing, resume: nothing, destroy: nothing });
    cb(r); if (body) r.emit('data', body); r.emit('end'); r.emit('close');
  };
  function paypal(method, p, text) {
    const id = p.split('/')[4], last = p.split('/').pop();
    if (/token/.test(p)) return { access_token: 't', expires_in: 9999 };
    if (/verify-webhook/.test(p)) {
      W.raw = text.slice(text.indexOf('"webhook_event":') + 16, -1);
      return { verification_status: JSON.parse(text).transmission_sig === 'good' ? 'SUCCESS' : 'FAILURE' };
    }
    if (/\/v1\/notifications\/webhooks\/?/.test(p)) {
      if (method === 'GET') return /webhooks\/.+/.test(p) ? W.hooks[0] : { webhooks: W.hooks };
      const j = JSON.parse(text);
      if (method === 'POST') { const h = { id: 'WH' + (W.hooks.length + 1), ...j }; W.hooks.push(h); return h; }
      W.hooks[0].event_types = j[0].value; return W.hooks[0];
    }
    if (/transactions/.test(p)) return { transactions: W.tx.get(id) || [] };
    if (/refund$/.test(p)) { W.refunded = (W.refunded || []).concat(p); return { id: 'R1' }; }
    if (/cancel$/.test(p)) {
      const s = W.subs.get(id);
      if (!s) return [404, { message: 'nf' }];
      if (s.status !== 'ACTIVE') return [422, { message: 'not active' }];
      s.status = 'CANCELLED'; return [204, null];
    }
    if (/billing\/subscriptions\//.test(p)) return W.subs.get(last) || [404, { message: 'nf' }];
    if (/payments\/sale\//.test(p)) return { billing_agreement_id: W.saleSub };
    if (method === 'POST') return { id: /product/.test(p) ? 'PROD' : 'P-NEW-' + JSON.parse(text).name.split(' ').pop() };
    return { status: 'ACTIVE', name: 'x' };
  }
  https.request = (o, cb) => {
    const q = new EventEmitter(), parts = []; let dead = false;
    q.write = x => parts.push(Buffer.from(x));
    q.setTimeout = q.setHeader = q.setNoDelay = q.setSocketKeepAlive = nothing;
    q.destroy = q.abort = () => { dead = true; setImmediate(() => q.emit('close')); };
    q.end = () => setTimeout(() => {
      if (dead) return;
      const text = Buffer.concat(parts).toString(), host = o.hostname || '', p = o.path || '';
      let out, status = 200;
      if (host === 'google.serper.dev') {
        const j = JSON.parse(text); W.serper.push([p, j]);
        if (W.serper404 && W.serper404.test(p)) return q.emit('error', new Error('down'));
        out = p === '/search' ? (W.search ? W.search(j.q) : { organic: [] }) : { places: j.page > 1 ? [] : (W.places || W.maps) };
      } else if (/paypal\.com$/.test(host)) {
        W.log.push(o.method + ' ' + p);
        if (W.down) return q.emit('error', new Error('paypal down'));
        const f = Object.entries(W.fail).find(([k]) => (o.method + ' ' + p).includes(k));
        out = f ? [f[1], { message: 'mock ' + f[1] }] : paypal(o.method, p, text);
        if (Array.isArray(out)) [status, out] = out;
      } else return q.emit('error', new Error('offline ' + host));
      answer(cb, status, out && JSON.stringify(out)); q.emit('close');
    }, /serper/.test(o.hostname) ? W.serperDelay : 3);
    return q;
  };

  const broken = code => Object.assign(new Error(code), { code }), names = dns.promises.Resolver.prototype;
  names.resolveMx = async h => {
    if (W.dnsDown) throw broken('ETIMEOUT');
    if (W.mx[h]) return [{ exchange: 'mx.' + h, priority: 1 }];
    throw broken(W.sites[h] !== undefined ? 'ENODATA' : 'ENOTFOUND');
  };
  names.resolve4 = async h => {
    W.names++; await new Promise(r => setTimeout(r, W.dnsDelay));
    if (W.dnsDown) throw broken('ETIMEOUT');
    if (W.sites[h] !== undefined) return ['93.184.216.34'];
    throw broken('ENOTFOUND');
  };
  const page = (u, o, cb) => {
    const q = new EventEmitter(); q.setTimeout = q.destroy = q.end = nothing;
    let x; try { x = new URL(u); } catch { /* not an address */ }
    const site = x && (W.sites[x.hostname] ?? W.sites[x.hostname.replace(/^www\./, '')]);
    if (site === undefined || site === null) { setImmediate(() => q.emit('error', new Error('offline'))); return q; }
    W.pages.push(u);
    setTimeout(() => {
      let a = typeof site === 'function' ? site(x) : site; if (typeof a === 'string') a = { status: 200, html: a };
      answer(cb, a.status, a.html || '', a.location ? { location: a.location } : {});
    }, W.pageDelay);
    return q;
  };
  const realGet = http.get, here = u => /127\.0\.0\.1|localhost/.test(String(u && u.href || u)) || (typeof u === 'object' && !(u instanceof URL));
  https.get = page; http.get = (u, ...a) => (here(u) ? realGet(u, ...a) : page(u, ...a));
  globalThis.fetch = async (u, o) => { W.fetches.push(String(u)); const r = W.fetch && await W.fetch(String(u), o); if (r) return r; throw new Error('offline'); };
  const map = require(R + 'agent/open-places');
  map.match = (...a) => W.free.match(...a); map.nearby = (...a) => W.free.nearby(...a); map.warm = nothing;

  // start the app; what it says while starting is kept in H.boot, its errors in H.errs
  const errs = [], boot = [], log = console.log;
  process.prependListener('uncaughtException', e => process.stdout.write('UNCAUGHT ' + e.stack + '\n'));
  console.error = (...a) => { errs.push(a.map(String).join(' ')); };
  console.log = (...a) => boot.push(a.join(' '));
  const srv = require(R + 'server.js');
  await new Promise(r => (srv.server.listening ? r() : srv.server.once('listening', r)));
  await new Promise(r => setTimeout(r, 60));
  console.log = log;
  const port = srv.server.address().port, { db } = require(R + 'db');

  const mk = ip => {
    const jar = {};
    const call = (method, path, body, headers = {}) => new Promise((res, rej) => {
      const raw = Buffer.isBuffer(body) ? body : body === undefined ? null : Buffer.from(JSON.stringify(body));
      const cookie = Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ');
      const q = http.request({ port, method, path, headers: { ...(raw && { 'content-type': 'application/json', 'content-length': raw.length }), 'x-real-ip': ip || '5.5.5.5', cookie, ...headers } }, r => {
        const parts = [];
        for (const c of r.headers['set-cookie'] || []) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
        r.on('data', c => parts.push(c));
        r.on('end', () => { const buf = Buffer.concat(parts); let json = null; try { json = JSON.parse(buf); } catch { /* a file or a page */ } res({ status: r.statusCode, json, text: buf.toString(), buf, headers: r.headers }); });
      });
      q.on('error', rej); if (raw) q.write(raw); q.end();
    });
    return Object.assign(call, { jar, get: (p, h) => call('GET', p, undefined, h), post: (p, b = {}, h) => call('POST', p, b, h), put: (p, b) => call('PUT', p, b), del: (p, b = {}) => call('DELETE', p, b) });
  };
  let n = 0;
  const signup = async ip => {
    const c = mk(ip || `9.9.${++n}.1`), r = await c.post('/api/auth/signup', { email: `u${n}-${name}@example.com`, password: 'testpassword123' });
    if (r.status !== 200) throw new Error('signup ' + r.text);
    c.id = r.json.user.id; c.email = r.json.user.email; return c;
  };
  const owner = mk('1.1.1.1'), l = await owner.post('/api/auth/login', { email: 'owner@example.com', password: 'testpassword123' });
  if (l.status !== 200) throw new Error('owner ' + l.text);
  owner.id = l.json.user.id;

  return {
    W, db, mk, signup, owner, errs, boot, srv, port, R, D,
    hook: (event_type, resource, sig = 'good') => mk('66.66.66.66').post('/api/billing/webhook', { event_type, resource }, { 'paypal-transmission-sig': sig }),
    days: n => new Date(Date.now() + n * 864e5).toISOString(),
    row: u => db.prepare('select * from subscriptions where user_id=?').get(u.id || u),
    set: (u, o) => db.prepare(`update subscriptions set ${Object.keys(o).map(k => k + '=@' + k).join(',')} where user_id=@u`).run({ ...o, u: u.id }),
    sleep: ms => new Promise(r => setTimeout(r, ms)),
  };
};
