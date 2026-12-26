// Where is a phone number from? The listings around show it, in every town: when all of
// them start with 201 or 551, a page with "(484)" is about a shop of the same name in
// another state, not about the salon in Hoboken. A page that names the town still counts.
//
// Only numbers that carry a place can say so: all of North America's, elsewhere the
// landlines. No verdict with fewer than five such numbers to compare with.
const { extractPhones, isTollFreeNumber, isValidPhone, toNational, knownCountryCode } = require('./util');
const { namesPlace } = require('./own-site');

// country → [the part that says where, digits in all, without the 0]
const CODES = { us: [/^[2-9]\d\d/, 10], ca: [/^[2-9]\d\d/, 10], sa: [/^1[1-7]/, 9], ae: [/^[2-4679]/, 8], gb: [/^(?:2\d|1\d\d)/, 10], au: [/^[2378]/, 9] };
function codeOf(raw, cc) {
  const n = CODES[cc] && !isTollFreeNumber(raw, cc) && isValidPhone(raw, cc) ? toNational(raw, cc) : '';
  return n && n.length === CODES[cc][1] ? (n.match(CODES[cc][0]) || [null])[0] : null;
}

// `near`: the searched town and district.
function localNumbers({ country, near = '' }) {
  const cc = knownCountryCode(country), codes = new Set(), named = namesPlace({ country, near }); let seen = 0;
  const foreign = (raw) => { const code = codeOf(raw, cc); return !!code && seen >= 5 && !codes.has(code); };
  return {
    add(raw) { const code = codeOf(raw, cc); if (code) { codes.add(code); seen++; } },
    foreign,
    // Does this text speak of another place: numbers from elsewhere only, and not a word about the town?
    elsewhere(text) { const list = extractPhones(text).filter(p => codeOf(p, cc)); return list.length > 0 && list.every(foreign) && !named(text); },
  };
}

module.exports = { localNumbers };
