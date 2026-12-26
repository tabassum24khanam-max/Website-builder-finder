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
const GENERIC = new Set(split(`
 the and of for by in at al el sa ksa co company companies est establishment corp inc ltd llc group holding trading trade general new best first
 cafe cafes caffe coffee roastery roasters roaster specialty espresso tea restaurant restaurants resto bistro kitchen cloud grill bakery patisserie sweets
 food foods pizza pizzeria burger burgers juice juices broast chicken shawarma sushi tacos taco shop store stores market salon salons barber barbers barbershop
 gents ladies men mens women womens kids hair nail nails beauty spa studio gym fitness club clinic clinics medical center centre dental dentist dr doctor pharmacy hotel boutique lounge house
 contracting contractor contractors construction building maintenance engineering engineers consulting consultants office offices services service solutions
 design interior decor architects architecture real estate realty properties perfumes perfume oud travel tourism agency marketing media car auto cars
 street road branch regional main head headquarters hq city mall tower saudi arabia arabian riyadh jeddah dammam makkah madinah khobar official
 مؤسسة شركة مكتب مجموعة محل محلات معرض مركز دار مصنع مقاولات عامة تجارة تجارية محدودة ذات مسؤولية عطور عود بخور استشارات هندسية هندسي هندسة معمارية
 معماري تصميم ديكور صيانة عزل خدمات حديثة عقارات عقارية سفر سياحة تسويق مطعم مطاعم مطبخ مطابخ كافيه كوفي قهوة مقهى محمصة مختصة شاي حلويات مخبز مخابز
 بيتزا برجر عصير عصائر فطائر مشويات شاورما تاكو دجاج مأكولات بروست بوفيه طلبات خارجية فرع حلاق حلاقة صالون رجالي رجالية نسائي نسائية عناية رجل تجميل
 عيادة عيادات مجمع طبي طبية اسنان دكتور دكتورة نادي رياضي صيدلية فندق مشغل ازياء حي شارع طريق مدينة الرياض جدة الدمام مكة المدينة السعودية العربية المملكة العليا
 و في من على`).map(stem));

// "Al Malqa" and "الملقا" are one district: both become "mlk". Only used to
// recognise the searched area inside a name, never to recognise a business.
const SOUND = { ب: 'b', ت: 't', ث: 't', ج: 'j', خ: 'k', د: 'd', ذ: 'd', ر: 'r', ز: 'z', س: 's', ش: 's', ص: 's', ض: 'd', ط: 't', ظ: 'd', غ: 'k', ف: 'f', ق: 'k', ك: 'k', ل: 'l', م: 'm', ن: 'n' };
const sound = w => (/[\u0621-\u064a]/.test(w) ? [...w].map(c => SOUND[c] || '').join('') : w.replace(/[^a-z]|[aeiouwyh]/g, '').replace(/[qg]/g, 'k')).replace(/(.)\1+/g, '$1');

// The words of a name that identify it, per script. `area`: city, district and address.
function nameWords(name, area = '') {
  const near = split(area).map(stem), skip = new Set(near), sounds = new Set(near.filter(w => /^[a-z]+$/.test(w)).map(sound).filter(x => x.length >= 2));
  const all = split(name).map(stem).filter(w => !GENERIC.has(w) && !/^\d+$/.test(w));
  const ar = w => /[\u0621-\u064a]/.test(w);
  const own = all.filter(w => !skip.has(w) && !(ar(w) && sounds.has(sound(w))));
  return { latin: [...new Set(own.filter(w => !ar(w) && w.length >= 2))], arabic: [...new Set(own.filter(w => ar(w) && w.length >= 2))] };
}

// Every identifying word must be there (one may be missing in a name of four or more).
function isAbout(name, text, area = '') {
  const { latin, arabic } = nameWords(name, area);
  const list = split(text).map(stem), words = new Set(list), joined = plain(text).replace(/[^a-z0-9\u0621-\u064a]+/g, '');
  const near = split(area).map(stem).filter(w => w.length >= 4 && !/^\d+$/.test(w));
  const hit = w => words.has(w) || (w.length >= 6 && joined.includes(w));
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

module.exports = { isAbout, isNameless, nameWords, plain };
