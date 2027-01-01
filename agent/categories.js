// One place that knows what each business category means to every data source.
//
//   key           — the canonical name the UI chip sends (also the display label)
//   aliases       — lowercase phrases people type in the custom-category box
//   osm           — OpenStreetMap [key, value] tag pairs
//   placesTypes   — Google Places API (New) Table-A types for the nearest-first scan
//   open          — the same kind in the free open map (agent/open-places.js), as a pattern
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
    open: 'restaurant|food_truck|sandwich_shop|>diner|steakhouse|salad_bar|tapas_bar|gastropub',
  },
  'Cafes': {
    aliases: ['cafe', 'cafes', 'café', 'cafés', 'coffee', 'coffee shop', 'coffee shops', 'coffeehouse', 'coffee house', 'specialty coffee'],
    osm: [['amenity', 'cafe'], ['amenity', 'coffee_shop']],
    placesTypes: ['cafe', 'coffee_shop'],
    open: 'coffee|>cafe$|tea_room',
  },
  'Barbershops': {
    aliases: ['barber', 'barbers', 'barbershop', 'barbershops', 'barber shop', 'barber shops', 'hairdresser', 'hairdressers', 'hair salon', 'hair salons'],
    osm: [['shop', 'hairdresser'], ['amenity', 'barber']],
    placesTypes: ['barber_shop', 'hair_salon'],
    open: '>barber',
  },
  'Salons': {
    aliases: ['salon', 'salons', 'beauty salon', 'beauty salons', 'nail salon', 'nail salons', 'nails', 'spa', 'spas', 'beauty'],
    osm: [['shop', 'beauty']],
    placesTypes: ['beauty_salon', 'nail_salon'],
    open: 'beauty_salon|nail_salon|hair_salon|>spa\\b|skin_care_and_makeup',
  },
  'Clinics': {
    aliases: ['clinic', 'clinics', 'doctor', 'doctors', 'medical clinic', 'medical clinics'],
    osm: [['amenity', 'clinic'], ['amenity', 'doctors']],
    placesTypes: ['doctor', 'medical_lab'],
    open: 'outpatient_care_facility|dermatology|^health_care$',
  },
  'Gyms': {
    aliases: ['gym', 'gyms', 'fitness', 'fitness center', 'fitness centers', 'fitness centre', 'fitness centres'],
    osm: [['leisure', 'fitness_centre'], ['leisure', 'sports_centre']],
    placesTypes: ['gym', 'fitness_center'],
    open: '>gym|fitness_studio',
  },
  'Bakeries': {
    aliases: ['bakery', 'bakeries', 'pastry', 'pastries', 'pastry shop', 'pastry shops'],
    osm: [['shop', 'bakery'], ['shop', 'pastry']],
    placesTypes: ['bakery'],
    open: 'bakery|pastry|cake_shop|patisserie',
  },
  'Pharmacies': {
    aliases: ['pharmacy', 'pharmacies', 'drugstore', 'drug store', 'drug stores', 'chemist'],
    osm: [['amenity', 'pharmacy']],
    placesTypes: ['pharmacy', 'drugstore'],
    open: '>pharmacy$|>drug_store$',
  },
  'Dental': {
    aliases: ['dental', 'dentist', 'dentists', 'dental clinic', 'dental clinics', 'dentistry', 'orthodontist', 'orthodontists'],
    osm: [['amenity', 'dentist']],
    placesTypes: ['dental_clinic', 'dentist'],
    open: 'dental|dentist|orthodon',
  },
  'Hotels': {
    aliases: ['hotel', 'hotels', 'motel', 'motels', 'guest house', 'guest houses', 'guesthouse'],
    osm: [['tourism', 'hotel'], ['tourism', 'motel'], ['tourism', 'guest_house']],
    placesTypes: ['hotel', 'motel'],
    open: '^lodging>(?:hotel|motel|resort|hostel|guest|inn|bed_and|service_apartment)',
  },
  'Car Repair': {
    aliases: ['car repair', 'auto repair', 'mechanic', 'mechanics', 'auto shop', 'auto shops', 'car workshop'],
    osm: [['shop', 'car_repair'], ['craft', 'car_repair']],
    placesTypes: ['car_repair'],
    open: 'automotive_repair|auto_body|oil_change|>tire|automotive_service$',
  },
  'Law Offices': {
    aliases: ['law office', 'law offices', 'lawyer', 'lawyers', 'attorney', 'attorneys', 'law firm', 'law firms', 'legal services'],
    osm: [['office', 'lawyer']],
    placesTypes: ['lawyer'],
    open: 'legal_service',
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
    open: 'building_or_construction_service$|construction_services|>contractor|general_contract',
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
    open: 'engineering_service',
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
    open: 'architect',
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
    open: 'perfume',
    mapsTerm: 'perfume shop',
    extraQueries: ['perfume store', 'oud perfume store'],
    arabic: ['محل عطور', 'عطور وعود'],
  },
  // ── Companies & offices (added Dec 2026; terms, OSM tags, Places Table-A
  //    types and chains researched + fact-checked per category) ──────────────
  "Consulting Firms": {
    aliases: ["consulting", "consulting firms", "consulting firm", "consultancy", "consultancies", "consultants", "management consulting", "business consulting", "strategy consulting", "hr consulting", "financial consulting", "investment consulting", "feasibility studies", "iso consulting", "quality consulting", "استشارات", "مكتب استشارات", "مكاتب استشارات", "شركة استشارات", "شركات استشارات", "استشارات إدارية", "استشارات مالية", "استشارات أعمال", "دراسات جدوى", "دراسات الجدوى"],
    osm: [["office", "consulting"], ["office", "consultant"], ["office", "financial_advisor"]],
    osmNameRegex: "استشار|دراسات جدوى|جدوى اقتصادية|consult|advisory|feasibility",
    placesTypes: ["consultant"],
    open: 'consult|b2b_business_management',
    mapsTerm: "consulting office",
    extraQueries: ["consulting company", "management consulting"],
    arabic: ["مكتب استشارات", "شركة استشارات"],
  },
  "Real Estate Offices": {
    aliases: ["real estate", "real estate office", "real estate offices", "real estate agency", "real estate agent", "real estate broker", "realtor", "realty", "estate agent", "estate agency", "property management", "property manager", "real estate marketing", "real estate consultant", "real estate valuation", "مكتب عقار", "مكتب عقاري", "مكاتب عقار", "مكاتب عقارية", "عقارات", "عقاري", "تسويق عقاري", "إدارة أملاك", "ادارة املاك", "وساطة عقارية", "وسيط عقاري", "خدمات عقارية", "استشارات عقارية", "تقييم عقاري"],
    osm: [["office", "estate_agent"], ["office", "property_management"], ["shop", "estate_agent"]],
    osmNameRegex: "عقار|إدارة أملاك|ادارة املاك|وساطة عقارية|real ?estate|realty|realtor|estate agen|property management",
    placesTypes: ["real_estate_agency"],
    open: 'real_estate_service$|real_estate_agent|property_management|commercial_real_estate',
    mapsTerm: "real estate office",
    extraQueries: ["real estate agency", "real estate broker"],
    arabic: ["مكتب عقار", "مكتب عقاري"],
  },
  "Accounting & Audit": {
    aliases: ["accounting & audit", "accounting", "accountant", "accountants", "accounting firm", "accounting office", "audit firm", "auditor", "auditors", "auditing", "cpa", "chartered accountant", "certified public accountant", "bookkeeping", "bookkeeper", "zakat and tax", "vat consultant", "tax accountant", "محاسب", "مكتب محاسبة", "خدمات محاسبية", "محاسب قانوني", "محاسبون قانونيون", "مراجعون قانونيون", "تدقيق حسابات", "مراجعة حسابات", "مسك دفاتر", "خدمات الزكاة والضريبة"],
    osm: [["office", "accountant"], ["office", "tax_advisor"]],
    osmNameRegex: "محاسب|مراجعون|مراجعة الحسابات|مراجعة حسابات|تدقيق الحسابات|تدقيق حسابات|مسك الدفاتر|مسك دفاتر|accountant|accounting|auditors|auditing|audit firm|bookkeep|chartered accountant|tax advisor|tax consultant|tax preparation",
    placesTypes: ["accounting"],
    open: 'accountant|tax_service|bookkeep|audit',
    mapsTerm: "accounting office",
    extraQueries: ["certified public accountants", "chartered accountants"],
    arabic: ["مكتب محاسبة", "خدمات محاسبية"],
  },
  "Marketing Agencies": {
    aliases: ["marketing agency", "marketing agencies", "digital marketing", "digital marketing agency", "advertising agency", "advertising agencies", "ad agency", "branding agency", "social media agency", "social media marketing", "creative agency", "marketing consultant", "وكالة تسويق", "وكالات تسويق", "وكالة تسويق رقمي", "تسويق رقمي", "التسويق الرقمي", "تسويق الكتروني", "تسويق إلكتروني", "وكالة إعلانية", "وكالة اعلانية", "وكالة دعاية وإعلان", "دعاية وإعلان", "دعاية واعلان"],
    osm: [["office", "advertising_agency"], ["office", "marketing"], ["office", "graphic_design"]],
    osmNameRegex: "وكالة تسويق|تسويق رقمي|التسويق الرقمي|تسويق الكتروني|تسويق إلكتروني|التسويق الالكتروني|التسويق الإلكتروني|وكالة إعلان|وكالة اعلان|marketing agency|digital marketing|advertising agency|branding|creative agency|social media",
    placesTypes: ["marketing_consultant"],
    open: 'advertising_agency|marketing|public_relations|branding',
    mapsTerm: "digital marketing agency",
    extraQueries: ["marketing agency", "social media marketing agency"],
    arabic: ["وكالة تسويق رقمي", "شركة تسويق إلكتروني"],
  },
  "Interior Design": {
    aliases: ["interior design", "interior designer", "interior designers", "interior design office", "interior decor", "interior decoration", "interior fit-out", "fit-out", "fit out", "fitout", "تصميم داخلي", "مصمم داخلي", "مصممة داخلية", "تصاميم داخلية", "ديكور داخلي", "شركة ديكور", "مكتب ديكور", "تشطيبات داخلية", "فت اوت"],
    osm: [["office", "interior_design"], ["craft", "interior_work"], ["craft", "interior_decorator"]],
    osmNameRegex: "تصميم داخلي|تصاميم داخلية|ديكور داخلي|تشطيبات داخلية|interior design|interior decor|fit[- ]?out (company|contract|works|solutions)",
    placesTypes: [],
    open: 'interior_design|interior_decor',
    mapsTerm: "interior design company",
    extraQueries: ["interior design office", "fit out company"],
    arabic: ["تصميم داخلي", "شركة ديكور"],
  },
  "IT & Software Companies": {
    aliases: ["it & software companies", "it companies", "it company", "it services", "it solutions", "software companies", "software company", "software house", "software development", "app developers", "app development", "app development companies", "web development companies", "web developers", "programming companies", "تقنية المعلومات", "شركات تقنية المعلومات", "شركة برمجة", "شركات برمجة", "برمجيات", "شركات برمجيات", "حلول تقنية", "شركات حلول تقنية", "تطوير تطبيقات", "برمجة تطبيقات", "برمجة مواقع"],
    osm: [["office", "it"], ["office", "software"], ["office", "web_design"], ["company", "it"], ["company", "software"], ["company", "software_development"]],
    osmNameRegex: "برمج|تقنية المعلومات|تقنية معلومات|حلول تقنية|الحلول التقنية|حلول رقمية|تطوير تطبيقات|تطبيقات الجوال|software|information technology|(^|[^a-z])it (solutions|services)|web development|app development",
    placesTypes: [],
    open: 'information_technology_company|software_development|it_service_and_computer_repair$|web_designer|app_developer',
    mapsTerm: "software company",
    extraQueries: ["IT solutions company", "IT services company"],
    arabic: ["شركة برمجة", "تقنية المعلومات"],
  },
  "Recruitment Agencies": {
    aliases: ["recruitment agency", "recruitment agencies", "recruitment office", "recruitment offices", "recruitment company", "staffing agency", "staffing agencies", "staffing company", "manpower company", "manpower agency", "manpower supply", "employment agency", "employment agencies", "headhunter", "headhunters", "executive search", "domestic worker recruitment", "maid agency", "housemaid recruitment", "مكتب استقدام", "مكاتب استقدام", "مكاتب الاستقدام", "مكتب الاستقدام", "شركة استقدام", "شركات الاستقدام", "مكتب توظيف", "مكاتب توظيف", "شركة توظيف", "خدمات عمالة", "توريد عمالة", "استقدام عمالة", "عمالة منزلية", "استقدام خادمات", "قوى عاملة", "شركة موارد بشرية"],
    osm: [["office", "employment_agency"]],
    osmNameRegex: "استقدام|توظيف|عمالة منزلية|توريد عمالة|خدمات عمالة|قوى عاملة|ايدي عاملة|أيدي عاملة|recruitment|recruiters|manpower|staffing|employment agenc|headhunt|executive search",
    placesTypes: ["employment_agency"],
    open: 'employment_agency|staffing|recruit',
    mapsTerm: "recruitment office",
    extraQueries: ["manpower recruitment company", "domestic worker recruitment office"],
    arabic: ["مكتب استقدام", "شركة استقدام"],
  },
  "Insurance Agencies": {
    aliases: ["insurance", "insurance agency", "insurance agencies", "insurance agent", "insurance agents", "insurance broker", "insurance brokers", "insurance brokerage", "insurance office", "insurance offices", "car insurance office", "takaful agent", "وسيط تأمين", "وسطاء التأمين", "وساطة تأمين", "وساطة التأمين", "شركات وساطة التأمين", "وكالة تأمين", "وكالات تأمين", "وكيل تأمين", "مكتب تأمين", "مكاتب تأمين"],
    osm: [["office", "insurance"], ["shop", "insurance"]],
    osmNameRegex: "وساطة تأمين|وساطة التأمين|وسيط تأمين|وكالة تأمين|وكالة التأمين|وكيل تأمين|للتأمين|تأمين سيارات|تأمين السيارات|insurance|takaful",
    placesTypes: ["insurance_agency"],
    open: 'insurance',
    mapsTerm: "insurance broker",
    extraQueries: ["insurance agency", "insurance agent"],
    arabic: ["وسيط تأمين", "وساطة تأمين"],
  },
  "Travel Agencies": {
    aliases: ["travel agency", "travel agencies", "travel agent", "travel agents", "travel and tourism", "tourism agency", "tour operator", "tour operators", "tour agency", "umrah agency", "umrah office", "hajj and umrah", "وكالة سفر", "وكالات سفر", "وكالة سفر وسياحة", "وكالات السفر والسياحة", "مكتب سفريات", "مكاتب سفريات", "سفر وسياحة", "للسفر والسياحة", "حج وعمرة", "مكتب عمرة"],
    osm: [["shop", "travel_agency"], ["office", "travel_agent"], ["office", "travel_agency"]],
    osmNameRegex: "خدمات العمرة|للحج والعمرة|حج وعمرة|رحلات عمرة|للسفر والسياحة|سفر وسياحة|سفريات|للسياحة|للرحلات|umrah|travels|(^| )tours|travel ?(agency|agent|&|and|service)",
    placesTypes: ["travel_agency", "tour_agency"],
    open: 'travel_agen|tour_operator$|travel_service$|travel_company',
    mapsTerm: "travel agency",
    extraQueries: ["travel and tourism agency", "umrah and hajj services"],
    arabic: ["وكالة سفر وسياحة", "مكتب سفريات"],
  },
  "Translation Offices": {
    aliases: ["translation office", "translation offices", "certified translation", "certified translator", "translation services", "translation agency", "translators", "translator", "interpreters", "legal translation", "مكتب ترجمة", "مكاتب ترجمة", "ترجمة معتمدة", "مكتب ترجمة معتمدة", "مكاتب ترجمة معتمدة", "ترجمة قانونية", "مترجم معتمد", "مترجمين"],
    osm: [["office", "translator"], ["office", "translation"]],
    osmNameRegex: "مكتب ترجم|مكاتب ترجم|للترجمة|ترجمة معتمد|مترجم|translator|translation office|translation services|translation center|certified translation",
    placesTypes: [],
    open: 'translat',
    mapsTerm: "certified translation office",
    extraQueries: ["translation office", "legal translation office"],
    arabic: ["مكتب ترجمة معتمدة", "مكتب ترجمة"],
  },
  "Logistics & Shipping": {
    aliases: ["logistics", "logistics & shipping", "logistics and shipping", "shipping company", "shipping companies", "freight", "freight forwarder", "freight forwarding", "cargo", "cargo company", "customs clearance", "customs broker", "customs brokerage", "courier company", "شركة شحن", "شركات شحن", "شحن دولي", "الشحن الدولي", "شحن بري", "شحن جوي", "شحن بحري", "تخليص جمركي", "التخليص الجمركي", "مخلص جمركي", "مكتب تخليص جمركي", "خدمات لوجستية", "الخدمات اللوجستية", "شركة لوجستية"],
    osm: [["office", "logistics"], ["office", "transport"], ["office", "courier"], ["office", "shipping_agent"]],
    osmNameRegex: "للشحن|شركة شحن|شحن دولي|شحن بري|شحن جوي|شحن بحري|الشحن الدولي|الشحن البري|الشحن الجوي|الشحن البحري|تخليص جمرك|تخليص الجمرك|مخلص جمرك|مخلص الجمرك|لوجستي|cargo|freight|logistic|shipping|customs clear",
    placesTypes: ["shipping_service", "courier_service"],
    open: 'freight|logistic|courier|shipping_center|shipping_or_delivery_service$|customs_broker',
    mapsTerm: "shipping company",
    extraQueries: ["freight forwarder", "customs clearance office"],
    arabic: ["شركة شحن", "مكتب تخليص جمركي"],
  },
  "Event Management": {
    aliases: ["event management", "event planning", "event planners", "event organizers", "events companies", "wedding planners", "party planners", "exhibition organizers", "conference organizers", "exhibition stand builders", "تنظيم فعاليات", "تنظيم مناسبات", "تنظيم معارض", "تنظيم مؤتمرات", "تنظيم حفلات", "منظمي حفلات", "شركات فعاليات", "منظم حفلات زفاف"],
    osm: [["office", "event_management"], ["office", "wedding_planner"], ["office", "event_planner"], ["office", "events"]],
    osmNameRegex: "تنظيم فعاليات|تنظيم الفعاليات|تنظيم مناسبات|تنظيم المناسبات|تنظيم حفلات|تنظيم الحفلات|تنظيم معارض|تنظيم المعارض|تنظيم مؤتمرات|تنظيم المؤتمرات|للفعاليات|event management|events management|event planner|event planning|event organi|wedding planner|exhibitions? organi|conference organi",
    placesTypes: [],
    open: 'party_and_event_planning|wedding_plann|event_management|event_or_party_service$',
    mapsTerm: "event management company",
    extraQueries: ["event planner", "event organizer"],
    arabic: ["تنظيم فعاليات", "تنظيم مناسبات"],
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

// ── Off-category results ─────────────────────────────────────────────────────
// Google Maps searches are fuzzy: "contracting company" near a pin also returns
// real-estate offices, furniture shops, etc. Each result carries Google's own
// category label ("Real estate agency"); when that label clearly means a
// DIFFERENT one of our categories, drop it — unless the business name itself
// says it does what was searched ("عقارات ومقاولات" stays in a Contracting
// search). Only for the company/construction categories (the ones with an
// osmNameRegex); the original consumer categories are untouched.
const RELATED = [
  ['Contracting Companies', 'Engineering Contracting', 'Architecture Firms', 'Interior Design'],
  ['Consulting Firms', 'Engineering Contracting', 'Accounting & Audit', 'Marketing Agencies', 'IT & Software Companies', 'Law Offices', 'Real Estate Offices'],
  ['Travel Agencies', 'Logistics & Shipping'],
  ['Marketing Agencies', 'Event Management', 'IT & Software Companies'],
  ['Restaurants', 'Cafes', 'Bakeries'], ['Barbershops', 'Salons'], ['Clinics', 'Dental', 'Pharmacies'],
];
const related = (a, b) => a === b || RELATED.some(g => g.includes(a) && g.includes(b));

// Google label ("Real estate agency", "General contractor") → our category, if any.
function labelCategory(label) {
  const l = String(label || '').toLowerCase().trim();
  if (!l) return null;
  const direct = resolveCategoryKey(l);
  if (direct) return direct;
  let best = null, bestLen = 0;
  for (const [alias, key] of LOOKUP) {
    if (alias.length >= 5 && /^[a-z &'-]+$/.test(alias) && alias.length > bestLen && new RegExp('\\b' + alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(l)) { best = key; bestLen = alias.length; }
  }
  return best;
}

// Google mixes barbers and beauty salons, but they are different customers (in the
// Gulf: men only and women only). `labels` is everything Google calls the place, so
// one that is also listed as a barber stays, and so does one whose name says it.
// Someone who typed "hair salon" may mean either, so nothing is dropped for them.
const FOR_MEN = /barber|\bgents?\b|gentlem[ae]n|\bm[ae]n'?s?\b|حلاق|رجال/i;
const ONLY_WOMEN = /\bladies\b|\bwom[ae]n|نسائ|سيدات|مشغل/i; // the free map calls every salon "Barber": such a name says more
const FOR_WOMEN = /beaut|nail|\bspa\b|\blash|\bbrow|make-?up|\bwax|ladies|\bwom[ae]n|تجميل|الجمال|نسائ|سيدات|أظافر|اظافر|مشغل|كوافير/i;
// `apart`: a market where men and women have salons of their own. Elsewhere one salon often does both.
function isOtherSalon(searchedCategory, labels, name, apart = true) {
  const key = resolveCategoryKey(searchedCategory);
  if (key === 'Barbershops' && /barber/i.test(searchedCategory)) return (ONLY_WOMEN.test(name) && !FOR_MEN.test(name)) || (FOR_WOMEN.test(`${labels} ${name}`) && !FOR_MEN.test(`${labels} ${name}`));
  if (key === 'Salons') return /barber/i.test(labels) && !FOR_WOMEN.test(`${labels} ${name}`) && (apart || (/barber/i.test(labels.split(',')[0]) && !/\bsalon\b/i.test(name)));
  return false;
}

function isOffCategory(searchedCategory, googleLabel, name) {
  const key = resolveCategoryKey(searchedCategory);
  if (!key || !CATEGORIES[key].osmNameRegex) return false;
  if (key === 'Consulting Firms') return false; // "anything with consulting" — never second-guess it
  const other = labelCategory(googleLabel);
  if (!other || related(key, other)) return false;
  try { if (new RegExp(CATEGORIES[key].osmNameRegex, 'i').test(String(name || ''))) return false; } catch (_) {}
  // The name itself says it ("Sky Travel" in a Travel search) → keep.
  const word = String(CATEGORIES[key].mapsTerm || '').toLowerCase().split(/\s+/)[0];
  if (word && word.length >= 5 && String(name || '').toLowerCase().includes(word)) return false;
  return true;
}

module.exports = { CATEGORIES, resolveCategoryKey, categoryInfo, searchPhrases, mapsTerm, isArabicMarket, isOffCategory, isOtherSalon, labelCategory };
