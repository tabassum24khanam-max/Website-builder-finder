// Big chains / franchises / large corporates — never leads (they already have
// websites and marketing teams).
//
// Two kinds of list:
//  • GLOBAL — famous consumer brands that are never anyone's small business
//    (Starbucks, KFC, Planet Fitness...). Applied to every search.
//  • Per-category — big firms that only make sense to skip in THEIR category.
//    Many are person names ("Robert Walters", "Grant Thornton", "Michael Page"),
//    so applying them everywhere silently dropped e.g. a dentist called
//    "Robert Walters DDS". They now only apply when searching that category.
//
// Matching is whole-word (plus an optional plural/possessive "s"). Arabic
// letters have no word boundary in this matcher, so Arabic entries must be
// LONG, distinctive brand names — never a bare family name or common word.
// Researched + fact-checked + independently reviewed, Dec 2026.

const GLOBAL = [
  'starbucks', 'mcdonald', 'kfc', 'subway', 'burger king', 'pizza hut', 'domino', 'costa coffee', 'tim horton',
  'dunkin', 'baskin', 'shake shack', 'five guys', 'nando', 'hardee', 'al baik', 'albaik', 'herfy', 'kudu',
  'dr. cafe', 'dr cafe', 'barns', 'the coffee bean', 'caribou coffee', 'pinkberry', 'papa john', 'drcafe',
  'half million', 'little caesar', 'popeyes', 'taco bell', 'wendys', 'wendy\'s', 'applebee', 'ihop',
  'denny', 'dairy queen', 'cold stone', 'krispy kreme', 'cinnabon', 'gym nation', 'body masters', 'fitness time',
  'anytime fitness', 'gold\'s gym', 'golds gym', 'planet fitness', 'fitness first', 'snap fitness', 'century 21',
  're/max', 'remax', 'keller williams', 'coldwell banker', 'mr biryani', 'mr. biryani', 'biryani house',
  'paradise biryani', 'chipotle', 'panera', 'chick-fil-a', 'chickfila', 'sweetgreen', 'pret a manger',
  'gregory\'s coffee', 'gregorys coffee', 'blue bottle', 'bluestone lane', 'joe & the juice', '7-eleven',
  'crumbl', 'white castle', 'le pain quotidien', 'paris baguette', 'tous les jours', 'wingstop', 'bareburger',
  'dos toros', 'dig inn', 'juice press', 'playa bowls', 'jollibee', 'panda express', 'olive garden',
  'red lobster', 'cheesecake factory', 'buffalo wild wings', 'chopt', 'auntie anne', 'jamba juice', 'pollo loco',
  'gong cha', 'heytea', 'joe coffee', 'kung fu tea', 'sharetea', 'coco fresh', 'tiger sugar', 'spot dessert',
  'curves for women', 'crossfit interval', 'interval plus crossfit', 'robeks', 'outback steakhouse',
  'chillis', 'steak n shake', 'sonic drive',
];

// The same brands as Google and OpenStreetMap write them in Arabic. Matched as whole
// words (see AR_RE), so "البيك" does not hit "البيكر".
const GLOBAL_AR = [
  'كنتاكي', 'ماكدونالدز', 'ماكدونالد', 'ستاربكس', 'ستار بكس', 'برجر كنج', 'برقر كنج', 'بيتزا هت', 'دومينوز', 'دومينوز بيتزا', 'صب واي', 'صبواي',
  'هرفي', 'البيك', 'كودو', 'هارديز', 'دانكن', 'دانكن دونتس', 'باسكن روبنز', 'بابا جونز', 'ليتل سيزرز', 'بوبايز', 'تكساس تشيكن', 'شاورمر', 'مايسترو بيتزا',
  'كوستا كوفي', 'تيم هورتنز', 'كاريبو كوفي', 'هاف مليون', 'كرسبي كريم', 'كريسبي كريم', 'سينابون', 'بارنز', 'بارنيز', 'د كيف', 'دكتور كيف', 'فايف جايز', 'شيك شاك',
  'وقت اللياقة', 'بودي ماسترز', 'جولدز جيم', 'صيدلية النهدي', 'صيدليات النهدي', 'صيدلية الدواء', 'صيدليات الدواء',
];

