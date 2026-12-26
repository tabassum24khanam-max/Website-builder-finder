// Does this business have its OWN website that Google Maps doesn't show?
//
// Being listed on directories / map sites (muqawlat.com, Yango, Yellow Pages)
// does NOT count — that's still a "no website" lead. What counts is a domain
// that belongs to the business, e.g. Nasser Faraj Contracting: no website on
// its Maps listing, but a directory shows "info@n-alfaraj.com" and
// n-alfaraj.com is the company's live site.
//
// Two free ways to find one, neither costs a search credit:
//   guessSite    — tries the addresses the name would have ("Shrimp Anatomy" →
//                  shrimpanatomysa.com). Runs BEFORE the paid lookup, so a
//                  business that has a website is dropped for nothing.
//   findOwnSite  — reads the search results of the paid lookup: emails on a
//                  company domain, links whose address contains the name.
// Anything weaker than proof is only a POSSIBLE site, shown as a ⚠️ flag on the
// lead — never a reason to drop it.

const dns = require('dns');
const { httpGet, withTimeout, isSocialOrDirectory, arabicNameTokens, toNational, tldCountryConflict, knownCountryCode, DIAL } = require('./util');
const { isAbout, nameWords, plain } = require('./identity');
const { categoryInfo, isArabicMarket } = require('./categories');

const FREE_MAIL = /(^|\.)(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|rocketmail|icloud|me|mac|aol|proton|protonmail|pm|yandex|gmx|mail|inbox|zoho|zohomail|qq|163|126|tutanota|fastmail|hey)\.[a-z.]{2,8}$/i;
const PARKED = /domain (is )?for sale|\.[a-z]{2,8} is for sale|premium domain|buy this domain|this domain (name )?(may be|is) for sale|parked (free|domain)|sedoparking|godaddy\.com\/domainsearch|dan\.com|afternic|hugedomains|domain has expired|account (has been )?suspended|coming soon|under construction|default web site page|index of \/|it works!|location\.href\s*=\s*["']\/lander|domain (name )?is (available|registered)|welcome to nginx|website is (not available|no longer)/i;

// Words that say nothing about WHICH business it is.
const GENERIC = new Set(('al el the and for of co com company companies est establishment corp corporation inc ltd llc group holding holdings ' +
  'contracting contractor contractors cont general trading trade construction building builders engineering engineers consulting consultants ' +
  'consultancy office offices center centre services service solutions international national global gulf arabia arabian saudi ksa riyadh jeddah ' +
  'dammam real estate realty properties property development developers investment perfumes perfume oud travel tourism tours agency agencies ' +
  'marketing media design interior architects architecture studio shop store mall restaurant cafe coffee clinic medical dental pharmacy hotel ' +
  'auto car cars systems technology tech digital new modern best first star city world').split(/\s+/));

function latinNameTokens(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ')
    .filter(w => w.length >= 4 && !GENERIC.has(w) && !/^\d+$/.test(w));
}

const hostCore = (h) => String(h || '').toLowerCase().replace(/^www\./, '').replace(/\.[a-z.]+$/, '').replace(/[^a-z0-9]/g, '');

function safeHost(h) {
  h = String(h || '').toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)) return null;          // real public-looking hostname only
  if (/\.(local|localhost|internal|lan|home|corp|test|invalid|example)$/.test(h)) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return null;
  return h;
}

// Does a piece of text (title + snippet) talk about THIS business?
function mentionsBusiness(text, name) {
  const t = String(text || '');
  const lat = latinNameTokens(name);
  if (lat.length && lat.some(w => t.toLowerCase().includes(w))) return true;
  const ar = arabicNameTokens(name);
  return ar.length > 0 && ar.every(w => t.includes(w));
}

const EMAIL_G = /\b[A-Za-z0-9._%+\-]+@([A-Za-z0-9.\-]+\.[A-Za-z]{2,10})\b/g;

