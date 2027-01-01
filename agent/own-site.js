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
//   siteAmong    — reads the search results of the paid lookup: emails on a
//                  company domain, links whose address carries the name.
// The page itself is read before it counts. Anything weaker than proof is only a
// POSSIBLE site, shown as a ⚠️ flag on the lead — never a reason to drop it.

const dns = require('dns');
const { httpGet, withTimeout, isMisspelt, isSocialOrDirectory, toNational, tldCountryConflict, knownCountryCode, DIAL } = require('./util');
const { isAbout, nameWords, mainName, isTitled, soundsLike, plain } = require('./identity');
const { categoryInfo, isArabicMarket } = require('./categories');

// An address at a mail provider says nothing about a website. Nor does one at an internet
// company ("austin.rr.com", "uol.com.br"), unless that is their name: info@terra.sa of "Terra".
const setOf = s => new Set(s.split(' '));
const WEBMAIL = setOf('gmail googlemail hotmail outlook live msn windowslive yahoo ymail rocketmail icloud me mac aol proton protonmail pm yandex gmx mail email inbox zoho zohomail ' +
  'qq 163 126 tutanota fastmail hey rediffmail atomicmail hanmail foxmail kpnmail webmail');
const INTERNET_COMPANIES = setOf('usa post web free orange wanadoo sfr laposte libero virgilio tiscali pec t-online terra uol bol ig telefonica bigpond optusnet ozemail iinet tpg xtra comcast verizon att sbcglobal bellsouth cox ' +
  'charter earthlink optonline rcn rr juno frontier windstream centurylink rogers shaw telus sympatico bell videotron prodigy btinternet btconnect virginmedia talktalk ntlworld blueyonder sky emirates eim batelco qualitynet ' +
  'omantel singnet starhub pacific vsnl telkomsa mweb ttnet superonline mynet naver daum sina sohu hinet netvigator pldtdsl seznam wp o2 onet interia ukr rambler bk list abv ziggo telenet skynet bluewin telia ovi alice globo bellnet');
