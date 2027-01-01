// agent/util.js — shared helpers: hard timeouts, safe HTTP, Serper calls, and
// text extraction (phones, emails, Instagram handles, follower counts).
// Centralized here so every network call has a timeout and we never duplicate
// (or forget) the redirect cap that previously let requests hang forever.

const https = require('https');
const http = require('http');
const net = require('net');
const dns = require('dns');
const { handleFits } = require('./identity');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// ── Timeouts ─────────────────────────────────────────────────────────────────

// Race a promise against a timer. On timeout (or rejection) resolve to `fallback`
// so a single slow/dead step can never block the pipeline.
function withTimeout(promise, ms, fallback = null) {
  let timer;
  const guard = new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([
    Promise.resolve(promise).then(v => { clearTimeout(timer); return v; })
                            .catch(() => { clearTimeout(timer); return fallback; }),
    guard,
  ]);
}

const delay = (ms) => new Promise(r => setTimeout(r, ms));

// Great-circle distance in km between two lat/lng points. Used to hard-filter
// discovery results to the searched locality (Serper returns nationwide matches
// for a bare zip — this is what keeps Dammam out of a Riyadh search).
function haversineKm(lat1, lng1, lat2, lng2) {
  if ([lat1, lng1, lat2, lng2].some(v => typeof v !== 'number' || isNaN(v))) return Infinity;
  const R = 6371, toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ── HTTP GET (redirect-capped, byte-capped, timed) ───────────────────────────

// The addresses to read come from listings and pages anyone can edit, so only
// the public internet is allowed: never this server itself, its private network
// or the cloud's internal addresses.
const PRIVATE = new net.BlockList();
for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) PRIVATE.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) PRIVATE.addSubnet(ip, bits, 'ipv6');
const isPrivate = (ip) => PRIVATE.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4');
function publicLookup(host, opts, cb) {
  dns.lookup(host, opts, (err, found, family) => {
    if (!err && [].concat(found).some(a => isPrivate(a.address || a))) err = new Error('private address');
    cb(err, found, family);
  });
}

// `full: true` answers { url, status, html }: where the redirects ended matters when
// a page is checked for whose it is.
function httpGet(url, { timeoutMs = 8000, maxRedirects = 4, maxBytes = 250000, headers = {}, full = false } = {}) {
  return new Promise((resolve, reject) => {
    let redirects = 0;
    const go = (u) => {
      let lib;
      try {
        lib = u.startsWith('https') ? https : http;
        const ip = new URL(u).hostname.replace(/^\[|\]$/g, ''); // a bare address never reaches the lookup
        if (net.isIP(ip) && isPrivate(ip)) return reject(new Error('private address'));
      } catch { return reject(new Error('bad url')); }
      let req;
      try {
        req = lib.get(u, { lookup: publicLookup, headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9', ...headers } }, res => {
          if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
            res.resume();
            if (redirects++ >= maxRedirects) return reject(new Error('too many redirects'));
            let next = res.headers.location;
            try { next = new URL(next, u).href; } catch {}
            return go(next);
          }
          let data = '';
          res.setEncoding('utf8');
          res.on('data', c => { data += c; if (data.length > maxBytes) res.destroy(); });
          const done = () => resolve(full ? { url: u, status: res.statusCode, html: data } : data);
          res.on('end', done);
          res.on('close', done);
        });
      } catch (e) { return reject(e); }
      req.on('error', reject);
      req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error('timeout')); });
    };
    go(url);
  });
}

// ── Serper POST (single, timeout-guarded entry point) ────────────────────────
// /search calls degrade automatically to a FREE engine (DuckDuckGo/Bing via the
// r.jina.ai reader — see free-search.js) when Serper fails (no credits, no key,
// network). The fallback returns the same { organic: [...] } shape, so every
// consumer (AI agent, IG/TikTok finders, backfill, phone agent) keeps working.
// /places has no free equivalent here — discovery falls back to OSM instead.

function serperRaw(path, body, apiKey, timeoutMs = 12000, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new Error('cancelled'));
    // Stop pressed / target reached: cut the request off instead of waiting for it.
    // e.sent: it was already on the wire (probably charged).
    const onAbort = () => { req.destroy(); reject(Object.assign(new Error('cancelled'), { sent: true })); };
    const data = JSON.stringify(body);
    const req = https.request({
      hostname: 'google.serper.dev', path, method: 'POST',
      headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
    }, res => {
      let d = '';
      res.setEncoding('utf8'); // decode multi-byte (Arabic) characters safely across chunks
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const j = JSON.parse(d);
          if (j.message && !j.places && !j.organic && !j.knowledgeGraph) return reject(new Error(j.message));
          resolve(j);
        } catch (e) { reject(new Error('serper parse error: ' + d.slice(0, 120))); }
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error('serper timeout')); });
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
      req.on('close', () => signal.removeEventListener('abort', onAbort));
    }
    req.write(data);
    req.end();
  });
}