// From search results about the business → candidate own domains.
function candidateDomains(name, results) {
  const tokens = latinNameTokens(name);
  const out = new Map(); // host -> { host, nameInHost, via }
  const add = (host, via) => {
    host = safeHost(host); if (!host) return;
    host = host.replace(/^www\./, '');
    if (FREE_MAIL.test(host) || isSocialOrDirectory('https://' + host + '/')) return;
    const core = hostCore(host);
    const nameInHost = tokens.some(w => core.includes(w));
    const prev = out.get(host);
    if (!prev || (nameInHost && !prev.nameInHost)) out.set(host, { host, nameInHost, via });
  };
  for (const r of results || []) {
    const text = `${r.title || ''} ${r.snippet || ''}`;
    if (!mentionsBusiness(text, name)) continue;
    let m; EMAIL_G.lastIndex = 0;
    while ((m = EMAIL_G.exec(text))) add(m[1], 'email');
    if (r.link) { try { const h = new URL(r.link).hostname; if (tokens.some(w => hostCore(h).includes(w))) add(h, 'link'); } catch (_) {} }
  }
  // Strongest first: name in the domain, then emails.
  return [...out.values()].sort((a, b) => (b.nameInHost - a.nameInHost) || ((b.via === 'email') - (a.via === 'email'))).slice(0, 3);
}

async function loadSite(host) {
  for (const url of [`https://${host}/`, `http://${host}/`]) {
    try {
      const html = await httpGet(url, { timeoutMs: 7000, maxBytes: 200000 });
      if (html && html.length > 1500) return { url, html };
    } catch (_) {}
  }
  return null;
}

function pageShowsBusiness(html, name, host) {
  const text = String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .split(host).join(' '); // the site naming its own domain proves nothing
  return mentionsBusiness(text, name);
}

// → { confirmed: url|null, possible: url|null, reason }
async function findOwnSite(name, results, log = () => {}) {
  const cands = candidateDomains(name, results);
  let possible = null;
  for (const c of cands) {
    const site = await loadSite(c.host);
    if (!site) continue;                               // domain doesn't serve a site (email-only domain) → not a website
    if (PARKED.test(site.html.slice(0, 20000))) continue;
    if (c.nameInHost || pageShowsBusiness(site.html, name, c.host)) {
      log(`🌐 Own website found${c.via === 'email' ? ' via their email address' : ''}: ${c.host}`);
      return { confirmed: `https://${c.host}/`, possible: null, reason: c.via };
    }
    if (!possible) possible = `https://${c.host}/`;
  }
  if (possible) log(`⚠️  Possible own website (not confirmed): ${possible}`);
  return { confirmed: null, possible, reason: possible ? 'unconfirmed' : null };
}

// ── Whose page is this? ──────────────────────────────────────────────────────

// Cities and countries as Arabic pages write them.
const IN_ARABIC = {
  riyadh: 'الرياض', jeddah: 'جدة', dammam: 'الدمام', khobar: 'الخبر', makkah: 'مكة', mecca: 'مكة', madinah: 'المدينة المنورة', medina: 'المدينة المنورة',
  taif: 'الطائف', tabuk: 'تبوك', abha: 'أبها', buraidah: 'بريدة', dubai: 'دبي', sharjah: 'الشارقة', ajman: 'عجمان', dhabi: 'أبوظبي', doha: 'الدوحة',
  kuwait: 'الكويت', manama: 'المنامة', muscat: 'مسقط', cairo: 'القاهرة', alexandria: 'الإسكندرية', amman: 'عمان', beirut: 'بيروت',
  saudi: 'السعودية', emirates: 'الإمارات', qatar: 'قطر', bahrain: 'البحرين', oman: 'سلطنة عمان', egypt: 'مصر', jordan: 'الأردن', lebanon: 'لبنان',
};
// Parts of place names that are ordinary words on any page.
const NOT_A_PLACE = new Set(('street road district avenue lane branch floor building near north south east west northern southern eastern western central unit suite tower towers mall king prince imam state states city ' +
  'united kingdom republic arab saint island islands park beach marina hills hill village center centre downtown uptown town valley square gate garden gardens harbour harbor airport heights point lake river bridge market corniche industrial').split(' '));

