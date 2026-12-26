// Thorough searches: the business has no direct number yet (none on its Google listing, or
// only a call-centre line). First the pages already found that are about this business are
// opened and read, which is free. Only then ONE more paid search asks for the number, and
// its pages are read too.
//
// It used to be an AI agent: up to five paid searches and a dozen AI requests for one number.
//
// Rules, no AI. Better no number than a stranger's number, so one counts only when
//   • it stands in a search result that is about this business, or
//   • a page about this business shows exactly one number, or
//   • two different sites about it show the same number.

const {
  serper, httpGet, withTimeout, extractPhones, pickPhone, normalizePhone, isValidPhone, isTollFreeNumber,
  toNational, getCountryCode, cleanSearchName,
} = require('./util');
const { isAbout } = require('./identity');
const { visibleText } = require('./own-site');
const { aboutKey, phonesAbout, boxIsAbout } = require('./serper-places');

// Pages that answer a server with a log-in wall or nothing.
const CLOSED = /(?:instagram|facebook|fb|tiktok|x|twitter|youtube|linkedin|snapchat|pinterest|tripadvisor)\.[a-z.]+\/|google\.[a-z.]+\/|goo\.gl|maps\.app|\.pdf(?:$|[?#])/i;
const arabicDigits = s => s.replace(/[\u0660-\u0669]/g, d => d.charCodeAt(0) - 0x660);

// The direct numbers a page shows: its call and WhatsApp buttons, else its text.
function numbersOn(html, cc) {
  const found = new Map();
  const add = (raw) => {
    if (!isValidPhone(raw, cc) || isTollFreeNumber(raw, cc)) return;
    const n = normalizePhone(raw), key = toNational(n, cc);
    if (n && key && !found.has(key)) found.set(key, n);
  };
  for (const m of html.matchAll(/(?:href=["']tel:|"telephone"\s{0,3}:\s{0,3}")((?:%2B|\+)?[\d\s().-]{7,20})/gi)) add(m[1].replace(/%2B/i, '+'));
  for (const m of html.matchAll(/(?:wa\.me\/|whatsapp\.com\/send\/?\?(?:[^"'\s]{0,40}&)?phone=)(?:%2B|\+)?(\d{8,15})/gi)) add('+' + m[1]);
  if (!found.size) for (const p of extractPhones(arabicDigits(visibleText(html)))) add(p);
  return found;
}

async function readPages(name, area, results, cc, done, log, local) {
  const pages = [];
  for (const r of results || []) {
    if (pages.length >= 3) break;
    if (!r.link || done.has(r.link) || !/^https?:\/\//i.test(r.link) || CLOSED.test(r.link) || !isAbout(name, r.title, area)) continue;
    done.add(r.link); pages.push(r.link);
  }
  if (!pages.length) return null;
  const read = await Promise.all(pages.map(async (url) => {
    const html = await withTimeout(httpGet(url, { timeoutMs: 7000, maxBytes: 300000 }), 8000, null);
    if (!html || html.length < 500 || (local && local.elsewhere(visibleText(html)))) return null; // a shop of the same name in another place
    return { host: new URL(url).hostname, numbers: numbersOn(html, cc) };
  }));
  const sites = new Map(), alone = new Map(); // number → sites that show it / shown as the only one
  for (const p of read.filter(Boolean)) for (const [key, raw] of p.numbers) {
    sites.set(key, (sites.get(key) || new Set()).add(p.host));
    if (p.numbers.size === 1) alone.set(key, raw);
    if (sites.get(key).size >= 2) { log(`📞 On two pages about them: ${raw}`); return raw; }
  }
  if (alone.size === 1) { const [raw] = alone.values(); log(`📞 On a page about them: ${raw}`); return raw; }
  return null;
}

async function findPhone({ name, city, country, address, website, results, cid, lat, lng, local }, log = () => {}) {
  const cc = getCountryCode(country), area = [city, country, address].filter(Boolean).join(' '), done = new Set();
  // Their own site, when they have one, knows best.
  if (website && !CLOSED.test(website)) {
    const html = await withTimeout(httpGet(website, { timeoutMs: 7000, maxBytes: 300000 }), 8000, null);
    const numbers = html ? [...numbersOn(html, cc).values()] : [];
    if (numbers.length) return numbers[0];
  }
  const free = await readPages(name, area, results, cc, done, log, local);
  if (free) return free;

  const business = { name, address, cid, lat, lng, local };
  const latin = /[a-z]{3}/i.test(name);
  const q = [cleanSearchName(name) || name, city, country, latin ? 'phone number' : 'رقم الهاتف'].filter(Boolean).join(' ');
  let data;
  try { data = await serper('/search', { q, gl: cc, hl: 'en', num: 10 }, process.env.SERPER_API_KEY, 10000, { about: aboutKey('phone', business) }); }
  catch { return null; }
  const kg = data.knowledgeGraph || {}, found = phonesAbout(business, data.organic, area, cc);
  if (kg.phoneNumber && boxIsAbout(business, kg, area)) found.push({ raw: kg.phoneNumber, weight: 4 });
  const pick = pickPhone(found, cc);
  if (pick && !isTollFreeNumber(pick, cc)) return pick;
  return readPages(name, area, data.organic, cc, done, log, local);
}

module.exports = { findPhone, numbersOn };