// What a request costs when the answer does not say: a map view of 20 places is 3
// credits, a normal search 1 (2 for more than ten results).
const priceOf = (path, body) => (path === '/maps' ? 3 : path === '/search' && (body.num || 10) > 10 ? 2 : 1);

async function serper(path, body, apiKey, timeoutMs = 12000, opts = {}) {
  // Try every healthy account in the pool (SERPER_API_KEY, SERPER_API_KEY_2, ...)
  // before degrading — see serper-pool.js. Falls back to just `apiKey` alone
  // when no pool is configured, so single-key setups behave exactly as before.
  const { loadKeys, healthyKeys, markDead, isQuotaOrAuthError } = require('./serper-pool');
  const meter = require('./meter');
  const ctx = meter.current();
  // A stopped search must not start any new (paid) request.
  if (ctx && ctx.cancelled()) throw new Error('cancelled');
  // Memory: the same request answered before (any customer) costs nothing.
  // `opts.about` says what is asked in a way that does not depend on the wording.
  const memory = require('./memory');
  const bypass = !!(opts.fresh || (ctx && ctx.fresh));
  if (!bypass) {
    const hit = memory.getSerper(path, body, opts.about);
    if (hit) { meter.addMemoryHit(hit.credits); return { ...hit.data, _ageMs: hit.ageMs }; }
  }
  if (opts.memoryOnly) throw new Error('not remembered');
  // When keys are configured, only HEALTHY ones are tried — if every one is
  // benched (out of credit), skip Serper entirely and use the free fallback
  // instead of hammering dead keys. A benched key is retried after 30 minutes.
  // The same when this customer has reached the month's safety limit (searchStyle in db/tiers.js).
  const configured = loadKeys().length > 0, overLimit = meter.isOverLimit(path);
  const keysToTry = overLimit ? [] : configured ? healthyKeys() : (apiKey ? [apiKey] : []);

  let lastErr = keysToTry.length ? null : new Error(overLimit ? 'nothing may be spent on this search' : configured ? 'all Serper keys are out of credit' : 'no serper key');
  for (const key of keysToTry) {
    try {
      const out = await serperRaw(path, body, key, timeoutMs, ctx ? ctx.ac.signal : null);
      // Count what Serper itself reports it charged (falls back to an estimate).
      const reported = out && typeof out.credits === 'number' ? out.credits : priceOf(path, body);
      meter.addSerper(reported, false);
      memory.putSerper(path, body, out, reported, opts.about); // a fresh answer also refreshes what is remembered
      return out;
    } catch (e) {
      if (e && e.message === 'cancelled') { if (e.sent) meter.addSerper(priceOf(path, body), false); throw e; } // not the key's fault; a request already sent is counted as charged
      lastErr = e;
      if (isQuotaOrAuthError(e.message)) {
        if (configured) markDead(key, e.message); // single key included, so the dashboard + low-key alert are truthful
        continue; // spent/invalid — try the next account, if any
      }
      break; // network/timeout error — not the key's fault, no point rotating
    }
  }

  // (Not at a customer's safety limit: it answers one question at a time, a whole search would crawl.)
  if (path === '/search' && !overLimit) {
    try {
      const { freeSearch } = require('./free-search'); // lazy: avoids require cycles
      const r = await freeSearch(String(body.q || ''), { num: body.num || 10 });
      if (r.organic.length) { meter.addSerper(0, true); return { organic: r.organic, _free: r.source }; }
    } catch {}
  }
  throw lastErr;
}

// ── Name normalization (for matching handles / domains to a business) ────────

const STOPWORDS = /\b(cafe|caffe|coffee|coffeehouse|roastery|roasters|restaurant|resto|bistro|kitchen|grill|bakery|patisserie|sweets|shop|store|salon|barber|barbershop|gym|fitness|club|spa|clinic|dental|dentist|pharmacy|hotel|boutique|the|and|of|for|sa|ksa|uae|llc|co|company|est|trading|group|official)\b/gi;

// Strips punctuation, Arabic (\w is ASCII-only in JS), and generic words, leaving
// the distinctive latin core of a name, e.g. "WOODS Cafe & Roastery" → "woods".
function normalizeForMatch(name) {
  return (name || '').toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(STOPWORDS, ' ')
    .replace(/\s+/g, '')
    .trim();
}

// ── URL helpers ──────────────────────────────────────────────────────────────

function cleanUrl(u) {
  if (!u) return null;
  let s = String(u).trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try { new URL(s); return s.split('#')[0]; } catch { return null; }
}

