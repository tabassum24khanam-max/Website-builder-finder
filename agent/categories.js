// One place that knows what each business category means to every data source.
//
//   key           — the canonical name the UI chip sends (also the display label)
//   aliases       — lowercase phrases people type in the custom-category box
//   osm           — OpenStreetMap [key, value] tag pairs
//   placesTypes   — Google Places API (New) Table-A types for the nearest-first scan
//   mapsTerm      — the phrase used to pan Google Maps (Serper /maps) at the pin
//   extraQueries  — extra English Google Maps phrasings (synonyms)
//   arabic        — Arabic phrasings; used when searching an Arabic-speaking area,
//                   because many Gulf businesses are listed only in Arabic
//
// Adding a category = add one entry here + one chip in public/index.html.

const CATEGORIES = {
  'Restaurants': {
    aliases: ['restaurant', 'restaurants', 'diner', 'diners', 'eatery', 'eateries', 'fast food', 'places to eat'],
    osm: [['amenity', 'restaurant'], ['amenity', 'fast_food']],
    placesTypes: ['restaurant'],
  },
  'Cafes': {
    aliases: ['cafe', 'cafes', 'café', 'cafés', 'coffee', 'coffee shop', 'coffee shops', 'coffeehouse', 'coffee house', 'specialty coffee'],
    osm: [['amenity', 'cafe'], ['amenity', 'coffee_shop']],
    placesTypes: ['cafe', 'coffee_shop'],
  },
  'Barbershops': {
    aliases: ['barber', 'barbers', 'barbershop', 'barbershops', 'barber shop', 'barber shops', 'hairdresser', 'hairdressers', 'hair salon', 'hair salons'],
    osm: [['shop', 'hairdresser'], ['amenity', 'barber']],
    placesTypes: ['barber_shop', 'hair_salon'],
  },
  'Salons': {
    aliases: ['salon', 'salons', 'beauty salon', 'beauty salons', 'nail salon', 'nail salons', 'nails', 'spa', 'spas', 'beauty'],
    osm: [['shop', 'beauty']],
    placesTypes: ['beauty_salon', 'nail_salon'],
  },
  'Clinics': {
    aliases: ['clinic', 'clinics', 'doctor', 'doctors', 'medical clinic', 'medical clinics'],
    osm: [['amenity', 'clinic'], ['amenity', 'doctors']],
    placesTypes: ['doctor', 'medical_lab'],
  },
  'Gyms': {
    aliases: ['gym', 'gyms', 'fitness', 'fitness center', 'fitness centers', 'fitness centre', 'fitness centres'],
    osm: [['leisure', 'fitness_centre'], ['leisure', 'sports_centre']],
    placesTypes: ['gym', 'fitness_center'],
  },
  'Bakeries': {
    aliases: ['bakery', 'bakeries', 'pastry', 'pastries', 'pastry shop', 'pastry shops'],
    osm: [['shop', 'bakery'], ['shop', 'pastry']],
    placesTypes: ['bakery'],
  },
  'Pharmacies': {
    aliases: ['pharmacy', 'pharmacies', 'drugstore', 'drug store', 'drug stores', 'chemist'],
    osm: [['amenity', 'pharmacy']],
    placesTypes: ['pharmacy', 'drugstore'],
  },
  'Dental': {
    aliases: ['dental', 'dentist', 'dentists', 'dental clinic', 'dental clinics', 'dentistry', 'orthodontist', 'orthodontists'],
    osm: [['amenity', 'dentist']],
    placesTypes: ['dental_clinic', 'dentist'],
  },
  'Hotels': {
    aliases: ['hotel', 'hotels', 'motel', 'motels', 'guest house', 'guest houses', 'guesthouse'],
    osm: [['tourism', 'hotel'], ['tourism', 'motel'], ['tourism', 'guest_house']],
    placesTypes: ['hotel', 'motel'],
  },
  'Car Repair': {
    aliases: ['car repair', 'auto repair', 'mechanic', 'mechanics', 'auto shop', 'auto shops', 'car workshop'],
    osm: [['shop', 'car_repair'], ['craft', 'car_repair']],
    placesTypes: ['car_repair'],
  },
  'Law Offices': {
    aliases: ['law office', 'law offices', 'lawyer', 'lawyers', 'attorney', 'attorneys', 'law firm', 'law firms', 'legal services'],
    osm: [['office', 'lawyer']],
    placesTypes: ['lawyer'],
  },
  // ── Added Dec 2026 ──────────────────────────────────────────────────────────
  'Contracting Companies': {
    aliases: ['contracting', 'contracting company', 'contracting companies', 'contractor', 'contractors', 'general contractor',
      'general contractors', 'general contracting', 'general contracting company', 'general contracting companies',
      'construction company', 'construction companies', 'building contractor', 'building contractors', 'construction contractor',
      'مقاولات', 'شركة مقاولات', 'شركات مقاولات', 'مؤسسة مقاولات', 'مقاولات عامة'],
    osm: [['office', 'construction_company'], ['craft', 'builder'], ['office', 'contractor']],
    placesTypes: ['general_contractor'],
    mapsTerm: 'contracting company',
    extraQueries: ['general contractor', 'construction company'],
    arabic: ['شركة مقاولات', 'مؤسسة مقاولات عامة'],
  },
  'Engineering Contracting': {
    aliases: ['engineering contracting', 'engineering contracting company', 'engineering contracting companies', 'engineering company',
      'engineering companies', 'engineering office', 'engineering offices', 'engineering consultancy', 'engineering consultant',
      'engineering consultants', 'mep contractor', 'electromechanical contractor',
      'مكتب هندسي', 'مكاتب هندسية', 'استشارات هندسية', 'مقاولات هندسية'],
    osm: [['office', 'engineer']],
    placesTypes: [],
    mapsTerm: 'engineering contracting company',
    extraQueries: ['engineering consultancy office', 'engineering company'],
    arabic: ['مكتب هندسي', 'شركة مقاولات هندسية'],
  },
  'Architecture Firms': {
    aliases: ['architecture', 'architecture firm', 'architecture firms', 'architect', 'architects', 'architectural office',
      'architectural design', 'architectural design office', 'architecture office',
      'مكتب معماري', 'تصميم معماري', 'مكتب تصميم معماري', 'مكاتب معمارية'],
    osm: [['office', 'architect']],
    placesTypes: [],
    mapsTerm: 'architecture firm',
    extraQueries: ['architectural design office', 'architect'],
    arabic: ['مكتب تصميم معماري', 'مكتب معماري'],
  },
  'Perfume Shops': {
    aliases: ['perfume', 'perfumes', 'perfume shop', 'perfume shops', 'perfume store', 'perfume stores', 'perfumery', 'fragrance',
      'fragrances', 'fragrance shop', 'oud', 'oud shop', 'attar', 'bakhoor', 'incense shop',
      'عطور', 'محل عطور', 'محلات عطور', 'عود', 'دهن عود', 'بخور', 'عطارة'],
    osm: [['shop', 'perfumery']],
    placesTypes: [],
    mapsTerm: 'perfume shop',
    extraQueries: ['perfume store', 'oud and perfumes'],
    arabic: ['محل عطور', 'عطور وعود'],
  },
};