// What a page of this kind of business talks about. Keeps "Kantami" the
// restaurant apart from kantami.com, a recipe collection.
const TALKS_ABOUT = {
  Restaurants: /restaurant|\bdine\b|dining|\bgrill|burger|pizza|sushi|seafood|cuisine|\bdish(?:es)?\b|مطعم|مطاعم|منيو|قائمة الطعام|مأكولات|برجر|بيتزا/i,
  Cafes: /caf[eé]|coffee|espresso|roast|قهوة|كافيه|مقهى|محمصة/i,
  Bakeries: /baker|pastr|cake|bread|مخبز|مخابز|حلويات|كيك/i,
  Barbershops: /barber|\bhair|حلاق/i,
  Salons: /salon|beauty|\bnails?\b|\bspa\b|\bhair|صالون|تجميل|مشغل نسائي/i,
  Clinics: /clinic|medical|doctor|dental|dermatolog|عيادة|عيادات|طبي|أسنان|اسنان|جلدية/i,
  Dental: /dental|dentist|orthodon|أسنان|اسنان/i,
  Pharmacies: /pharmac|صيدلي/i,
  Gyms: /\bgym|fitness|workout|personal train|نادي|لياقة/i,
  Hotels: /hotel|rooms?\b|suites|booking|فندق|فنادق|غرف/i,
  'Car Repair': /repair|\bauto|\bcars?\b|garage|workshop|maintenance|صيانة|سيارات|ورشة/i,
  'Law Offices': /law|legal|attorney|محام|قانون/i,
};
function talksAbout(text, biz) {
  const info = categoryInfo(biz.searchedCategory || biz.category);
  if (info && TALKS_ABOUT[info.key]) return TALKS_ABOUT[info.key].test(text);
  if (info && info.osmNameRegex) { try { return new RegExp(info.osmNameRegex, 'i').test(text); } catch (_) {} }
  const words = String(`${biz.category || ''} ${biz.searchedCategory || ''}`).toLowerCase().split(/[^a-z\u0621-\u064a]+/).filter(w => w.length >= 4 && !GENERIC.has(w));
  const low = text.toLowerCase();
  return words.some(w => low.includes(w.replace(/(?:ies|es|s)$/, '')));
}

