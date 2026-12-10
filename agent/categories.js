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
  // ── Added Dec 2026 (terms, tags and types fact-checked against the Places
  //    API type tables, OSM taginfo and real Riyadh listings) ────────────────
  // Google Places: NONE of these four has a usable Table-A type
  // ('general_contractor' is Table B and is rejected in requests), so they rely
  // on text search. OSM coverage in Saudi Arabia is thin and randomly tagged,
  // so an Arabic/English NAME pass (osmNameRegex) is added next to the tags.
  'Contracting Companies': {
    aliases: ['contracting', 'contracting company', 'contracting companies', 'contractor', 'contractors', 'general contractor',
      'general contractors', 'general contracting', 'general contracting company', 'general contracting companies',
      'construction', 'construction company', 'construction companies', 'building contractor', 'building contractors',
      'construction contractor', 'renovation contractor', 'fit-out contractor', 'builder', 'builders',
      'مقاولات', 'مقاولات عامة', 'شركة مقاولات', 'شركات مقاولات', 'مؤسسة مقاولات', 'مؤسسات مقاولات', 'مقاول', 'مقاول عام'],
    osm: [['office', 'construction_company'], ['craft', 'builder'], ['company', 'construction'], ['office', 'construction'], ['craft', 'construction']],
    osmNameRegex: 'مقاولات|مقاول|contracting|contractor',
    placesTypes: [],
    mapsTerm: 'contracting company',
    extraQueries: ['general contractor', 'construction company'],
    arabic: ['مقاولات عامة', 'شركة مقاولات'],
  },
  'Engineering Contracting': {
    aliases: ['engineering contracting', 'engineering contracting company', 'engineering contracting companies', 'engineering company',
      'engineering companies', 'engineering office', 'engineering offices', 'engineering consultancy', 'engineering consultant',
      'engineering consultants', 'engineering consultancy office', 'mep contractor', 'electromechanical contractor',
      'electromechanical contracting',
      'مكتب هندسي', 'مكاتب هندسية', 'استشارات هندسية', 'مكتب استشارات هندسية', 'مقاولات هندسية', 'مقاولات كهروميكانيكية'],
    osm: [['office', 'engineer']],
    osmNameRegex: 'هندسي|هندسية|كهروميكانيك|engineering|electromechanical',
    placesTypes: [],
    mapsTerm: 'engineering office',
    extraQueries: ['engineering consultancy office', 'engineering contracting company'],
    arabic: ['مكتب هندسي', 'مكتب استشارات هندسية'],
  },
  'Architecture Firms': {
    aliases: ['architecture', 'architecture firm', 'architecture firms', 'architect', 'architects', 'architectural office',
      'architectural design', 'architectural design office', 'architecture office', 'architect office',
      'interior architecture', 'interior architecture office',
      'مكتب معماري', 'تصميم معماري', 'مكتب تصميم معماري', 'مكاتب معمارية', 'مكاتب التصميم الهندسي'],
    osm: [['office', 'architect'], ['office', 'interior_design']],
    osmNameRegex: 'معماري|معمارية|architect',
    placesTypes: [],
    mapsTerm: 'architecture firm',
    extraQueries: ['architectural design office', 'architect office'],
    arabic: ['مكتب تصميم معماري', 'مكتب معماري'],
  },
  // Avoid bare "oud"/"عود" (also the musical instrument), "attar"/"عطارة"
  // (herbalist / spice shop) and "fragrance" (air fresheners): always pair
  // with perfume words.
  'Perfume Shops': {
    aliases: ['perfume', 'perfumes', 'perfume shop', 'perfume shops', 'perfume store', 'perfume stores', 'perfumery', 'perfumeries',
      'oud perfume', 'oud perfumes', 'bakhoor', 'bukhoor', 'dehn al oud', 'dahn oud',
      'عطور', 'محل عطور', 'محلات عطور', 'دهن عود', 'عطور وعود', 'عود وبخور', 'بخور', 'دخون'],
    osm: [['shop', 'perfumery']],
    osmNameRegex: 'عطور|بخور|دخون|perfum|parfum',
    placesTypes: [],
    mapsTerm: 'perfume shop',
    extraQueries: ['perfume store', 'oud perfume store'],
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
// A recognised country decides on its own (so Alexandria VA / Medina OH /
// Cairo IL stay English). Only when the country box is empty or unknown do we
// fall back to the city name or Arabic script in the area text.
function isArabicMarket(country, areaText) {
  const { knownCountryCode } = require('./util');
  const gl = knownCountryCode(country);
  if (gl) return ARABIC_GL.has(gl);
  return ARABIC_CITY_RE.test(areaText || '') || /[\u0600-\u06FF]/.test(areaText || '');
}

// Google Maps phrasings to run for a category in an area — the caller's own
// category text first, then synonyms, then Arabic (Arabic markets only).
function searchPhrases(category, { country, areaText } = {}) {
  const info = categoryInfo(category);
  const out = [String(category || '').trim()];
  if (info) {
    // Interleave Arabic and English synonyms so a capped query list still
    // contains at least one of each.
    const en = info.extraQueries || [];
    const ar = isArabicMarket(country, areaText) ? (info.arabic || []) : [];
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