const BY_CATEGORY = [
  { categories: ["Contracting Companies", "Engineering Contracting", "Architecture Firms", "Interior Design"], names: [
    'arriyadh new mobility', 'saudi binladin', 'binladin group', 'bin laden group', 'مجموعة بن لادن', 'nesma & partners', 'nesma and partners',
    'el seif engineering', 'al-seif engineering', 'almabani general contractors', 'al mabani general contractors', 'المباني مقاولون عامون',
    'albawani', 'al bawani', 'al-bawani', 'albawani company', 'shibh al jazira', 'sajco', 'kabbani construction',
    'al muhaidib', 'saudi oger', 'سعودي أوجيه', 'al yamama company', 'al ayuni', 'al-ayuni', 'العيوني للاستثمار والمقاولات',
    'al kifah contracting', 'alkifah contracting', 'al latifia', 'rolaco', 'al arrab contracting', 'consolidated contractors company',
    'arabtec', 'al habtoor', 'alec engineering', 'al naboodah', 'drake & scull', 'drake and scull', 'samsung c&t',
    'hyundai e&c', 'hyundai engineering', 'bechtel', 'china harbour', 'china state construction', 'cscec',
    'larsen & toubro', 'l&t construction', 'vinci construction', 'bouygues', 'webuild group', 'al jaber engineering',
    'al-rashid trading & contracting', 'al rashid trading and contracting', 'saudi services for electro mechanic',
    'dar al-handasah', 'dar al handasah', 'دار الهندسة شاعر', 'saudconsult', 'saud consult', 'saudi consulting services',
    'سعود كونسلت', 'zuhair fayez', 'زهير فايز', 'omrania', 'khatib & alami', 'khatib and alami', 'خطيب وعلمي',
    'dar al riyadh consultants', 'abalkhail consulting', 'alfanar group', 'alfanar company', 'مجموعة الفنار',
    'aecom', 'jacobs engineering', 'wsp global', 'atkinsrealis', 'ws atkins', 'arcadis', 'mott macdonald',
    'ramboll', 'buro happold', 'hill international', 'fluor corporation', 'kbr inc', 'emcor', 'gensler',
    'foster + partners', 'foster and partners', 'perkins and will', 'perkins&will', 'perkinswill', 'skidmore owings',
    'hok architects', 'keo international', 'dewan architects', 'henning larsen', 'zaha hadid', 'albert speer',
    'saudi diyar consultants', 'parsons corporation',
  ] },
  // Hospital groups: their emergency rooms and departments are on the map as places of their own, without a website.
  { categories: ["Clinics", "Dental", "Pharmacies"], names: [
    'sulaiman al habib', 'sulaiman alhabib', 'sulaiman al-habib', 'suliman al habib', 'soliman al habib', 'سليمان الحبيب', 'saudi german hospital', 'saudi german health', 'السعودي الألماني', 'السعودي الالماني',
    'dallah hospital', 'مستشفى دله', 'مستشفيات دله', 'mouwasat', 'مستشفى المواساة', 'al hammadi hospital', 'alhammadi hospital', 'مستشفى الحمادي', 'kingdom hospital', 'مستشفى المملكة',
    'soliman fakeeh', 'سليمان فقيه', 'almana hospital', 'almana general hospital', 'مستشفى المانع', 'king faisal specialist', 'الملك فيصل التخصصي', 'king fahad medical city', 'مدينة الملك فهد الطبية',
    'king saud medical city', 'مدينة الملك سعود الطبية', 'security forces hospital', 'مستشفى قوى الأمن', 'national guard hospital', 'magrabi', 'مستشفيات مغربي', 'مراكز مغربي',
    'aster clinic', 'aster hospital', 'aster pharmacy', 'nmc royal hospital', 'nmc specialty hospital', 'mediclinic', 'medcare', 'burjeel', 'zulekha hospital', 'cleveland clinic', 'emirates hospital', 'american hospital dubai',
    'mayo clinic', 'citymd', 'hackensack meridian', 'rwjbarnabas', 'aspen dental', 'nuffield health', 'mydentist', 'bupa dental',
  ] },
  { categories: ["Perfume Shops"], names: [
    'arabian oud', 'العربية للعود', 'abdul samad al qurashi', 'abdulsamad alqurashi', 'abdul samad alqurashi',
    'عبدالصمد القرشي', 'عبد الصمد القرشي', 'ibrahim al qurashi', 'ibraheem alqurashi', 'إبراهيم القرشي',
    'ابراهيم القرشي', 'ajmal perfumes', 'أجمل للعطور', 'اجمل للعطور', 'rasasi perfumes', 'الرصاصي للعطور',
    'al haramain perfumes', 'الحرمين للعطور', 'swiss arabian', 'سويس أرابيان', 'سويس ارابيان', 'lattafa perfumes',
    'لطافة للعطور', 'sephora', 'سيفورا', 'bath & body works', 'bath and body works', 'باث اند بودي وركس',
    'deraah', 'درعة للعطور', 'al majed oud', 'al majed for oud', 'almajed for oud', 'aldakheel oud', 'al dakheel oud',
    'banafa for oud', 'gazzaz stores', 'paris gallery', 'al rehab perfumes', 'الرحاب للعطور', 'nabeel perfumes',
    'نبيل للعطور', 'afnan perfumes', 'asgharali', 'ard al zaafaran', 'ahmed al maghribi', 'hind al oud',
    'oud elite', 'surrati perfumes', 'mikyajy', 'golden scent', 'l\'occitane', 'jo malone', 'diptyque',
    'faces beauty',
  ] },
  { categories: ["Consulting Firms"], names: [
    'mckinsey', 'mckinsey & company', 'boston consulting group', 'bain & company', 'bain and company',
    'deloitte', 'pwc', 'pricewaterhousecoopers', 'ernst & young', 'kpmg', 'accenture', 'oliver wyman',
    'roland berger', 'arthur d. little', 'booz allen', 'booz allen hamilton', 'alvarez & marsal', 'alvarez and marsal',
    'protiviti', 'simon-kucher', 'capgemini', 'ibm consulting', 'ديلويت', 'برايس ووترهاوس كوبرز', 'إرنست ويونغ',
    'كي بي إم جي', 'ماكنزي آند كومباني', 'بوز ألن هاملتون', 'أكسنتشر',
  ] },
  { categories: ["Real Estate Offices"], names: [
    'century 21', 'century21', 're/max', 'remax', 'coldwell banker', 'keller williams', 'sotheby\'s international realty',
    'engel & volkers', 'engel & völkers', 'jll', 'jones lang lasalle', 'cbre', 'knight frank', 'savills',
    'colliers', 'colliers international', 'cushman & wakefield', 'compass real estate', 'berkshire hathaway homeservices',
    'exp realty', 'redfin', 'zillow', 'dar al arkan', 'دار الأركان', 'روشن العقارية', 'retal urban development',
    'rafal real estate', 'emaar properties', 'saudi real estate company', 'الشركة العقارية السعودية', 'bin saedan real estate',
    'بن سعيدان للعقارات', 'wasalt', 'propertyfinder', 'bayut', 'aqar.fm', 'amlak international', 'أملاك العالمية للتمويل',
    'roshn group', 'roshn real estate',
  ] },
  { categories: ["Accounting & Audit"], names: [
    'deloitte', 'ديلويت', 'pwc', 'pricewaterhousecoopers', 'برايس ووترهاوس كوبرز', 'kpmg', 'كي بي ام جي',
    'ernst & young', 'ernst and young', 'إرنست ويونغ', 'grant thornton', 'جرانت ثورنتون', 'bdo dr. mohamed al-amri',
    'rsm saudi arabia', 'rsm allied accountants', 'crowe saudi', 'al-azem al-sudairy', 'العظم والسديري',
    'baker tilly', 'forvis mazars', 'alkharashi & co', 'الخراشي وشركاه', 'moore saudi', 'pkf al-bassam',
    'pkf al bassam', 'nexia saudi', 'bakodah & aboulkhair', 'talal abu-ghazaleh', 'طلال أبو غزالة', 'طلال ابو غزالة',
    'el-sayed el-ayouty', 'السيد العيوطي وشركاه', 'h&r block', 'jackson hewitt', 'liberty tax',
  ] },
  { categories: ["Marketing Agencies"], names: [
    'memac ogilvy', 'impact bbdo', 'bbdo', 'fp7 mccann', 'mccann worldgroup', 'leo burnett', 'publicis',
    'saatchi & saatchi', 'tbwa', 'wunderman thompson', 'havas', 'dentsu', 'essencemediacom', 'zenithmedia',
    'phd media', 'initiative media', 'ipg mediabrands', 'grey advertising', 'choueiri group', 'mbc media solutions',
    'tihama advertising', 'al arabia outdoor', 'تهامة للإعلان', 'تهامة للاعلان', 'ميماك أوجلفي', 'إمباكت بي بي دي أو',
  ] },
  { categories: ["Interior Design"], names: [
    'havelock one', 'depa interiors', 'alec fitout', 'bluehaus', 'ikea', 'homecentre', 'home box', 'midas furniture',
    'pottery barn', 'west elm', 'ashley furniture', 'jysk', 'ايكيا', 'إيكيا', 'هوم سنتر', 'هوم بوكس', 'ميداس للأثاث',
    'المطلق للأثاث', 'الرقيب للأثاث',
  ] },
  { categories: ["IT & Software Companies"], names: [
    'ibm', 'sap arabia', 'cisco systems', 'huawei technologies', 'dell technologies', 'hewlett packard enterprise',
    'infosys', 'tata consultancy services', 'wipro', 'cognizant', 'capgemini', 'ntt data', 'solutions by stc',
    'stc solutions', 'sirar by stc', 'thiqah business services', 'al moammar information systems', 'saudi business machines',
    'ejada systems', 'tahakom', 'takamol holding', 'obeikan digital solutions', 'devoteam', 'lean business services',
    'حلول إس تي سي', 'حلول اس تي سي', 'ثقة لخدمات الأعمال', 'المعمر لأنظمة المعلومات', 'الشركة السعودية لآلات الأعمال',
  ] },
  { categories: ["Recruitment Agencies"], names: [
    'adecco', 'manpowergroup', 'randstad', 'hays recruitment', 'michael page', 'robert walters', 'robert half',
    'kelly services', 'korn ferry', 'heidrick & struggles', 'spencer stuart', 'egon zehnder', 'teksystems',
    'aerotek', 'allegis group', 'express employment professionals', 'peopleready', 'insight global', 'spherion',
    'kforce', 'aston carter', 'labor finders', 'maharah human resources', 'smasco', 'saudi manpower solutions',
    'almawarid manpower', 'al mawarid manpower', 'sawaid recruitment', 'mueen recruitment', 'mueen human resources',
    'alriyadh national recruitment', 'riyadh national recruitment', 'jaddarah workforce', 'مهارة للموارد البشرية',
    'سماسكو', 'الشركة السعودية لحلول القوى البشرية', 'الموارد للقوى البشرية', 'معين للموارد البشرية', 'شركة معين للاستقدام',
    'شركة الرياض الوطنية للاستقدام', 'شركة جدارة للاستقدام',
  ] },
  { categories: ["Insurance Agencies"], names: [
    'state farm', 'allstate', 'farmers insurance', 'geico', 'progressive insurance', 'nationwide insurance',
    'liberty mutual', 'american family insurance', 'aflac', 'metlife', 'prudential financial', 'prudential insurance',
    'new york life', 'northwestern mutual', 'travelers insurance', 'chubb insurance', 'aig insurance',
    'axa insurance', 'allianz', 'zurich insurance', 'marsh mclennan', 'marsh & mclennan', 'aon insurance',
    'aon saudi arabia', 'willis towers watson', 'arthur j. gallagher', 'gallagher insurance', 'brown & brown insurance',
    'hub international', 'lockton', 'howden insurance', 'howden group', 'hartford insurance', 'erie insurance',
    'goosehead insurance', 'tawuniya', 'bupa arabia', 'medgulf', 'al rajhi takaful', 'malath insurance',
    'walaa insurance', 'saico insurance', 'salama insurance', 'arabian shield insurance', 'arabian shield cooperative',
    'gulf union alahlia', 'gulf union insurance', 'allianz saudi fransi', 'gig saudi', 'alinma tokio marine',
    'buruj cooperative', 'united cooperative assurance', 'chubb arabia', 'liva insurance', 'al etihad cooperative',
    'amana cooperative insurance', 'wataniya insurance', 'aljazira takaful', 'saudi enaya', 'allied cooperative insurance',
    'saudi reinsurance', 'najm for insurance services', 'bcare', 'general organization for social insurance',
    'التعاونية للتأمين', 'بوبا العربية', 'ميدغلف', 'الراجحي تكافل', 'ملاذ للتأمين', 'شركة ولاء للتأمين التعاوني',
    'شركة سلامة للتأمين التعاوني', 'الدرع العربي للتأمين', 'أليانز السعودي الفرنسي', 'الإنماء طوكيو مارين',
    'بروج للتأمين', 'المتحدة للتأمين التعاوني', 'الاتحاد للتأمين التعاوني', 'أمانة للتأمين التعاوني', 'الشركة الوطنية للتأمين',
    'ليفا للتأمين', 'الجزيرة تكافل', 'نجم لخدمات التأمين', 'الإعادة السعودية', 'المؤسسة العامة للتأمينات الاجتماعية',
  ] },
  { categories: ["Travel Agencies"], names: [
    'almosafer', 'seera group', 'al tayyar travel', 'flyin.com', 'wego', 'tajawal', 'booking.com', 'expedia',
    'hotels.com', 'trivago', 'skyscanner', 'kanoo travel', 'attar travel', 'elaf travel', 'saudi international travel',
    'fursan travel', 'dnata', 'emirates holidays', 'musafir.com', 'holidayme', 'flynas', 'flyadeal', 'american express travel',
    'amex gbt', 'carlson wagonlit', 'bcd travel', 'flight centre', 'aaa travel', 'liberty travel', 'travel leaders',
    'cruise planners', 'dream vacations', 'cruiseone', 'uniglobe', 'مجموعة سيرا', 'الطيار للسفر', 'كانو للسفر',
    'عطار للسفر', 'ايلاف للسفر', 'فلاي ناس', 'طيران ناس', 'طيران أديل', 'طيران اديل', 'الخطوط الجوية العربية السعودية',
  ] },
  { categories: ["Translation Offices"], names: [
    'berlitz', 'بيرلتز', 'transperfect', 'lionbridge', 'mars translation', 'marstranslation', 'rws moravia',
  ] },
  { categories: ["Logistics & Shipping"], names: [
    'aramex', 'أرامكس', 'ارامكس', 'smsa express', 'سمسا إكسبرس', 'سمسا اكسبرس', 'naqel express', 'ناقل إكسبرس',
    'ناقل اكسبرس', 'zajil express', 'زاجل إكسبرس', 'زاجل اكسبرس', 'saudi post', 'البريد السعودي', 'spl saudi post',
    'dhl', 'fedex', 'ups store', 'united parcel service', 'j&t express', 'imile', 'aymakan', 'saudia cargo',
    'الخطوط السعودية للشحن', 'bahri logistics', 'البحري للخدمات اللوجستية', 'almajdouie', 'المجدوعي للخدمات اللوجستية',
    'agility logistics', 'db schenker', 'kuehne+nagel', 'kuehne + nagel', 'ceva logistics', 'expeditors international',
    'gac saudi arabia', 'hala supply chain', 'mosanada logistics', 'tamer logistics', 'crane worldwide logistics',
    'transworld saudi logistics',
  ] },
  { categories: ["Event Management"], names: [
    'gl events', 'informa markets', 'informa connect', 'dmg events', 'pico group', 'mci group', 'jack morton worldwide',
    'momentum worldwide', 'mdlbeast', 'sela company', 'riyadh exhibitions company', 'al harithy company for exhibitions',
    '1st arabia for exhibition', '1st arabia tradeshows', 'messe frankfurt', 'reed exhibitions', 'rx global',
    'terrapinn', 'richard attias', 'dhahran expo', 'شركة معارض الرياض المحدودة', 'شركة الحارثي للمعارض',
  ] },
];