const unescape = s => String(s || '').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;|&#0?38;/g, '&').replace(/&#0?39;|&rsquo;|&#8217;|&apos;/g, "'").replace(/&quot;/g, '"')
  .replace(/&#(\d{2,6});/g, (_, n) => { try { return String.fromCodePoint(+n); } catch (_) { return ' '; } });
// The words a visitor sees. Written as one pass on purpose: a page of a hundred thousand
// unclosed tags would keep a regular expression busy for minutes, and everybody else waiting.
// A menu that lists every country (<select>) says nothing about where the business is.
const HIDDEN = { script: '</script', style: '</style', svg: '</svg', select: '</select', '!--': '-->' };
function visibleText(html) {
  const low = html.toLowerCase(), out = [];
  for (let i = 0; i < html.length;) {
    const a = html.indexOf('<', i);
    if (a < 0) { out.push(html.slice(i)); break; }
    out.push(html.slice(i, a));
    const tag = (/^(?:script|style|svg|select|!--)/.exec(low.slice(a + 1, a + 8)) || [])[0];
    const b = tag ? low.indexOf(HIDDEN[tag], a + 4) : a;
    const end = b < 0 ? -1 : html.indexOf('>', b);
    if (end < 0) break;
    i = end + 1;
  }
  return unescape(out.join(' ')).replace(/\s+/g, ' ').trim();
}
// What the page tells search engines about the business (its "ld+json" blocks).
function factsOf(html) {
  const out = [];
  for (let i = 0; out.length < 10;) {
    const a = html.indexOf('ld+json', i), b = a < 0 ? -1 : html.indexOf('>', a), c = b < 0 ? -1 : html.indexOf('</script', b);
    if (c < 0) break;
    out.push(html.slice(b + 1, Math.min(c, b + 20000))); i = c;
  }
  return out.join(' ');
}
function readPage(html) {
  const title = unescape((html.match(/<title[^>]{0,200}>([\s\S]{0,300}?)<\/title>/i) || [])[1]);
  const meta = [...html.slice(0, 150000).matchAll(/<meta\b[^>]{0,800}>/gi)].slice(0, 80).map(m => m[0]).filter(m => /\b(?:name|property)=["']?(?:description|og:title|og:site_name|og:description|application-name)\b/i.test(m)).slice(0, 8)
    .map(m => unescape((m.match(/content=(?:"([^"]{0,400})|'([^']{0,400}))/i) || []).slice(1).find(Boolean))).join(' ');
  const links = [...html.matchAll(/\bhref=["']([^"'?#]{2,200})/gi)].map(m => m[1]).join(' ').slice(0, 40000);
  return { head: `${title} ${meta}`.trim(), text: visibleText(html), facts: factsOf(html), links };
}
const WORLD = /\b(?:albania|argentina|australia|austria|belgium|brazil|canada|chile|china|colombia|croatia|denmark|egypt|finland|france|germany|greece|india|indonesia|ireland|italy|japan|kenya|malaysia|mexico|morocco|netherlands|norway|poland|portugal|romania|serbia|singapore|spain|sweden|switzerland|thailand|turkey|ukraine|vietnam)\b/g;
const WORLD_ANY = new RegExp(WORLD.source.replace('albania|', 'albania|usa|united states|united kingdom|scotland|california|london|new york|'));
const joinDigits = s => String(s || '').replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x660).replace(/(\d)[\s().\-\u200e\u200f\u202a-\u202c]{1,3}(?=\d)/g, '$1');

// Small markets, where "in this country" already says a lot. In a large one the
// town itself must be named: half of America has a "Cohen Law".
const SMALL = new Set(['sa', 'ae', 'kw', 'qa', 'bh', 'om', 'jo', 'lb', 'sg', 'hk', 'ie', 'nz']);

// 'yes' = theirs, 'maybe' = the name fits but nothing ties it to this place, 'no'.
// `near`: the searched district and city. `area` may hold the street address too, whose words prove nothing.
function whoseSite(page, biz, { country, area = '', near = area } = {}) {
  if (!page || !page.html || page.status >= 400 || PARKED.test(page.html.slice(0, 20000))) return 'no';
  if (isSocialOrDirectory(page.url)) return 'no';
  const cc = knownCountryCode(country), { head, text, facts, links } = readPage(page.html), host = new URL(page.url).hostname.toLowerCase();
  const raw = joinDigits(page.html + (page.script || '')), all = `${head} ${text} ${facts} ${page.script || ''}`;
  const national = toNational(biz.phone, cc || 'sa');
  if (national.length >= 7 && raw.includes(national)) return 'yes'; // their number stands on it
  if (tldCountryConflict(page.url, cc || '')) return 'no';
  const words = nameWords(biz.name, area), own = words.latin.length >= words.arabic.length ? words.latin : words.arabic;
  if (!own.length) return 'no';
  const squeezed = plain(head).replace(/[^a-z0-9\u0621-\u064a]+/g, '');
  // One word ("Kantami", "Wagyu") must be what the page calls itself.
  const named = own.length >= 2 ? isAbout(biz.name, `${head} ${text.slice(0, 40000)} ${facts}`, area) : words.latin.concat(words.arabic).some(w => squeezed.includes(w));
  if (!named) return 'no';
  const low = `${plain(all)} ${links.toLowerCase()}`, dial = cc && DIAL[cc], small = SMALL.has(cc);
  const clear = own.length >= 2 || own[0].length >= 7; // a name few others have
  const worldwide = [...new Set(low.match(WORLD) || [])].length > 6; // a list of all countries
  const places = plain(near).split(/[^a-z\u0621-\u064a]+/).filter(w => w.length >= 4 && !NOT_A_PLACE.has(w));
  const land = small && !worldwide ? plain(country).split(/[^a-z]+/).filter(w => w.length >= 4 && !NOT_A_PLACE.has(w)) : [];
  const here = places.concat(land).some(w => low.includes(w) || (IN_ARABIC[w] && all.includes(IN_ARABIC[w])))
    || (small && (host.endsWith('.' + cc) || (dial && new RegExp('\\+' + dial + '\\d{7}').test(raw))))
    || (cc === 'sa' && (/\bksa\b/.test(low) || /(?:sa|ksa)$/.test(hostCore(host))))
    || (clear && small && isArabicMarket(country, area) && /[\u0621-\u064a]{4}/.test(text)); // it speaks to this region
  // A single common word ("Tone", "The Pergola") needs the page to present itself as this kind of business.
  if (here && talksAbout(clear && (small || own.length >= 2) ? all : `${head} ${host}`, biz)) return 'yes';
  if (!clear) return 'no';
  // Same name, but does the page say it is somewhere else? Then it is a namesake.
  if (!small) return host.endsWith(cc === 'gb' ? '.uk' : '.' + cc) && talksAbout(all, biz) ? 'maybe' : 'no';
  const dials = [...raw.matchAll(/\+([1-9]\d{8,13})(?!\d)/g)].map(m => m[1]);
  return (dials.length && dial && !dials.some(d => d.startsWith(dial))) || WORLD_ANY.test(low) ? 'no' : 'maybe';
}

// ── Try the addresses the name would have ────────────────────────────────────

const KIND_WORDS = new Set(('restaurant restaurants resto cafe cafes caffe coffee roastery roasters bakery kitchen grill lounge salon salons barber barbers barbershop spa gym fitness club ' +
  'clinic clinics medical center centre dental dentist pharmacy hotel shop store trading contracting contractors construction company co est establishment group office offices for general ' +
  'services consulting consultants engineering architects architecture studio design designs interior agency marketing real estate travel tourism logistics llc ltd inc complex ' +
  'law firm lawyers attorneys property properties management holding eatery bar house gallery boutique').split(' '));
const CUISINE = new Set('indian italian turkish lebanese syrian yemeni egyptian moroccan chinese japanese korean thai mexican american french asian arabic seafood burger burgers pizza sushi'.split(' '));
const KIND_TLD = { clinic: 'clinic', clinics: 'clinic', cafe: 'cafe', caffe: 'cafe', coffee: 'coffee', restaurant: 'restaurant', studio: 'studio', design: 'design', designs: 'design', dental: 'dental', agency: 'agency', travel: 'travel', salon: 'salon', fitness: 'fitness' };

function guessHosts(biz, { country, area = '', city = '' } = {}) {
  const cc = knownCountryCode(country) || 'us', near = new Set(plain(area).split(/[^a-z0-9]+/).filter(w => w.length >= 3));
  // "Kaya Skin clinic- Al Malqa, Riyadh" → the part that is the name.
  const part = plain(String(biz.name || '').replace(/\([^)]*\)/g, ' ')).split(/\s*[|•–—:,،/]\s*|\s+-\s*|\s*-\s+/).find(p => (p.match(/[a-z]/g) || []).length >= 3) || '';
  let words = part.replace(/&/g, ' and ').split(/[^a-z0-9]+/).filter(Boolean);
  const placeless = words.filter(w => !near.has(w) && !/^(?:branch|official|ksa|uae|usa|uk|saudi|arabia|llc|ltd|inc|fze|est)$/.test(w));
  if (placeless.some(w => !KIND_WORDS.has(w) && w !== 'the' && w !== 'al')) words = placeless;
  const stems = [], dashed = [];
  const add = (list) => {
    const s = list.join('');
    if (s.length < 4 || s.length > 40 || KIND_WORDS.has(s) || stems.includes(s)) return;
    stems.push(s); if (list.length > 1 && list.length < 5) dashed.push(list.join('-'));
  };
  const noThe = words[0] === 'the' ? words.slice(1) : words;
  add(words); add(noThe);
  // "Opal Care Clinics Medical" → opalcareclinics, opalcareclinic, opalcare
  const core = noThe.slice(), kinds = [];
  while (core.length > 1 && (KIND_WORDS.has(core[core.length - 1]) || CUISINE.has(core[core.length - 1]))) {
    if (/s$/.test(core[core.length - 1])) add([...core.slice(0, -1), core[core.length - 1].slice(0, -1)]);
    kinds.push(core.pop()); add(core);
  }
  if (words.includes('and')) add(words.filter(w => w !== 'and'));
  const hosts = [], push = h => { if (safeHost(h) && !hosts.includes(h)) hosts.push(h); };
  // An Instagram name often IS the web address: "kantami.sa", "shrimpanatomysa".
  const handle = String((biz.instagramHint && biz.instagramHint.handle) || biz.handle || '').toLowerCase();
  if (/\.(?:com|net|sa|co|ae|qa|bh|om|kw)$/.test(handle)) push(handle.replace(/_/g, ''));
  const h = handle.replace(/[._]+(?:sa|ksa|sau|uae|dxb|official|riyadh|\d+)$/, '').replace(/[^a-z0-9]/g, '').replace(/\d+$/, '');
  if (h.length >= 4 && !stems.includes(h)) stems.push(h);
  const tlds = ['com', ...(OWN_TLDS[cc] || [cc]), 'net', 'co'];
  for (const s of stems) for (const t of tlds) push(`${s}.${t}`);
  // "mojocoffeehoboken.com", "shrimpanatomysa.com"
  const town = plain(city || String(area).split(',').pop()).replace(/^(?:al|the|new)\s+/, m => m.trim()).replace(/[^a-z]/g, '');
  for (const s of stems) for (const x of [...(town.length >= 3 && town.length <= 14 && !s.endsWith(town) ? [town] : []), ...(SUFFIXES[cc] || [])]) push(`${s}${x}.com`);
  if (cc === 'sa') for (const s of stems) push(`${s}-sa.com`);
  for (const s of dashed) push(`${s}.com`);
  for (const k of kinds) if (KIND_TLD[k]) push(`${core.join('')}.${KIND_TLD[k]}`);
  return hosts.slice(0, 16); // of the sites that can be guessed, 97% are among these
}
// Country endings that businesses really use there, and what they add to a taken name.
const OWN_TLDS = { us: [], sa: ['sa', 'com.sa'], ae: ['ae', 'me'], gb: ['co.uk', 'uk'], eg: ['com.eg'], kw: ['com.kw'], bh: ['com.bh', 'bh'], om: ['om'], qa: ['qa', 'com.qa'], au: ['com.au'], nz: ['co.nz'], in: ['in', 'co.in'], za: ['co.za'], tr: ['com.tr'], br: ['com.br'], mx: ['com.mx', 'mx'], jp: ['jp', 'co.jp'], my: ['com.my', 'my'], sg: ['com.sg', 'sg'], ph: ['ph', 'com.ph'], id: ['co.id', 'id'], th: ['co.th'], ke: ['co.ke'], ng: ['com.ng', 'ng'], pk: ['pk', 'com.pk'] };
const SUFFIXES = { sa: ['sa', 'ksa'], ae: ['uae', 'dxb'], gb: ['uk'], us: ['usa'], kw: ['kw'], qa: ['qa'], bh: ['bh'], om: ['om'] };

