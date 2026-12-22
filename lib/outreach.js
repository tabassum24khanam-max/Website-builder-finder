// Pure helpers for the Messages page: which number to use, and what to say.
const { toNational, isValidPhone, isTollFreeNumber, knownCountryCode, DIAL } = require('../agent/util');

// Mobile shapes for countries where a landline can be told apart from a
// mobile. Anywhere else a valid, non-toll-free number is given the benefit of
// the doubt (US/CA numbers look the same either way).
const MOBILE = {
  sa: /^5\d{8}$/, ae: /^5\d{8}$/, kw: /^[569]\d{7}$/, qa: /^[3567]\d{7}$/, bh: /^[36]\d{7}$/, om: /^[79]\d{7}$/,
  jo: /^7\d{8}$/, eg: /^1\d{9}$/, gb: /^7\d{9}$/, fr: /^[67]\d{8}$/, de: /^1[5-7]\d{8,9}$/, es: /^[67]\d{8}$/,
  it: /^3\d{8,9}$/, pt: /^9\d{8}$/, nl: /^6\d{8}$/, tr: /^5\d{9}$/, in: /^[6-9]\d{9}$/, pk: /^3\d{9}$/, au: /^4\d{8}$/,
};
const ARABIC_COUNTRIES = new Set(['sa', 'ae', 'kw', 'qa', 'bh', 'om', 'jo', 'lb', 'eg', 'ma', 'tn', 'dz']);

// "+966 5…" says its own country, whatever the search said.
function countryOfNumber(raw, fallback) {
  const s = String(raw || '').trim();
  if (!/^(\+|00)/.test(s)) return fallback;
  const d = s.replace(/\D/g, '').replace(/^00/, '');
  if (fallback && DIAL[fallback] && d.startsWith(DIAL[fallback])) return fallback;
  const hit = Object.keys(DIAL).filter(cc => d.startsWith(DIAL[cc])).sort((a, b) => DIAL[b].length - DIAL[a].length)[0];
  return hit || null;
}

// Full international digits for a chat link, or null if it isn't a mobile.
function chatDigits(raw, country) {
  const cc = countryOfNumber(raw, knownCountryCode(country));
  if (!cc || !DIAL[cc] || !isValidPhone(raw, cc) || isTollFreeNumber(raw, cc)) return null;
  const nat = toNational(raw, cc);
  if (MOBILE[cc] && !MOBILE[cc].test(nat)) return null;
  return DIAL[cc] + nat;
}
function leadDigits(lead) {
  return chatDigits(lead.owner_phone, lead.country) || chatDigits(lead.phone, lead.country);
}

const DEFAULTS = {
  pitch_ar: 'السلام عليكم، معك {me}، أصمم مواقع للشركات وأساعدها في التسويق. بحثت عن {business} في قوقل وما لقيت لكم موقع. أقدر أجهز لكم نموذج مجاني تشوفونه قبل أي التزام. يناسبكم؟ وإذا ما تحبون أراسلكم، قولوا لي وأوقف على طول.',
  offer_ar: 'تمام، شكراً على ردكم. أقدم كذلك خدمة التسويق وإدارة حسابات التواصل الاجتماعي، وممكن أفيد {business} فيها. تحبون أرسل لكم التفاصيل؟ وإذا لا، ما راح أراسلكم مرة ثانية.',
  pitch_en: "Hi, I'm {me}. I build websites for businesses and help them with marketing. I looked up {business} on Google and couldn't find a website. I can make you a free sample to look at before you commit to anything. Would that be useful? If you'd rather not hear from me, just say so and I'll stop.",
  offer_en: "No problem, thanks for replying. I also help businesses with marketing and social media, and could do that for {business}. Would you like the details? If not, I won't message you again.",
};

function language(lead) {
  return ARABIC_COUNTRIES.has(knownCountryCode(lead.country)) || /[؀-ۿ]/.test(lead.name || '') ? 'ar' : 'en';
}
function fill(kind, lead, settings) {
  const key = `${kind}_${language(lead)}`;
  const text = settings[key] || DEFAULTS[key];
  // Function replacers: a "$&" inside a business name must stay literal.
  return text.replace(/\{me\}/g, () => settings.name || '').replace(/\{business\}/g, () => lead.name || '');
}

// The reverse of fill(): text edited on one business's card becomes the
// template for everyone, so that business's name must turn back into
// {business} or the next one would receive it.
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = s => `(?<![\\p{L}\\p{N}])${esc(s)}(?![\\p{L}\\p{N}])`;
function toTemplate(text, lead, settings) {
  const name = (lead.name || '').trim(), me = (settings.name || '').trim();
  let out = text;
  // Arabic glues prefixes onto names (لشركة…), so longer names match anywhere;
  // very short ones only as whole words.
  if (name) out = out.replace(new RegExp(name.length >= 4 ? esc(name) : word(name), 'giu'), () => '{business}');
  if (me) out = out.replace(new RegExp(word(me), 'gu'), () => '{me}');
  return out;
}

module.exports = { toTemplate, chatDigits, leadDigits, fill, language, DEFAULTS };