// Pages that are not a website of the business's own: social pages, maps, delivery
// apps, directories, menu and booking pages, link lists, short links. The names are
// looked for at the start of a part of the host ("www.x.com"), because "x.com" is
// also the end of medex.com and "hotels.com" the end of rosehotels.com.
const NOT_OWN_SITE = [
  // social and chat
  'instagram.com facebook.com fb.com fb.me tiktok.com linkedin.com youtube.com youtu.be twitter.com x.com t.co snapchat.com pinterest. threads.net threads.com whatsapp.com wa.me wa.link t.me telegram.',
  // maps and short links
  'maps.google goo.gl maps.app g.page g.co share.google maps.apple.com waze.com 2gis. bit.ly tinyurl. cutt.ly rb.gy shorturl.at qrco.de me-qr.com scan.page',
  // link lists
  'linktr.ee linkin.bio beacons.ai taplink. bio.link lnk.bio solo.to msha.ke heylink.me campsite.bio allmylinks.com linkpop.com bento.me flow.page smart.link popl.co apps.apple.com play.google.com',
  // delivery, menus, ordering, table and appointment booking
  'zomato. opentable. grubhub. doordash. ubereats. deliveroo. talabat. hungerstation. jahez. chefz. thechefz. toyou. mrsool. swiggy. district.in noon.com amazon. careem. keeta. order.online toasttab.com chownow.com slicelife.com menufy.com beyondmenu.com seamless.com postmates.com allmenus.com zmenu.com singleplatform.com menupages. gloriafood.com flipdish. chatfood.io foodbit.io taker.io foodics. finedinemenu. easymenu. yallaqrcodes. omegasoftware. the-fork. thefork. resy.com sevenrooms.com booking.com agoda. expedia. hotels.com square.site glossgenius.com booksy. fresha. treatwell. vagaro.com setmore.com calendly.com styleseat.com zocdoc.com vezeeta.com booker.com mytime.com mysalononline.com order.sa',
  // directories and guides
  'tripadvisor. yelp. foursquare. trustpilot. wikipedia.org wikiwand. wikidata. justdial. sulekha. wafyapp. mexil. wheree. near-place. top10place. places-world. goto-where. mahally. mat3am. ksarestaurant. eyeofriyadh. cafesriyadh. saudicoffeecrafters. wanderboat. wanderlog. welcomesaudi. safarway. timeoutriyadh. whatsonsaudiarabia. qavashop. daymarkcoffeeguide. houseofsaud. restaurantji. maroof.sa sites.google.com houzz. angi.com homeadvisor. bbb.org thumbtack. buildzoom. porch.com nextdoor. yellowpages. manta.com directoryksa. saudiayp. leadstal. gludo. protenders. opensooq. mourjan. haraj.com yango.com business.site negocio.site localo.site hub.biz',
].join(' ').split(' ').map(n => n.replace(/\./g, '\\.') + (n.endsWith('.') ? '' : '(?![\\w-])')); // "yelp." is any yelp.…, "x.com" only that
const SOCIAL_OR_DIRECTORY = new RegExp('^(?:https?:)?(?://)?(?:[^/?#]*[.@])?(?:' + NOT_OWN_SITE.join('|')
  + '|google\\.[a-z.]+/maps|restaurants?-(?:world|guide)\\.|menu-[a-z-]+\\.|restaurant-?guru\\.)', 'i');

