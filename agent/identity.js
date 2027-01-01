// "Is this page about THIS business?" A phone number or Instagram may only be
// taken from a page that is. Without this, "Taco Mexico" got the Instagram of
// another taco shop, and small shops got the number of whoever ranked next.
// Better no number than a stranger's number.

const plain = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/['’`]/g, '');
const split = s => plain(s).split(/[^a-z0-9\u0621-\u064a]+/).filter(Boolean);
// "والمقاولات" / "للمقاولات" / "المقاولات" are the same word.
const stem = w => {
  if (!/[\u0621-\u064a]/.test(w)) return w;
  const s = w.replace(/^(?:وال|بال|فال|كال|ولل|لل|ال)/, '');
  return s.length >= 3 ? s : w;
};

// Words that say what a business is or where it is, never which one it is.
// One line per trade: an Instagram "@diamondnails" is not the dentist "Diamond Smile".
const TRADES = [
  'cafe cafes caffe coffee roastery roasters roaster specialty speciality espresso tea restaurant restaurants resto bistro kitchen cloud grill bakery patisserie sweets food foods pizza pizzeria burger burgers juice juices broast chicken shawarma sushi tacos taco donut donuts truck bar bars',
  'salon salons barber barbers barbershop gents ladies men mens women womens hair nail nails beauty spa cosmetics',
  'gym fitness', 'clinic clinics polyclinic poly medical dental dentist dr doctor pharmacy hospital hospitals emergency radiology laboratory laboratories', 'hotel travel tourism', 'laundry laundromat cleaners cleaning',
  'contracting contractor contractors construction building maintenance engineering engineers consulting consultants design interior decor architects architecture furniture',
  'real estate realty properties', 'perfumes perfume oud', 'marketing media advertising', 'car auto cars', 'florist florists flower flowers', 'jewelry jewellery fashion', 'supermarket grocery', 'academy school nursery', 'event events',
].map(split);
const GENERIC = new Set(split(`
 the and of for by in at al el sa ksa co company companies est establishment corp corporation inc incorporated ltd limited llc llp plc fz fze fzco dmcc group holding trading trade general new best first
 shop store stores market studio club center centre boutique lounge house kids gallery agency office offices services service solutions gcc intl international
 street road branch department reception entrance regional main head headquarters hq city mall tower saudi arabia arabian riyadh jeddah dammam makkah madinah khobar official
 مؤسسة شركة مكتب مجموعة محل محلات معرض مركز دار مصنع مقاولات عامة تجارة تجارية محدودة ذات مسؤولية عطور عود بخور استشارات هندسية هندسي هندسة معمارية
 معماري تصميم ديكور صيانة عزل خدمات حديثة عقارات عقارية سفر سياحة تسويق مطعم مطاعم مطبخ مطابخ كافيه كوفي قهوة مقهى محمصة مختصة شاي حلويات مخبز مخابز
 بيتزا برجر عصير عصائر فطائر مشويات شاورما تاكو دجاج مأكولات بروست بوفيه طلبات خارجية محاماة محامي محامون محامين قانونية قانوني فرع حلاق حلاقة صالون رجالي رجالية نسائي نسائية عناية رجل تجميل
 بيسترو عيادة عيادات مستشفى مستشفيات مستوصف قسم طوارئ اشعة مختبر مختبرات مجمع طبي طبية طب لطب اسنان دكتور دكتورة نادي رياضي صيدلية فندق مشغل ازياء حي شارع طريق مدينة الرياض جدة الدمام مكة المدينة السعودية العربية المملكة العليا
 و في من على`).concat(...TRADES).map(stem));

// "وقهوة" is "قهوة" with an "and" in front.
const isGeneric = w => GENERIC.has(w) || (w.length > 3 && w[0] === 'و' && GENERIC.has(stem(w.slice(1))));

// "Al Malqa" and "الملقا" are one district: both become "mlk". Recognises the searched
// area inside a name, and gives a hint which web address could be an Arabic name's.
const SOUND = { ب: 'b', ت: 't', ث: 't', ج: 'j', خ: 'k', د: 'd', ذ: 'd', ر: 'r', ز: 'z', س: 's', ش: 's', ص: 's', ض: 'd', ط: 't', ظ: 'd', غ: 'k', ف: 'f', ق: 'k', ك: 'k', ل: 'l', م: 'm', ن: 'n' };
const sound = w => (/[\u0621-\u064a]/.test(w) ? [...w].map(c => SOUND[c] || '').join('') : w.replace(/[^a-z]|[aeiouwyh]/g, '').replace(/x/g, 'ks').replace(/[qgc]/g, 'k').replace(/p/g, 'b').replace(/v/g, 'f')).replace(/(.)\1+/g, '$1');

// The words of a name that identify it, per script. `area`: city, district and address; `placed`: one of them stood in the name.
let town = { area: null }; // the words of the last area: it is the same one for thousands of names in a row
function nameWords(name, area = '') {
  if (town.area !== area) { const near = split(area).map(stem); town = { area, skip: new Set(near), sounds: new Set(near.filter(w => /^[a-z]+$/.test(w)).map(sound).filter(x => x.length >= 2)) }; }
  const { skip, sounds } = town;
  const all = split(name).map(stem).filter(w => !isGeneric(w) && !/^\d+$/.test(w));
  const ar = w => /[\u0621-\u064a]/.test(w);
  const own = all.filter(w => !skip.has(w) && !(ar(w) && sounds.has(sound(w))));
  return { latin: [...new Set(own.filter(w => !ar(w) && w.length >= 2))], arabic: [...new Set(own.filter(w => ar(w) && w.length >= 2))], placed: own.length < all.length };
}

// "Kaya Skin Clinic - Al Malqa | كايا" → "Kaya Skin Clinic كايا": without the branch and the slogans.
function mainName(name, area = '') {
  const parts = String(name || '').replace(/\([^)]*\)/g, ' ').split(/\s*[|•–—:,،/]\s*|\s+-\s*|\s*-\s+/);
  // The first part that says who it is: "مكتب المحامي / عبدالملك الشدي" is about the second.
  const part = (letters, script) => { const list = parts.filter(p => (p.match(letters) || []).length >= 3); return list.find(p => nameWords(p, area)[script].length) || list[0] || ''; };
  const main = `${part(/[a-z]/gi, 'latin')} ${part(/[\u0621-\u064a]/g, 'arabic').replace(/\sفرع\s.*$/, '')}`.trim(), { latin, arabic } = nameWords(main, area);
  return latin.length || arabic.length ? main : String(name || '');
}