// One small server for all customers: only so many of these at the same moment.
function queue(max) {
  let busy = 0; const waiting = [];
  return async fn => {
    if (busy >= max) await new Promise(r => waiting.push(r)); else busy++;
    try { return await fn(); } finally { const next = waiting.shift(); if (next) next(); else busy--; }
  };
}
const askDns = queue(16), openPage = queue(10);
const resolver = new dns.promises.Resolver({ timeout: 1500, tries: 2 });
const known = new Map(); // host → it exists (kept while the server runs)
// true / false, or null when nobody answered.
async function hostExists(host) {
  if (known.has(host)) return known.get(host);
  const is = await askDns(async () => {
    try { return (await resolver.resolve4(host)).length > 0; } catch (e) { return /ENOTFOUND|ENODATA|EBADNAME/.test(e.code || '') ? false : null; }
  });
  if (is !== null) { if (known.size > 20000) known.clear(); known.set(host, is); }
  return is;
}
async function loadPage(url) {
  try { return await openPage(() => withTimeout(httpGet(url, { timeoutMs: 6500, maxBytes: 400000, full: true }), 9000, null)); } catch (_) { return null; }
}

// → { confirmed: url|null, possible: url|null, unsure: some address could not be looked up }
async function guessSite(biz, where, log = () => {}, { load = loadPage, exists = hostExists, hosts = guessHosts(biz, where) } = {}) {
  if (!hosts.length) return { confirmed: null, possible: null, unsure: false };
  const there = await Promise.all(hosts.map(exists)), unsure = there.includes(null);
  // Nobody answered for some: the likeliest of those are simply tried.
  const live = [...hosts.filter((_, i) => there[i]), ...hosts.filter((_, i) => there[i] === null).slice(0, 3)].slice(0, 6);
  const verdicts = live.map(() => null); let silent = 0; // an address that did not answer may do so another day
  const look = async (host, i) => {
    const t = Date.now();
    // A server that does not answer at all will not answer on the old protocol either.
    const page = await load(`https://${host}/`) || (Date.now() - t < 4000 ? await load(`http://${host}/`) : null);
    if (!page) silent++;
    verdicts[i] = await checkPage(page, biz, where, load);
  };
  // Done when one of them is theirs, when all are read, or after twelve seconds with what is known by then.
  await withTimeout(new Promise((resolve) => {
    let left = live.length;
    if (!left) resolve();
    live.forEach((host, i) => look(host, i).catch(() => {}).then(() => { if (--left === 0 || (verdicts[i] && verdicts[i].is === 'yes')) resolve(); }));
  }), 12000, null);
  const theirs = verdicts.findIndex(v => v && v.is === 'yes');
  if (theirs >= 0) { log(`🌐 Own website found: ${live[theirs]}`); return { confirmed: verdicts[theirs].url, possible: null, unsure: false }; }
  const maybe = verdicts.find(v => v && v.is === 'maybe');
  return { confirmed: null, possible: maybe ? maybe.url : null, unsure: unsure || silent > 0 || verdicts.includes(null) };
}