// A Maps "website" that is really a WhatsApp chat link carries the business's
// own number (first-party) — keep it instead of throwing it away.
function whatsappPhoneFromUrl(url) {
  const m = String(url || '').match(/(?:wa\.me\/|whatsapp\.com\/send\/?\?(?:[^#]*&)?phone=|whatsapp\.com\/send\?phone=)\+?(\d{8,15})/i);
  return m ? '+' + m[1] : null;
}

// Distinctive part of an Arabic business name: drops the legal/generic words
// (مؤسسة، شركة، مكتب، للمقاولات، للعطور ...) so "مؤسسة أبو خلود للمقاولات" →
// ["أبو","خلود"]. Used to match a search result's title to the business when
// the name has no Latin letters to compare against a domain.
const AR_GENERIC = new Set(['مؤسسة','موسسة','شركة','شركه','مكتب','مجموعة','مجموعه','محل','محلات','معرض','مركز','دار',
  'مقاولات','للمقاولات','والمقاولات','المقاولات','عامة','العامة','عامه','العامه','للتجارة','التجارية','للتجارة','والتجارة',
  'المحدودة','محدودة','ذات','المسؤولية','مسؤولية','للعطور','عطور','العطور','والعطور','للعود','عود','العود','والبخور','للاستشارات',
  'استشارات','الاستشارات','الهندسية','هندسية','هندسي','الهندسي','للهندسة','الهندسة','المعمارية','معمارية','معماري','للتصميم',
  'تصميم','التصميم','والديكور','ديكور','الرياض','بالرياض','فرع','و','في','من','ال']);
function arabicNameTokens(name) {
  return String(name || '').replace(/[^\u0600-\u06FF\s]/g, ' ').split(/\s+/)
    .map(w => w.replace(/[ًٌٍَُِّْـ]/g, '').trim())
    .filter(w => w.length >= 2 && !AR_GENERIC.has(w));
}

// "7ribs.redro.menu": a page on a menu service. "7ribs.menu" would be their own.
const MENU_SERVICE = /^(?:https?:)?(?:\/\/)?(?!www\.)[^./?#]+\.[^./?#]+\.menu(?=[/?#:]|$)/i;
function isSocialOrDirectory(url) {
  const u = String(url || '').trim().slice(0, 400);
  return SOCIAL_OR_DIRECTORY.test(u) || MENU_SERVICE.test(u);
}

// A business's own Google Maps listing / knowledge graph sometimes has
// nothing but an Instagram or TikTok link where the "website" field goes
// (small businesses that never built a site). That link is FIRST-PARTY data
// straight from the business's own profile — not a search-result guess — so
// unlike snippet matches it doesn't need name verification, and it must
// never be stored as `website` (that would wrongly mark them as already
// having a site). Pull the handle out instead.
const IG_RESERVED_HOSTS = new Set(['p', 'reel', 'reels', 'tv', 'stories', 'explore', 'accounts', 'about', 'help', 'legal', 'press', 'api', 'blog', 'developers', 'privacy', 'safety', 'support', 'directory', 'challenge', 'popular', 'web', 'emails', 'session']);
const TT_RESERVED_HOSTS = new Set(['video', 'tag', 'music', 'discover', 'foryou', 'following', 'live', 'explore', 'search', 'about', 'legal', 'business', 'upload', 'login']);
function extractSocialHandle(url) {
  if (!url) return null;
  const im = url.match(/instagram\.com\/([A-Za-z0-9._]{2,30})\/?/i);
  if (im && !IG_RESERVED_HOSTS.has(im[1].toLowerCase())) return { platform: 'instagram', handle: im[1] };
  const tm = url.match(/tiktok\.com\/@([A-Za-z0-9._]{2,30})/i);
  if (tm && !TT_RESERVED_HOSTS.has(tm[1].toLowerCase())) return { platform: 'tiktok', handle: tm[1] };
  return null;
}

// Their page on Facebook, however the link is written: "https://m.facebook.com/salon.rosa/?ref=page"
// → https://www.facebook.com/salon.rosa. Null for a post, a group, a share button …
const NOT_A_PAGE = new Set(('sharer sharer.php share share.php groups events watch login login.php hashtag dialog plugins help policies policy.php marketplace photo photo.php photos story.php ' +
  'permalink.php tr media reel reels search privacy legal about home.php l.php ads business gaming settings stories notes videos profile.php pages people').split(' '));
function facebookPage(url) {
  let u; try { u = new URL(cleanUrl(url)); } catch (_) { return null; }
  if (!/(?:^|\.)(?:facebook\.com|fb\.com|fb\.me)$/i.test(u.hostname)) return null;
  const parts = u.pathname.split('/').filter(Boolean), first = String(parts[0] || '').toLowerCase();
  const id = first === 'profile.php' ? u.searchParams.get('id')
    : ['pages', 'people', 'p'].includes(first) ? (parts.slice(1).join('/').match(/(\d{6,20})$/) || [])[1]
      : first === 'pg' ? parts[1] : (String(parts[0] || '').match(/-(\d{8,20})$/) || [null, parts[0]])[1]; // "Salon-Rosa-104857600000"
  return id && /^[A-Za-z0-9.]{3,80}$/.test(id) && !NOT_A_PAGE.has(id.toLowerCase()) ? `https://www.facebook.com/${id}` : null;
}

// Which account is a search result about? Its link says it, or for a reel or a post the title,
// "Name (@handle)". Only on the network asked for: an Instagram account says nothing about TikTok.
const NETWORK = { instagram: /(?:^|\.)(?:instagram\.com|threads\.(?:net|com))$/i, tiktok: /(?:^|\.)tiktok\.com$/i };
function handleIn(result, network) {
  const { title = '', snippet = '', link = '' } = result || {}, own = extractSocialHandle(link);
  if (own) return own.platform === network ? own.handle : null;
  let host = ''; try { host = new URL(link).hostname; } catch (_) {}
  const other = Object.keys(NETWORK).some(n => n !== network && NETWORK[n].test(host));
  if (other || (!NETWORK[network].test(host) && !new RegExp(network, 'i').test(title))) return null;
  const m = `${title} ${snippet}`.match(/\(@([A-Za-z0-9._]{2,30})\)/);
  return m ? m[1] : null;
}

// ccTLD sanity for website matching: a cafe in Riyadh does not own
// wisdom-cafe.com.au — a country-code TLD that belongs to a DIFFERENT country
// than the business disqualifies the domain. Generic TLDs (.com/.net/.cafe/…)
// and ccTLDs used generically on the open web (.io/.co/.me/.ai/…) always pass.
const GENERIC_CCTLDS = new Set(['io', 'co', 'me', 'tv', 'ai', 'app', 'dev', 'sh', 'cc', 'ws', 'fm', 'to', 'gg', 'so', 'la', 'st', 'vc']);
function tldCountryConflict(url, countryCode) {
  if (!url || !countryCode) return false;
  try {
    const host = new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url).hostname.toLowerCase();
    const m = host.match(/\.([a-z]{2})$/);
    if (!m || GENERIC_CCTLDS.has(m[1])) return false;
    const cc = m[1] === 'uk' ? 'gb' : m[1];
    return cc !== countryCode.toLowerCase();
  } catch { return false; }
}

// ── Phone extraction ─────────────────────────────────────────────────────────

// Pull plausible phone numbers out of free text (search snippets, HTML).
// Validates by digit count (8–15) so review counts, prices, IDs, and years are
// not mistaken for phones. Returns numbers in the order they appear.
function extractPhones(text) {
  if (!text) return [];
  const out = [];
  const seen = new Set();
  const re = /\+?\(?\d[\d\s().\-]{6,18}\d/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0].trim();
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) continue;
    if (seen.has(digits)) continue;
    seen.add(digits);
    out.push(raw.replace(/\s+/g, ' ').trim());
  }
  return out;
}

// A "strong" phone looks like a real number: 10+ digits, or +/00 international.
// This filters out short ID/price/date artifacts that appear in search snippets
// (e.g. "12243-7058") — we prefer returning nothing over a wrong number. Also
// rejects two real-world false positives seen in the wild: decimal ratings
// ("4.5731707") and sequential filler ("1 2 3 4 5 6 7 8 9 10").
function isStrongPhone(raw) {
  const r = String(raw || '');
  if (/^\s*\d{1,3}\.\d{3,}\s*$/.test(r)) return false;                          // decimal / rating, not a phone
  const d = r.replace(/\D/g, '');
  if (/^(\d)\1+$/.test(d)) return false;                                        // all-identical digits
  if (/123456789|234567890|987654321|876543210/.test(d)) return false; // sequential filler (a full 9-run never occurs in a real number)
  const intl = /^\s*\+/.test(r) || d.startsWith('00');
  if (intl) return d.length >= 10 && d.length <= 15;
  return d.length >= 10 && d.length <= 13;
}

function bestPhone(text) { return extractPhones(text).find(isStrongPhone) || null; }

// Pick the most trustworthy phone from weighted candidates {raw, weight}.
// A real business line recurs across sources (its own site, IG bio, several
// directories); a wrong toll-free or a number mistakenly scraped from a busy
// snippet usually appears once. Score = summed source weight, with a penalty
// for toll-free/hotline numbers and a small bonus for mobiles, so a direct
// mobile beats a generic 800/920 call-centre line (the exact ON Cafe bug).
// When `cc` (a Google `gl` country code) is given, candidates that don't fit
// that country's number shape are dropped — this rejects commercial-registration
// / VAT / Maroof IDs that happen to be 10 digits (the Steam Roastery bug).
function pickPhone(candidates, cc) {
  const groups = new Map(); // last-9-digits → { raw, score, digits }
  for (const c of candidates) {
    const raw = c && c.raw;
    if (!isStrongPhone(raw)) continue;
    if (cc && !isValidPhone(raw, cc)) continue; // country-shape gate
    const norm = normalizePhone(raw);
    if (!norm) continue;
    const digits = norm.replace(/\D/g, '');
    const key = digits.slice(-9); // identifies the line across +country/0/spacing
    const g = groups.get(key) || { raw: norm, score: 0, digits };
    g.score += (c.weight || 1);
    if (digits.length > g.digits.length) { g.raw = norm; g.digits = digits; } // keep fullest form
    groups.set(key, g);
  }
  let best = null;
  for (const g of groups.values()) {
    let s = g.score;
    if (isTollFreeNumber(g.raw, cc)) s -= 2;          // toll-free/hotline penalty
    if (/5\d{8}$/.test(g.digits)) s += 1;             // GCC/Saudi mobile shape (harmless elsewhere)
    if (!best || s > best.s) best = { s, raw: g.raw };
  }
  return best ? best.raw : null;
}

// ── Country-aware phone shape validation ─────────────────────────────────────
// gl country code → international dialing prefix, so we can strip it and inspect
// the national significant number.
const DIAL = {
  sa: '966', ae: '971', eg: '20', kw: '965', bh: '973', qa: '974', om: '968', jo: '962', lb: '961',
  gb: '44', us: '1', ca: '1', au: '61', nz: '64',
  fr: '33', de: '49', es: '34', it: '39', pt: '351', nl: '31', be: '32', ch: '41', at: '43', ie: '353',
  se: '46', no: '47', dk: '45', fi: '358', pl: '48', gr: '30', tr: '90',
  in: '91', pk: '92', bd: '880', lk: '94', np: '977',
  sg: '65', my: '60', id: '62', th: '66', ph: '63', za: '27', ng: '234', ke: '254', ma: '212',
  jp: '81', kr: '82', cn: '86', hk: '852', tw: '886', vn: '84',
  br: '55', mx: '52', ar: '54', cl: '56', co: '57', pe: '51', ru: '7', ua: '380', ro: '40',
};

// Reduce any written form (+CC, 00CC, national 0-trunk, spaces/dashes) to the
// bare national significant number for the given country.
function toNational(raw, cc) {
  let d = String(raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  const dial = DIAL[cc];
  if (dial && d.startsWith(dial) && d.length - dial.length >= 6) d = d.slice(dial.length);
  return d.replace(/^0+/, '');
}

// Does this look like a REAL phone for the given country? Permissive for
// unknown countries; strict enough for our test markets to reject IDs/CR/VAT
// numbers that slip past the generic digit-count check.
function isValidPhone(raw, cc) {
  if (!isStrongPhone(raw)) return false;
  const nat = toNational(raw, cc);
  if (!nat || /^(\d)\1+$/.test(nat)) return false; // empty or all-identical digits
  switch (cc) {
    case 'sa': return (nat.length === 9 && /^[1-9]/.test(nat)) || /^800\d{6,7}$/.test(nat);
    case 'ae': return nat.length >= 8 && nat.length <= 9 && /^[1-9]/.test(nat);
    case 'us': case 'ca': {
      // NANP numbers NEVER start with 0 — but toNational strips leading zeros,
      // which let zip-glued artifacts ("07302 - 551-244…") masquerade as valid.
      // Validate on the raw digit string (optionally 1-prefixed), not the
      // zero-stripped form.
      const d = String(raw).replace(/\D/g, '');
      return /^1?[2-9]\d{2}[2-9]\d{6}$/.test(d);
    }
    case 'gb': return /^[1-9]\d{8,9}$/.test(nat);
    case 'fr': return /^[1-9]\d{8}$/.test(nat);
    case 'de': return /^1[5-7]\d{8,9}$/.test(nat) || /^[2-9]\d{5,9}$/.test(nat); // mobile 15/16/17, else area code
    case 'in': return /^[1-9]\d{7,10}$/.test(nat);
    case 'jp': return /^([789]0\d{8}|[1-9]\d{8,9})$/.test(nat);       // mobile 70/80/90 or landline
    case 'au': return /^[2-478]\d{8}$/.test(nat);                    // 9-digit national (mobile 4x)
    case 'nl': return /^[1-9]\d{8}$/.test(nat);                      // 9-digit national
    case 'es': return /^[6-9]\d{8}$/.test(nat);                      // 9-digit; mobile 6/7
    case 'it': return /^3\d{8,9}$/.test(nat) || /^0\d{8,10}$/.test(nat);
    case 'pt': return /^[239]\d{8}$/.test(nat);
    case 'tr': return /^[2-5]\d{9}$/.test(nat);                      // 10-digit national
    case 'br': return /^[1-9]\d{9,10}$/.test(nat);                   // 10-11 digits
    case 'mx': return /^[1-9]\d{9}$/.test(nat);                      // 10 digits
    case 'za': return /^[1-8]\d{8}$/.test(nat);                      // 9 digits
    case 'ng': return /^[7-9]\d{9}$/.test(nat);
    case 'ke': return /^[17]\d{8}$/.test(nat);
    case 'ma': return /^[5-7]\d{8}$/.test(nat);
    case 'sg': return /^[3689]\d{7}$/.test(nat);                     // 8 digits
    case 'my': return /^[1-9]\d{7,9}$/.test(nat);
    case 'id': return /^[2-9]\d{7,11}$/.test(nat);
    case 'th': return /^[2-9]\d{7,8}$/.test(nat);
    case 'ph': return /^[2-9]\d{8,9}$/.test(nat);
    default: return nat.length >= 8 && nat.length <= 13;
  }
}

// Toll-free / unified call-centre lines (worth a number, but a direct line is
// better — used both to penalise in pickPhone and to trigger the phone agent).
function isTollFreeNumber(raw, cc) {
  const nat = toNational(raw, cc);
  if (!nat) return false;
  if (cc === 'sa') return /^(800|9200|92[05])/.test(nat);
  if (cc === 'us' || cc === 'ca') return /^8(00|33|44|55|66|77|88)/.test(nat);
  if (cc === 'gb') return /^(80|500|808)/.test(nat);
  return /^(1?800|0?800)/.test(nat);
}

// For search queries, prefer the latin core of a (possibly bilingual) name:
// "مقهى ومحمصة وودز (العليا) WOODS Cafe and Roastery (Olaya)" → "WOODS Cafe and Roastery".
// Falls back to the original for non-latin-only names (Arabic/CJK/etc.).
function cleanSearchName(name) {
  if (!name) return '';
  const latin = name
    .replace(/\([^)]*\)/g, ' ')     // drop parentheticals like (Olaya)
    .replace(/[^\x00-\x7F]/g, ' ')  // drop non-ASCII (Arabic, CJK, …)
    .replace(/[|/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return latin.length >= 3 ? latin : name.trim();
}

function normalizePhone(p) {
  if (!p) return null;
  let s = String(p).replace(/[^\d+\s().\-]/g, '').replace(/\s+/g, ' ').trim();
  // Drop stray/unbalanced parentheses (e.g. a captured "347) 656-8146").
  if ((s.match(/\(/g) || []).length !== (s.match(/\)/g) || []).length) s = s.replace(/[()]/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s.replace(/\D/g, '').length >= 8 ? s : null;
}

// ── Email extraction ─────────────────────────────────────────────────────────

const EMAIL_RE = /\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,10}\b/g;
const BAD_EMAIL = /(example\.|yourdomain|@test\.|@domain\.|sentry\.io|wixpress|squarespace\.com|wordpress\.com|shopify\.com|schema\.org|w3\.org|\.png|\.jpg|\.jpeg|\.svg|\.gif|@2x|@3x|[@.]facebook\.com|@(?:support|info)\.com|^(?:no-?reply|do-?not-?reply|devnull)@)/i;
// One of the big mail providers misspelt ("gamil.com", "hotmai.com", "gmail.con"): nothing arrives there.
const oneOff = (a, b) => {
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return i > 0 && a !== b && (x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2)));
};
function isMisspelt(host) {
  const [at, ...rest] = String(host).toLowerCase().split('.'), end = rest.join('.'), com = /^(?:com|con|co|cm|om|comm)$/.test(end);
  return (com && ['gmail', 'hotmail', 'yahoo', 'outlook', 'icloud'].some(p => oneOff(at, p))) || (at === 'gmail' && end !== 'com') || (/^(?:hotmail|yahoo|outlook|icloud)$/.test(at) && com && end !== 'com');
}

function extractEmail(text) {
  if (!text) return null;
  for (const e of (text.match(EMAIL_RE) || [])) {
    if (!BAD_EMAIL.test(e) && !isMisspelt(e.split('@')[1])) return e.toLowerCase();
  }
  return null;
}

// ── Count parsing ("19.4K" → 19400) ──────────────────────────────────────────

function parseCount(str) {
  if (str == null) return null;
  let s = String(str).replace(/[,\s]/g, '').toLowerCase();
  if (!s) return null;
  if (s.endsWith('k')) return Math.round(parseFloat(s) * 1e3);
  if (s.endsWith('m')) return Math.round(parseFloat(s) * 1e6);
  const n = parseInt(s.replace(/[^\d]/g, ''), 10);
  return isNaN(n) ? null : n;
}

function parseFollowers(snippet) {
  const m = (snippet || '').match(/([\d.,]+\s*[KkMm]?)\s*followers/i);
  return m ? parseCount(m[1]) : null;
}

function parsePosts(snippet) {
  const m = (snippet || '').match(/([\d.,]+\s*[KkMm]?)\s*posts/i);
  return m ? parseCount(m[1]) : null;
}

// ── Instagram handle verification ────────────────────────────────────────────

// Reserved Instagram paths that are never a business handle.
const RESERVED_HANDLES = new Set([
  'p', 'reel', 'reels', 'tv', 'stories', 'explore', 'accounts', 'about', 'help',
  'legal', 'press', 'api', 'blog', 'developer', 'developers', 'privacy', 'safety',
  'support', 'directory', 'challenge', 'popular', 'web', 'emails', 'session',
]);

// Food bloggers / city influencers / aggregators — never a real business handle.
const INFLUENCER = /foodie|foodies|_food|food_|foods\b|eats\b|munchies|review|blogger|influencer|guide|magazine|magaz|critic|yummy|tasty|delicious|hungry|cravings|topfood|bestof|best_|_diaries|diaries|explore|discover|lifestyle|vlog/i;

function isInfluencerHandle(handle) { return INFLUENCER.test(handle || ''); }

// Strict: the handle must share a meaningful chunk with the business name.
// Better an empty Instagram than a wrong one (a wrong handle is worse than none).
// `area`: the searched place. "@soulcurryhoboken" is not "Hoboken Florist".
function verifyHandle(handle, businessName, area = '') {
  if (!handle || !businessName) return false;
  const low = handle.toLowerCase();
  if (RESERVED_HANDLES.has(low)) return false;
  if (isInfluencerHandle(low) && !isInfluencerHandle(String(businessName).toLowerCase().replace(/[^a-z]+/g, ''))) return false; // "Yummy Foods" is a shop

  // An Arabic-only name cannot be compared with a handle, so it never fits; callers
  // then look for the name in the text of the result instead. A wrong handle
  // (@drcafeksa, @jadeel.sa) is worse than none.
  return handleFits(handle, businessName, area);
}

// Optional OpenAI token accounting (a no-op unless COST_TRACK is set). Lets a
// test harness total token usage from the SDK's own `usage` field without
// intercepting the transport (the SDK doesn't use globalThis.fetch).
function trackCost(resp) {
  if (!process.env.COST_TRACK || !resp || !resp.usage) return;
  const g = (global.__cost = global.__cost || { i: 0, o: 0, n: 0 });
  g.i += resp.usage.prompt_tokens || 0;
  g.o += resp.usage.completion_tokens || 0;
  g.n += 1;
}

// ── Country → Google `gl` code (worldwide, not Saudi-only) ────────────────────

const COUNTRY_GL = {
  'saudi arabia': 'sa', 'ksa': 'sa', 'uae': 'ae', 'united arab emirates': 'ae', 'emirates': 'ae',
  'egypt': 'eg', 'kuwait': 'kw', 'bahrain': 'bh', 'qatar': 'qa', 'oman': 'om', 'jordan': 'jo',
  'lebanon': 'lb', 'iraq': 'iq', 'syria': 'sy', 'yemen': 'ye', 'palestine': 'ps',
  'united kingdom': 'gb', 'uk': 'gb', 'great britain': 'gb', 'england': 'gb', 'scotland': 'gb',
  'united states': 'us', 'usa': 'us', 'us': 'us', 'america': 'us', 'canada': 'ca', 'mexico': 'mx',
  'brazil': 'br', 'argentina': 'ar', 'chile': 'cl', 'colombia': 'co', 'peru': 'pe',
  'france': 'fr', 'germany': 'de', 'spain': 'es', 'italy': 'it', 'portugal': 'pt',
  'netherlands': 'nl', 'belgium': 'be', 'switzerland': 'ch', 'austria': 'at', 'ireland': 'ie',
  'sweden': 'se', 'norway': 'no', 'denmark': 'dk', 'finland': 'fi', 'poland': 'pl',
  'greece': 'gr', 'turkey': 'tr', 'turkiye': 'tr', 'russia': 'ru', 'ukraine': 'ua', 'romania': 'ro',
  'india': 'in', 'pakistan': 'pk', 'bangladesh': 'bd', 'sri lanka': 'lk', 'nepal': 'np',
  'china': 'cn', 'japan': 'jp', 'south korea': 'kr', 'korea': 'kr', 'taiwan': 'tw', 'hong kong': 'hk',
  'singapore': 'sg', 'malaysia': 'my', 'indonesia': 'id', 'thailand': 'th', 'vietnam': 'vn',
  'philippines': 'ph', 'australia': 'au', 'new zealand': 'nz',
  'south africa': 'za', 'nigeria': 'ng', 'kenya': 'ke', 'ghana': 'gh', 'morocco': 'ma',
  'tunisia': 'tn', 'algeria': 'dz', 'ethiopia': 'et',
};

// gl is only a hint — the `location` string does the heavy geo-targeting — so a
// sensible default ('us') is safe when the country isn't recognized.
// Like getCountryCode, but null when the country text isn't one we recognise
// (getCountryCode falls back to 'us', which must not be read as "known US").
function knownCountryCode(country) {
  return COUNTRY_GL[(country || '').trim().toLowerCase()] || null;
}

function getCountryCode(country) {
  return COUNTRY_GL[(country || '').trim().toLowerCase()] || 'us';
}

module.exports = {
  UA, withTimeout, delay, haversineKm, httpGet, serper,
  normalizeForMatch, cleanUrl, isSocialOrDirectory, extractSocialHandle, facebookPage, handleIn, tldCountryConflict,
  extractPhones, isStrongPhone, bestPhone, pickPhone, normalizePhone, extractEmail, isMisspelt, cleanSearchName,
  isValidPhone, isTollFreeNumber, toNational, DIAL,
  parseCount, parseFollowers, parsePosts,
  isInfluencerHandle, verifyHandle, getCountryCode, knownCountryCode, trackCost, whatsappPhoneFromUrl, arabicNameTokens,
};