const isMailProvider = (host, named) => { const at = host.replace(/\.(?:(?:com|co|net)\.)?[a-z]{2,4}$/, '').split('.').pop(); return WEBMAIL.has(at) || (!named && (INTERNET_COMPANIES.has(at) || isMisspelt(host))); };
// A café with such an address belongs to a hotel group, a university or a ministry.
const BIG_HOUSE = /(?:^|\.)(?:(?:hilton|hyatt|accor|ihg|marriott|sofitel|novotel|lemeridien|ritzcarlton|sheraton|westin|movenpick|rotana|radisson[a-z]*|shangri-la|nh-hotels|fourseasons|fairmont|swissotel|raffles|jumeirah|rixos|kempinski|anantara|millenniumhotels|wyndham|bestwestern|dusit|mohg|the-ascott)\.com|(?:gov|mil|gob|gouv)(?:\.[a-z]{2})?|edu|ac\.[a-z]{2})$/;
const isBigHouse = email => BIG_HOUSE.test(String(email || '').split('@')[1] || '');
const PARKED = /domain (is )?for sale|\.[a-z]{2,8} is for sale|premium domain|buy this domain|this domain (name )?(may be|is) for sale|parked (free|domain)|sedoparking|godaddy\.com\/domainsearch|dan\.com|afternic|hugedomains|domain has expired|account (has been )?suspended|coming soon|under construction|default web site page|index of \/|it works!|location\.href\s*=\s*["']\/lander|domain (name )?is (available|registered)|welcome to nginx|website is (not available|no longer)/i;

const hostCore = (h) => String(h || '').toLowerCase().replace(/^www\./, '').replace(/\.[a-z.]+$/, '').replace(/[^a-z0-9]/g, '');

function safeHost(h) {
  h = String(h || '').toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)) return null;          // real public-looking hostname only
  if (/\.(local|localhost|internal|lan|home|corp|test|invalid|example)$/.test(h)) return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return null;
  return h;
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
const NOT_A_KIND = new Set('company companies office offices center centre service services shop shops store stores general group'.split(' '));
function talksAbout(text, biz) {
  const info = categoryInfo(biz.searchedCategory || biz.category);
  if (info && TALKS_ABOUT[info.key]) return TALKS_ABOUT[info.key].test(text);
  if (info && info.osmNameRegex) { try { return new RegExp(info.osmNameRegex, 'i').test(text); } catch (_) {} }
  const words = String(`${biz.category || ''} ${biz.searchedCategory || ''}`).toLowerCase().split(/[^a-z\u0621-\u064a]+/).filter(w => w.length >= 4 && !NOT_A_KIND.has(w));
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
    .map(m => unescape((m.match(/content=(?:"([^"]{0,400})|'([^']{0,400}))/i) || []).slice(1).find(Boolean))).filter(Boolean);
  const links = [...html.matchAll(/\bhref=["']([^"'?#]{2,200})/gi)].map(m => m[1]).join(' ').slice(0, 40000);
  return { head: [title, ...meta].join(' | '), text: visibleText(html), facts: factsOf(html), links };
}
const WORLD = /\b(?:albania|argentina|australia|austria|belgium|brazil|canada|chile|china|colombia|croatia|denmark|egypt|finland|france|germany|greece|india|indonesia|ireland|italy|japan|kenya|malaysia|mexico|morocco|netherlands|norway|poland|portugal|romania|serbia|singapore|spain|sweden|switzerland|thailand|turkey|ukraine|vietnam)\b/g;
const WORLD_ANY = new RegExp(WORLD.source.replace('albania|', 'albania|usa|united states|united kingdom|scotland|california|london|new york|'));
const joinDigits = s => String(s || '').replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x660).replace(/(\d)[\s().\-\u200e\u200f\u202a-\u202c]{1,3}(?=\d)/g, '$1');

// Small markets, where "in this country" already says a lot. In a large one the
// town itself must be named: half of America has a "Cohen Law".
const SMALL = new Set(['sa', 'ae', 'kw', 'qa', 'bh', 'om', 'jo', 'lb', 'sg', 'hk', 'ie', 'nz']);

// Does a text name the searched place (in a small market: or the country)?
function namesPlace({ country, area = '', near = area } = {}) {
  const words = s => plain(s).split(/[^a-z\u0621-\u064a]+/).filter(w => w.length >= 4 && !NOT_A_PLACE.has(w));
  const places = words(near), land = SMALL.has(knownCountryCode(country)) ? words(country) : [];
  return (text, { worldwide = false } = {}) => { const low = plain(text); return (worldwide ? places : places.concat(land)).some(w => low.includes(w) || (IN_ARABIC[w] && String(text).includes(IN_ARABIC[w]))); };
}

// 'yes' = theirs, 'maybe' = the name fits but nothing ties it to this place, 'no'.
// `near`: the searched district and city. `area` may hold the street address too, whose words prove nothing.
function whoseSite(page, biz, { country, area = '', near = area, strict = false } = {}) {
  if (!page || !page.html || page.status >= 400 || PARKED.test(page.html.slice(0, 20000))) return 'no';
  if (isSocialOrDirectory(page.url)) return 'no';
  const cc = knownCountryCode(country), { head, text, facts, links } = readPage(page.html), host = new URL(page.url).hostname.toLowerCase();
  const raw = joinDigits(page.html + (page.script || '')), all = `${head} ${text} ${facts} ${page.script || ''}`;
  const national = toNational(biz.phone, cc || 'sa');
  if (national.length >= 7 && raw.includes(national)) return 'yes'; // their number stands on it
  if (tldCountryConflict(page.url, cc || '')) return 'no';
  const words = nameWords(mainName(biz.name, area), area), own = words.latin.length >= words.arabic.length ? words.latin : words.arabic, lone = own.length === 1 && words.placed;
  if (!own.length) return 'no';
  // "المسواك" on a page in English: "AlMeswak". Good for a flag, not more.
  if (!carriesName({ host, head, text: strict ? '' : `${text.slice(0, 40000)} ${facts}` }, biz, { country, area })) return !words.latin.length && soundsLike(own, host, head) && talksAbout(all, biz) ? 'maybe' : 'no';
  const low = `${plain(all)} ${links.toLowerCase()}`, dial = cc && DIAL[cc], small = SMALL.has(cc);
  const titled = squeeze(mainName(biz.name, area)).length >= 8 && isTitled(biz.name, head, area); // the title is the whole name, kind of business included
  const rare = !lone && (own.length >= 2 || own[0].length >= 7), clear = rare || (!lone && titled); // a name few others have
  const worldwide = [...new Set(low.match(WORLD) || [])].length > 6; // a list of all countries
  const here = namesPlace({ country, near })(`${all} ${links}`, { worldwide })
    || (small && (host.endsWith('.' + cc) || (dial && new RegExp('\\+' + dial + '\\d{7}').test(raw))))
    || (cc === 'sa' && (/\bksa\b/.test(low) || /(?:sa|ksa)$/.test(hostCore(host)) || /(?<!\d)9200\d{5}(?!\d)/.test(raw)))
    || (rare && small && isArabicMarket(country, area) && /[\u0621-\u064a]{4}/.test(text)); // it speaks to this region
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
  const words = nameWords(biz.name, where.area), low = plain(all);
  if (isAbout(biz.name, all, where.area) || [...words.latin, ...words.arabic].some(w => w.length >= 4 && low.includes(w)) || nameInHost(new URL(page.url).hostname, biz, where) === 'all') return 'yes';
  // Nothing to read, or written in other letters than the name: cannot tell.
  const script = words.latin.length ? /[a-z]{3}/gi : /[\u0621-\u064a]{3}/g;
  return text.length < 400 || (text.match(script) || []).length < 40 ? 'maybe' : 'no';
}

// ── The website behind their e-mail address ──────────────────────────────────
// "info@joekoenjewelers.com" → joekoenjewelers.com. Null for a mail provider's.
function mailHost(email, biz, where) {
  const h = safeHost(String(email || '').split('@')[1]);
  return h && !isMailProvider(h, nameInHost(h, biz, where)) && !isSocialOrDirectory(h) ? h : null;
}
// Can a letter to it arrive at all? Not when nobody has that address any more.
async function mailArrives(host) {
  const boxes = await askDns(() => resolver.resolveMx(host).then(l => l.length > 0, e => (/ENOTFOUND|ENODATA/.test(e.code || '') ? false : null)));
  return boxes !== false || (await hostExists(host)) !== false;
}
// Mostly their own, when the address or the page has their name. It can also be the company
// they belong to, or a page that is not ready yet: then it is only a hint.
async function mailSite(host, biz, where, load = loadPage) {
  for (const url of [`https://${host}/`, `http://${host}/`]) {
    const page = await load(url), shut = !!page && SHIELD.has(page.status);
    if (!page || (page.status >= 400 && !shut)) continue;
    if (isSocialOrDirectory(page.url)) break;
    if (PARKED.test(page.html.slice(0, 20000))) return { confirmed: null, possible: /coming soon|under construction/i.test(page.html) ? url : null };
    const { latin, arabic } = nameWords(mainName(biz.name, where.area), where.area), { head, text } = readPage(page.html);
    const theirs = (latin.length || arabic.length) && (!!nameInHost(host, biz, where) || (arabic.length > 0 && soundsLike(arabic, host)) || (!shut && isAbout(biz.name, `${head} ${text}`, where.area)));
    return theirs || (!shut && (await checkPage(page, biz, where, load)).is === 'yes') ? { confirmed: url, possible: null } : { confirmed: null, possible: url };
  }
  return { confirmed: null, possible: null };
}

// The whole name as it would be written in an address, kind of business and town included:
// "thebarberhouse", "thesalondubai", "myhobokenhair".
const labelsOf = host => String(host || '').toLowerCase().replace(/^www\./, '').split('.').slice(0, -1).map(l => l.replace(/[^a-z0-9]/g, ''));
const squeeze = s => plain(s).replace(/[^a-z0-9\u0621-\u064a]+/g, '');
function isWholeName(host, biz, where) {
  const labels = labelsOf(host), whole = squeeze(mainName(biz.name, where.area)).replace(/[^a-z0-9]/g, '');
  return (whole.length >= 9 && labels.some(l => l.includes(whole))) || guessHosts(biz, where).some(h => labels.includes(h.split('.')[0].replace(/-/g, '')));
}
// "Rose" and "So Fit" are parts of many other words ("Primrose", "Sofitel").
const isShort = words => words.join('').length < 7;

// Does the address carry the name? 'all' of its own words ("marcorestaurant.com"), 'some' of
// them, or null. Words like "nail", "salon" and "studio" are everybody's and prove nothing.
function nameInHost(host, biz, where = {}) {
  const labels = labelsOf(host), joined = labels.join(''), { latin } = nameWords(mainName(biz.name, where.area), where.area);
  const own = latin.join('');
  if ((!isShort(latin) && latin.every(w => joined.includes(w))) || (own.length >= 3 && labels.includes(own)) || isWholeName(host, biz, where)) return 'all';
  const initials = String(biz.name || '').split(/[^A-Za-z]+/).filter(w => w && !/^(?:and|the|of|for|in|by)$/i.test(w)).map(w => w[0]).join('').toLowerCase(); // "Human Relations Institute and Clinics" → hric
  return latin.some(w => w.length >= 4 && joined.includes(w)) || (initials.length >= 4 && initials.length < 8 && labels.some(l => l.startsWith(initials))) ? 'some' : null;
}

// Does a page call itself by this name? One word ("Kantami") must be in its title.
function carriesName({ host, head, text }, biz, where) {
  const name = mainName(biz.name, where.area), { latin, arabic, placed } = nameWords(name, where.area);
  // "شركة الشقران للتكييف والأعمال" calls itself "الشقران" on alshagran.com.sa.
  if (isTitled(name, head, where.area) || (!latin.length && arabic.length && soundsLike(arabic, host) && isAbout(arabic[0], head))) return true;
  return [latin, arabic].some((own) => {
    if (!own.length) return false;
    // "Al Malqa Compound" without the district is an ordinary word: the name must be there as a whole.
    if (own.length === 1 && placed) return squeeze(`${host} ${head} ${text}`).includes(squeeze(name).replace(/^(?:al|the)/, '')) || labelsOf(host).some(l => l.startsWith(own[0]));
    if (isShort(own)) return new RegExp(`(?:^|[^a-z0-9\u0621-\u064a])(?:وال|ال|لل)?${own.join('[^a-z0-9\u0621-\u064a]*(?:وال|ال|لل)?')}(?![a-z0-9\u0621-\u064a])`).test(plain(own.length > 1 ? `${head} ${text}` : head)) || isWholeName(host, biz, where);
    return own.length > 1 ? isAbout(name, `${head} ${text}`, where.area) : squeeze(head).includes(own[0]);
  });
}

const EMAIL_G = /\b[A-Za-z0-9._%+\-]{1,64}@([A-Za-z0-9.\-]{1,100}\.[A-Za-z]{2,10})\b/g;
// A website of theirs among the results of a look-up. Google also shows the shop next
// door, so a page only counts when it is about them. Free.
// → { confirmed: url|null, possible: url|null }
async function siteAmong(them, results, where, log = () => {}, { load = loadPage } = {}) {
  const biz = them.latin ? { ...them, name: `${them.latin} | ${them.name}` } : them; // how an Arabic name is written in Latin letters, if a map knows it
  const cc = knownCountryCode(where.country) || '', here = namesPlace(where), found = new Map(); // host → what speaks for it
  const name = mainName(biz.name, where.area), { latin, arabic, placed } = nameWords(name, where.area), nameless = !latin.length && !arabic.length;
  const phrase = squeeze(name), whole = host => isWholeName(host, biz, where);
  const clear = Math.max(latin.length, arabic.length) >= 2 || (!placed && latin.concat(arabic).some(w => w.length >= 7)); // a name few others have
  // A name of everyday words ("The Barber House") must be there as a whole. So may a short one: "ياس للعطور".
  const isOurs = (text, title) => (phrase.length >= 8 && squeeze(text).includes(phrase)) || isTitled(name, title, where.area) || (!nameless && isAbout(name, text, where.area));
  const add = (host, points, by = null, titled = false) => {
    host = safeHost(host); if (!host) return;
    host = host.replace(/^www\./, '');
    if (isSocialOrDirectory(host) || tldCountryConflict(`https://${host}/`, cc)) return;
    const old = found.get(host) || { points: 0, by: null, titled: false };
    found.set(host, { points: Math.max(points, old.points), by: by || old.by, titled: titled || old.titled });
  };
  for (const r of results || []) {
    const text = `${r.title || ''} ${r.snippet || ''}`, about = isOurs(text, r.title);
    if (about) for (const m of text.matchAll(EMAIL_G)) { const named = nameInHost(m[1], biz, where); if (!isMailProvider(m[1].toLowerCase(), named)) add(m[1], named ? 3 : 1, named && !nameless ? 'email' : null); }
    let u; try { u = new URL(r.link); } catch (_) { continue; }
    const named = nameInHost(u.hostname, biz, where), depth = u.pathname.split('/').filter(Boolean).length;
    const titled = depth <= 1 && phrase.length >= 8 && isTitled(name, r.title, where.area); // "ياس للعطور | Shop": the whole name, worth a flag at least
    if (named === 'all') add(u.hostname, about ? 3 : 2, about && !nameless && here(text) ? 'link' : null);
    else if (named) add(u.hostname, 1);
    // Their name in the title only: "مدائن ريما" → madainrema.sa. An inner page may be a directory's: its front page decides, after the others.
    else if (about && (clear || !latin.length) && (latin.length || depth <= 1) && isOurs(r.title, r.title)) add(u.hostname, latin.length ? (depth ? 0.5 : 1) : depth ? 1 : 2, null, titled);
    else if (!latin.length && soundsLike(arabic, u.hostname, r.title)) add(u.hostname, 1);
  }
  const list = [...found].sort((a, b) => b[1].points - a[1].points).slice(0, 3);
  const verdicts = await Promise.all(list.map(async ([host, { points, by, titled }]) => {
    const url = `https://${host}/`;
    const page = await load(url) || await load(`http://${host}/`);
    const shut = !!page && SHIELD.has(page.status), parked = !!page && PARKED.test(page.html.slice(0, 20000)), dead = !page || (page.status >= 400 && !shut) || parked;
    if (by === 'link' && clear) return { is: parked ? 'maybe' : 'yes', url }; // their name in the address, and Google's own text names them and the place
    if (by === 'email') return { is: dead ? 'no' : 'yes', url }; // an address used only for email is not a website
    if (dead || shut) return { is: points < 3 ? 'no' : shut ? 'yes' : 'maybe', url };
    const { is, blank } = await checkPage(page, biz, { ...where, strict: points < 2 }, load);
    if (points === 3) return { is: is === 'yes' || (clear && (is === 'maybe' || (blank && whole(host)))) ? 'yes' : 'maybe', url }; // blank: built with scripts, nothing to read
    if (points === 2) return { is: is === 'no' && (blank || titled || whole(host)) ? 'maybe' : is, url };
    // Only part of the name in the address, or none: the page must carry the whole name in its title.
    // "Kathleen Facials & Skincare" → "Kathleen Skincare", same town, same kind of business: worth a flag.
    const part = latin.filter(w => host.replace(/[^a-z0-9]/g, '').includes(w));
    if (is === 'no' && part[0] === latin[0] && String(part[0]).length >= 5 && (await checkPage(page, { ...biz, name: part.join(' ') }, { ...where, strict: true }, load)).is === 'yes') return { is: 'maybe', url };
    return { is, url };
  }));
  const theirs = verdicts.find(v => v.is === 'yes'), maybe = verdicts.find(v => v.is === 'maybe');
  if (theirs) log(`🌐 Own website found: ${theirs.url}`);
  else if (maybe) log(`⚠️  Possible own website (not confirmed): ${maybe.url}`);
  return { confirmed: theirs ? theirs.url : null, possible: !theirs && maybe ? maybe.url : null };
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
  const { text } = readPage(page.html), blank = text.length < 400, sameSite = u => { try { const x = new URL(u, page.url); return x.hostname === new URL(page.url).hostname ? x.href : null; } catch (_) { return null; } };
  if (blank) {
    const src = [...page.html.matchAll(/<script[^>]{1,300}?src=["']?([^"'\s>]{1,300})/gi)].map(m => sameSite(m[1])).filter(Boolean).find(u => /index|main|app|bundle/i.test(u));
    const js = src && await load(src);
    if (js && js.status < 400) is = whoseSite({ ...page, script: js.html }, biz, where);
  } else if (is === 'maybe') {
    const href = [...page.html.matchAll(/<a\b[^>]{0,300}?href=["']([^"'#]{1,300})["'][^>]{0,300}>([\s\S]{0,200}?)<\/a>/gi)].find(m => /contact|location|branch|visit|تواصل|اتصل|فروع|موقعنا/i.test(m[1] + m[2]));
    const more = href && sameSite(href[1]) && await load(sameSite(href[1]));
    if (more && more.status < 400) is = whoseSite({ ...page, html: page.html + more.html }, biz, where);
  }
  if (is === 'maybe' && biz.local && biz.local.elsewhere(text)) is = 'no'; // the shop of the same name in another state
  return { is, url, blank };
}

module.exports = { queue, visibleText, guessSite, listedSite, isMailProvider, isBigHouse, mailHost, mailArrives, mailSite, siteAmong, namesPlace, nameInHost, guessHosts, handleHosts, hostExists, whoseSite, checkPage, loadPage };