// Is this title, or one part of it, simply the name? "شركة دعم للاستشارات | DAAM" is "مكتب دعم للاستشارات".
const bare = s => plain(s).replace(/^\s*(?:شركه|مكتب|مؤسسه|مجموعه|مجمع|مركز|محل|محلات|معرض|the|al)\s+/, '').replace(/[^a-z0-9\u0621-\u064a]+/g, '');
function isTitled(name, title, area = '') {
  const main = mainName(name, area), { latin, arabic } = nameWords(main, area), everyday = !latin.length && !arabic.length; // "مركز طبي": then only a long one
  const wanted = [main, ...main.split(/(?<=[a-z0-9'’&.)])\s+(?=[\u0621-\u064a])/i)].map(bare).filter(w => w.length >= (everyday ? 8 : 3));
  return String(title || '').split(/\s*[|•–—:،]\s*|\s+-\s*|\s*-\s+/).some(t => wanted.includes(bare(t)));
}

// Does this Instagram or TikTok name belong to this name? "@kayaskin.sa" is "Kaya Skin Clinic".
// Words of the town and the trade prove nothing: "@plazacamden" is not "Camden Place".
const HANDLE_ENDS = split('sa ksa sau uae ae dxb kw qa bh om uk usa us nj ny nyc ldn ruh jed me mena middleeast official hq online app com net the my im');
function handleFits(handle, name, area = '') {
  const main = mainName(name, area), { latin } = nameWords(main, area), own = latin.join(''), near = split(area).filter(w => /^[a-z]{3,}$/.test(w));
  const all = split(main.replace(/&/g, ' and ')).filter(w => /^[a-z0-9]+$/.test(w)), together = words => words.join('').replace(/^the/, '');
  const full = together(all), whole = together(all.filter(w => !near.includes(w))), parts = split(handle);
  let h = parts.join('').replace(/\d+$/, '').replace(/^the/, '');
  const known = [...HANDLE_ENDS, ...near, ...GENERIC].filter(w => /^[a-z]{2,}$/.test(w)).sort((a, b) => b.length - a.length);
  const trade = w => TRADES.findIndex(t => t.includes(w)), trades = all.map(trade).filter(t => t >= 0);
  const other = w => trades.length > 0 && trade(w) >= 0 && !trades.includes(trade(w)); // a trade this business is not in
  // "@primrosesalon" is not "Rose Salon": what stands in front of a short name must be a word of its own.
  const has = (words, least = 8) => words.length >= least && h.includes(words) && (words.length >= 12 || h.indexOf(words) <= 3 || known.includes(h.slice(0, h.indexOf(words))));
  if (has(full)) return true; // everyday words, but all of them: "@hobokenbarbershop"
  if (h.length < 3 || whole.length < 3) return false;
  if (has(whole) || (latin.length > 2 && has(latin[0] + latin[1].replace(/s$/, '')))) return true; // "Myron Mixon Pitmaster" is "@myronmixonbbq"
  const odd = parts.some(other) || known.some(w => w.length >= 4 && (h.endsWith(w) || h.startsWith(w)) && other(w));
  if (own.length >= 7 && !odd && latin.every(w => h.includes(w))) return true;
  if (own.length >= 4 && !odd && parts.some((_, i) => parts.some((_, j) => j >= i && parts.slice(i, j + 1).join('') === own))) return true; // "@my_pechka"
  // "@tao_riyadh", "@nerocafe": the name, or how it starts, and nothing but town or trade around it. "@sofitel" is not "So Fit".
  while (!odd) {
    if ((own.length >= 3 && h === own) || (h === whole && (own || whole.length >= 8))) return true;
    if (h.length >= 6 && !GENERIC.has(h) && (whole.startsWith(h) || h === latin[0])) return true;
    const end = known.find(w => h.length - w.length >= 3 && h.endsWith(w) && !/^(?:al|el|at|in|of|by|for|and|the)$/.test(w)), front = end ? null : known.find(w => h.length - w.length >= 3 && h.startsWith(w));
    if (!end && !front) return own.length >= 5 && h.length - own.length <= 3 && h.endsWith(own); // "@hikutlet"
    h = end ? h.slice(0, -end.length) : h.slice(front.length);
  }
  return false;
}

// "المسواك" and "AlMeswak" sound alike. A hint, never proof.
function soundsLike(arabic, host, title = '') {
  const there = sound(String(host).toLowerCase()), words = plain(title).split(/[^a-z]+/).filter(w => w.length >= 4).map(w => sound(w).replace(/^l/, ''));
  return [sound(arabic[0] || ''), arabic.map(sound).join('')].some(want => want.length >= 3 && (there.includes(want) || words.includes(want.replace(/^l/, ''))));
}

// Every identifying word must be there (one may be missing in a name of four or more).
function isAbout(name, text, area = '') {
  const { latin, arabic } = nameWords(name, area);
  const list = split(text).map(stem), words = new Set(list), joined = plain(text).replace(/[^a-z0-9\u0621-\u064a]+/g, '');
  const near = split(area).map(stem).filter(w => w.length >= 4 && !/^\d+$/.test(w));
  const hit = w => words.has(w) || (w.length >= 6 && joined.includes(w)) || (w.length >= 5 && /[a-z]s$/.test(w) && words.has(w.slice(0, -1)));
  for (const own of [latin, arabic]) {
    if (!own.length) continue;
    const found = own.filter(hit).length;
    if (found < own.length - (own.length >= 4 ? 1 : 0)) continue;
    // One short word ("TAO") is shared by many: the place must be named too.
    if (own.length === 1 && own[0].length <= (own === arabic ? 3 : 4) && near.length && !near.some(w => words.has(w))) continue;
    return true;
  }
  return false;
}

// "عيادات" or "Pizza Restaurant": nothing on the web can be tied to such a name.
function isNameless(name, area = '') { const w = nameWords(name, area); return !w.latin.length && !w.arabic.length; }

module.exports = { isAbout, isNameless, nameWords, mainName, isTitled, handleFits, soundsLike, plain };