const LOOKUP = new Map();
for (const [key, c] of Object.entries(CATEGORIES)) {
  LOOKUP.set(key.toLowerCase(), key);
  for (const a of c.aliases || []) LOOKUP.set(a.toLowerCase(), key);
}

function resolveCategoryKey(category) {
  const c = String(category || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return LOOKUP.get(c) || null;
}

function categoryInfo(category) {
  const key = resolveCategoryKey(category);
  return key ? { key, ...CATEGORIES[key] } : null;
}

// Arabic-speaking market? (country code from the form, or a well-known Gulf /
// Arab city in the area text when the country box was left empty.)
const ARABIC_GL = new Set(['sa', 'ae', 'kw', 'qa', 'bh', 'om', 'eg', 'jo', 'lb', 'iq', 'ma', 'dz', 'tn', 'ly', 'sd', 'ye', 'sy', 'ps']);
const ARABIC_CITY_RE = /\b(riyadh|jeddah|jiddah|dammam|khobar|dhahran|mecca|makkah|medina|madinah|taif|tabuk|abha|buraidah|hail|jubail|yanbu|dubai|abu dhabi|sharjah|ajman|doha|kuwait|manama|muscat|cairo|alexandria|amman)\b/i;
function isArabicMarket(gl, areaText) {
  return ARABIC_GL.has(String(gl || '').toLowerCase()) || ARABIC_CITY_RE.test(areaText || '') || /[؀-ۿ]/.test(areaText || '');
}

// Google Maps phrasings to run for a category in an area — the caller's own
// category text first, then synonyms, then Arabic (Arabic markets only).
function searchPhrases(category, { gl, areaText } = {}) {
  const info = categoryInfo(category);
  const out = [String(category || '').trim()];
  if (info) {
    // Interleave Arabic and English synonyms so a capped query list still
    // contains at least one of each.
    const en = info.extraQueries || [];
    const ar = isArabicMarket(gl, areaText) ? (info.arabic || []) : [];
    for (let i = 0; i < Math.max(en.length, ar.length); i++) { if (ar[i]) out.push(ar[i]); if (en[i]) out.push(en[i]); }
  }
  return out.filter((v, i, a) => v && a.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
}

// Phrase used to "pan the map" at the user's pin.
function mapsTerm(category) {
  const info = categoryInfo(category);
  return (info && info.mapsTerm) || category;
}

module.exports = { CATEGORIES, resolveCategoryKey, categoryInfo, searchPhrases, mapsTerm, isArabicMarket };