// The addresses a social media name adds to those already tried: "@avindar_6" → avindar.net.
function handleHosts(biz, where, handle) {
  const tried = new Set(guessHosts(biz, where));
  return guessHosts({ handle }, where).filter(h => !tried.has(h));
}

// ── A website some directory gives for the business ──────────────────────────
// The directory ties the address to them, so it only has to be alive and not somebody
// else's by now: thecaliforniaburger.com, once a restaurant, is a "Webinar Hub" today.
const SHIELD = new Set([401, 403, 405, 406, 429, 503]); // "no robots, please": there is a site behind it
async function listedSite(url, biz, where, load = loadPage) {
  const root = u => { try { return new URL('/', u).href; } catch (_) { return null; } };
  if (!root(url) || isSocialOrDirectory(url)) return 'no';
  let page = await load(url);
  if ((!page || page.status >= 400) && !SHIELD.has(page && page.status) && root(url) !== url) page = (await load(root(url))) || page;
  if (!page) return 'no';
  if (SHIELD.has(page.status)) return 'yes';
  if (page.status >= 400 || isSocialOrDirectory(page.url) || PARKED.test(page.html.slice(0, 20000))) return 'no';
  if ((await checkPage(page, biz, where, load)).is !== 'no') return 'yes';
  const { head, text } = readPage(page.html), all = `${head} ${text}`;
  if (isAbout(biz.name, all, where.area) || mentionsBusiness(all, biz.name)) return 'yes';
  // Nothing to read, or written in other letters than the name: cannot tell.
  const words = nameWords(biz.name, where.area), script = words.latin.length ? /[a-z]{3}/gi : /[\u0621-\u064a]{3}/g;
  return text.length < 400 || (text.match(script) || []).length < 40 ? 'maybe' : 'no';
}

