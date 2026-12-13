// Does this business have its OWN website that Google Maps doesn't show?
//
// Being listed on directories / map sites (muqawlat.com, Yango, Yellow Pages)
// does NOT count — that's still a "no website" lead. What counts is a domain
// that belongs to the business, e.g. Nasser Faraj Contracting: no website on
// its Maps listing, but a directory shows "info@n-alfaraj.com" and
// n-alfaraj.com is the company's live site.
//
// Evidence collected during enrichment (search results that mention the
// business) → candidate domains from:
//   • emails on a non-free-mail domain (info@company.com)
//   • result links whose host contains a distinctive word of the name
// A candidate is CONFIRMED when its host contains a distinctive name word AND
// it loads as a real website (not a parked / for-sale page), or when the page
// itself shows the business name. Anything weaker is only a POSSIBLE site,
// shown as a ⚠️ flag on the lead — never a reason to drop it.

const { httpGet, isSocialOrDirectory, arabicNameTokens } = require('./util');

const FREE_MAIL = /(^|\.)(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|rocketmail|icloud|me|mac|aol|proton|protonmail|pm|yandex|gmx|mail|inbox|zoho|zohomail|qq|163|126|tutanota|fastmail|hey)\.[a-z.]{2,8}$/i;
const PARKED = /domain (is )?for sale|buy this domain|this domain (name )?(may be|is) for sale|parked (free|domain)|sedoparking|godaddy\.com\/domainsearch|dan\.com|afternic|hugedomains|domain has expired|account (has been )?suspended|coming soon|under construction|default web site page|index of \/|it works!/i;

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

module.exports = { findOwnSite, candidateDomains, latinNameTokens, mentionsBusiness };
