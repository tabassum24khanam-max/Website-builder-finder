// Names and web addresses: the Latin spelling from the free map, and social names learned from the look-up. All answers made up.
const assert = require('assert');
require('./lib/clean').alone('names-and-handles');
const R = '../agent/',
  own = require(R + 'own-site'),
  dns = require('dns');
const pages = {},
  asked = [];
let dnsAsked = 0;
const real = require(R + 'util');
dns.promises.Resolver.prototype.resolve4 = async h => {
  dnsAsked++;
  if (pages[h] !== undefined) return ['1.2.3.4'];
  throw Object.assign(new Error('x'), { code: 'ENOTFOUND' });
};
const http = require('http'),
  https = require('https'),
  { EventEmitter } = require('events');
const get = (u, o, cb) => {
  const url = new URL(u),
    q = new EventEmitter();
  q.setTimeout = (ms, f) => {
    q.t = setTimeout(f, Math.min(ms, 300));
  };
  q.destroy = () => {};
  asked.push(url.hostname);
  setTimeout(() => {
    let p = pages[url.hostname];
    if (typeof p === 'function') p = p(url);
    if (p === null || p === undefined) return p === null ? null : q.emit('error', new Error('no'));
    clearTimeout(q.t);
    const r = new EventEmitter();
    r.statusCode = 200;
    r.headers = {};
    r.setEncoding = () => {};
    r.resume = () => {};
    r.destroy = () => {};
    cb(r);
    r.emit('data', p);
    r.emit('end');
  }, 5);
  return q;
};
https.get = get;
http.get = get;
const op = require(R + 'open-places');
let map = null;
op.match = async () => map;
const { freeCheck, siteOfHandle } = require(R + 'free-check'),
  place = { location: 'Al Malqa, Riyadh', country: 'Saudi Arabia' };
const site = (name, extra = '') =>
  `<html><head><title>${name}</title></head><body>${('مطعم في الرياض ' + name + ' restaurant menu grill ').repeat(12)} ${extra}</body></html>`;
(async () => {
  const b = (name, x) => ({
    name,
    phone: '+966 55 111 2233',
    lat: 24.8 + Math.random() / 5,
    lng: 46.6,
    searchedCategory: 'Restaurants',
    category: 'Restaurant',
    website: null,
    instagramHint: null,
    ...x,
  });
  pages['avindar.net'] = site('Avindar', 'call 0551112233');
  map = { website: null, instagram: null, tiktok: null, chain: false, phone: null, latin: 'Avindar lounge' };
  assert.equal((await freeCheck(b('افندار'), place)).website, 'https://avindar.net/', 'Latin spelling from the free map');
  map = null;
  const x = b('افندار');
  let r = await freeCheck(x, place);
  assert.equal(r.website, null);
  assert.equal(r.handle, null);
  assert.equal((await siteOfHandle(x, 'avindar_6', place)).website, 'https://avindar.net/', 'social name learned later');
  let n = asked.length;
  assert.equal((await siteOfHandle(x, 'avindar_6', place)).website, 'https://avindar.net/');
  assert.equal(asked.length, n, 'remembered');
  // somebody else's website under that name
  pages['zahra.com'] = site('Zahra Paris', 'boutique de fleurs +33 1 22 33 44 55');
  assert.ok(!(await siteOfHandle(b('مطعم زهرة الوادي'), 'zahra', place)).website, 'a stranger');
  // names already tried are not asked again
  const y = b('Lamsa Grill');
  await freeCheck(y, place);
  n = dnsAsked;
  await siteOfHandle(y, 'lamsagrill', place);
  assert.ok(dnsAsked - n <= 4, 'only what is new: ' + (dnsAsked - n));
  // a website that does not answer today may answer tomorrow: remembered for today only
  pages['sufra.com'] = null;
  const z = b('Sufra');
  r = await freeCheck(z, place);
  assert.equal(r.website, null);
  n = asked.length;
  await freeCheck(z, place);
  assert.equal(asked.length, n, 'not asked twice the same day');
  const D = Date;
  const later = D.now() + 25 * 36e5;
  global.Date = class extends D {
    constructor(...a) {
      super(...(a.length ? a : [later]));
    }
    static now() {
      return later;
    }
  };
  pages['sufra.com'] = site('Sufra', 'call 0551112233');
  assert.equal((await freeCheck(z, place)).website, 'https://sufra.com/', 'asked again the next day');
  global.Date = D;
  console.log('ok');
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