// A page that only sends the visitor on ("Redirecting…") is followed once.
const sendsOn = html => (html.length < 3000 && ((html.match(/http-equiv=["']?refresh["']?[^>]*url=['"]?([^"'>\s]+)/i) || html.match(/location(?:\.href)?\s*(?:=|\.replace\()\s*["']([^"']+)["']/i)) || [])[1]) || null;

// Reads the page and, when it fits but proves nothing, what it loads its text from
// (sites built as an app) or its contact page.
async function checkPage(page, biz, where, load = loadPage) {
  if (!page) return { is: 'no' };
  const next = page.status < 400 && !PARKED.test(page.html) && sendsOn(page.html);
  if (next) { let u = null; try { u = new URL(next, page.url).href; } catch (_) {} page = (u && u !== page.url && await load(u)) || page; }
  let is = whoseSite(page, biz, where);
  const url = new URL('/', page.url).href;
  if (is === 'yes' || page.status >= 400) return { is, url };
  const { text } = readPage(page.html), sameSite = u => { try { const x = new URL(u, page.url); return x.hostname === new URL(page.url).hostname ? x.href : null; } catch (_) { return null; } };
  if (text.length < 400) {
    const src = [...page.html.matchAll(/<script[^>]{1,300}?src=["']?([^"'\s>]{1,300})/gi)].map(m => sameSite(m[1])).filter(Boolean).find(u => /index|main|app|bundle/i.test(u));
    const js = src && await load(src);
    if (js && js.status < 400) is = whoseSite({ ...page, script: js.html }, biz, where);
  } else if (is === 'maybe') {
    const href = [...page.html.matchAll(/<a\b[^>]{0,300}?href=["']([^"'#]{1,300})["'][^>]{0,300}>([\s\S]{0,200}?)<\/a>/gi)].find(m => /contact|location|branch|visit|تواصل|اتصل|فروع|موقعنا/i.test(m[1] + m[2]));
    const more = href && sameSite(href[1]) && await load(sameSite(href[1]));
    if (more && more.status < 400) is = whoseSite({ ...page, html: page.html + more.html }, biz, where);
  }
  return { is, url };
}

module.exports = { queue, visibleText, findOwnSite, guessSite, listedSite, guessHosts, handleHosts, hostExists, whoseSite, checkPage, loadPage, candidateDomains, latinNameTokens, mentionsBusiness };