const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const toRe = (c) => new RegExp("(?:^|[^a-z0-9])" + escRe(c) + "(?:'?s)?(?![a-z0-9\\u0621-\\u064a])", 'i');
const GLOBAL_RES = GLOBAL.map(toRe);
const { plain } = require('./identity');
const AR_RE = new RegExp('(?:^|[^\\u0621-\\u064a])(?:و|ال)?(?:' + GLOBAL_AR.map(n => plain(n)).sort((a, b) => b.length - a.length).join('|') + ')(?![\\u0621-\\u064a])');
const CAT_RES = new Map(); // category key -> regexes
for (const g of BY_CATEGORY) for (const cat of g.categories) {
  const list = CAT_RES.get(cat) || [];
  for (const n of g.names) list.push(toRe(n));
  CAT_RES.set(cat, list);
}

// `category` = the searched category (chip key or typed text). Without it only
// the global list applies.
function isChain(name, category) {
  const lower = String(name || '').toLowerCase();
  if (GLOBAL_RES.some(re => re.test(lower)) || AR_RE.test(plain(name))) return true;
  if (category) {
    const key = require('./categories').resolveCategoryKey(category);
    const res = key && CAT_RES.get(key);
    if (res && res.some(re => re.test(lower))) return true;
  }
  // One door of something bigger: "Emergency Reception", "قسم الأشعة - مستشفى ...".
  if (/\bemergency (?:reception|entrance|department|room)\b|\bmain entrance\b|^\s*قسم\s|(?:مدخل|بوابة|قسم) الطوارئ/i.test(String(name || ''))) return true;
  // A "#12" store number, "branch"/"فرع", or a trailing "No. 12" = a franchise location.
  if (/\bbranch\b|فرع|فروع|\s#\s*\d+|\bno\.\s*\d+\s*$/i.test(String(name || ''))) return true;
  // The Curves gym franchise, but not "Curves Hair Studio" / "Curves Beauty Salon".
  if (/^curves\b(?!.*\b(?:hair|salon|beauty|barber|boutique|studio|nails?|spa)\b)/i.test(String(name || '').trim())) return true;
  return false;
}

const CHAIN_DENYLIST = [...GLOBAL, ...BY_CATEGORY.flatMap(g => g.names)]; // for diagnostics/tests
module.exports = { isChain, CHAIN_DENYLIST, GLOBAL, BY_CATEGORY };
