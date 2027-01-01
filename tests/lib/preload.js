// Loaded first into a server that runs as its own program (node -r ./tests/lib/preload.js server.js): nothing outside answers.
// With a Serper key set Google finds eight businesses (each answer takes ANSWER_MS); with PayPal set a subscription's id says
// who, which plan and how it stands, and every question is written to paypal.log in the data folder.
const http = require('http'), https = require('https'), dns = require('dns'), cp = require('child_process'), fs = require('fs'), { EventEmitter } = require('events');
require('dotenv').config = () => ({});
const C = { lat: 24.82, lng: 46.64 };
const places = ['شركة الأولى للمقاولات', 'Al Noor Contracting', 'مؤسسة البناء الحديث', 'Riyadh Build Co', 'Sahara Interiors', 'Najd Contracting', 'Blue Tower Contracting', 'Oasis Works']
  .map((title, i) => ({ title, phoneNumber: '+966 55 100 000' + i, latitude: C.lat + i * .002, longitude: C.lng, cid: String(i + 1), ratingCount: 5 + i, rating: 4.2, address: 'Al Yasmin, Riyadh' }));
function outside(host, method, p, text) {
  if (host === 'google.serper.dev') return [200, p === '/search' ? { organic: [] } : { places: JSON.parse(text).page > 1 ? [] : places }];
  if (!/paypal\.com$/.test(host)) return null;
  fs.appendFileSync(process.env.DATA_DIR + '/paypal.log', `${method} ${p}\n`);
  if (/token/.test(p)) return [200, { access_token: 't', expires_in: 9999 }];
  if (/verify-webhook/.test(p)) return [200, { verification_status: JSON.parse(text).transmission_sig === 'good' ? 'SUCCESS' : 'FAILURE' }];
  if (/cancel$/.test(p)) return [204, null];
  if (/billing\/subscriptions\//.test(p)) {
    const [custom_id, plan_id, status] = Buffer.from(p.split('/').pop(), 'base64url').toString().split('|');
    return [200, { custom_id, plan_id, status, billing_info: { next_billing_time: new Date(Date.now() + 30 * 864e5).toISOString() } }];
  }
  return [200, { status: 'ACTIVE', name: 'x', url: 'u' }];
}
const quiet = ['setTimeout', 'destroy', 'abort', 'setHeader', 'setNoDelay', 'setSocketKeepAlive'];
https.request = (o, cb) => {
  const q = new EventEmitter(); let text = ''; for (const k of quiet) q[k] = () => q;
  q.write = x => { text += x; };
  q.end = () => setTimeout(() => {
    const a = outside(o.hostname || '', o.method, o.path || '', text);
    if (!a) return q.emit('error', Object.assign(new Error('offline'), { code: 'ENOTFOUND' }));
    const r = Object.assign(new EventEmitter(), { statusCode: a[0], headers: {}, setEncoding() {}, resume() {} });
    cb(r); if (a[1]) r.emit('data', JSON.stringify(a[1])); r.emit('end');
  }, +process.env.ANSWER_MS || 60);
  return q;
};
const dead = () => { const q = new EventEmitter(); for (const k of [...quiet, 'end', 'write']) q[k] = () => q; setImmediate(() => q.emit('error', Object.assign(new Error('offline'), { code: 'ENOTFOUND' }))); return q; };
const here = a => /127\.0\.0\.1|localhost/.test(String((a[0] && (a[0].href || a[0].hostname || a[0].host)) || a[0])), { get, request } = http, realFetch = globalThis.fetch;
https.get = dead;
http.get = (...a) => (here(a) ? get(...a) : dead()); http.request = (...a) => (here(a) ? request(...a) : dead());
globalThis.fetch = async (u, o) => { if (here([String(u)])) return realFetch(u, o); throw new Error('offline'); };
for (const k of ['resolve4', 'resolveMx']) dns.promises.Resolver.prototype[k] = async () => { throw Object.assign(new Error('offline'), { code: 'ENOTFOUND' }); };
const fork = cp.fork; // the free map's reader would go and fetch the real map
cp.fork = (file, ...a) => { if (/open-places-reader/.test(String(file))) throw new Error('offline'); return fork(file, ...a); };
