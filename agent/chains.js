// Big chains / franchises / large corporates — never leads (they already have
// websites and marketing teams). One list shared by every discovery source
// (Serper Maps, Google Places, OpenStreetMap) so they can't disagree.
//
// Matching is whole-word (plus an optional plural/possessive "s"), so 'barns'
// no longer rejects "Barnsley Bakery". Arabic letters have no word boundary in
// this matcher, so Arabic entries must be LONG, distinctive names — never a
// bare family name or generic word (e.g. not 'البواني' "the builders", not
// 'الفنار' "the lighthouse"), or small independents would be skipped.
// Researched/fact-checked Dec 2026 for the contracting, engineering,
// architecture and perfume categories.

const CHAIN_DENYLIST = [
  'starbucks', 'mcdonald', 'kfc', 'subway', 'burger king', 'pizza hut', 'domino', 'costa coffee', 'tim horton',
  'dunkin', 'baskin', 'shake shack', 'five guys', 'nando', 'hardee', 'al baik', 'albaik', 'herfy', 'kudu',
  'dr. cafe', 'dr cafe', 'barns', 'the coffee bean', 'caribou coffee', 'pinkberry', 'papa john', 'drcafe',
  'half million', 'little caesar', 'popeyes', 'taco bell', 'wendys', 'wendy\'s', 'applebee', 'ihop', 'denny',
  'dairy queen', 'cold stone', 'krispy kreme', 'cinnabon', 'gym nation', 'body masters', 'fitness time',
  'anytime fitness', 'gold\'s gym', 'golds gym', 'planet fitness', 'fitness first', 'snap fitness', 'century 21',
  're/max', 'remax', 'keller williams', 'coldwell banker', 'mr biryani', 'mr. biryani', 'biryani house',
  'paradise biryani', 'chipotle', 'panera', 'chick-fil-a', 'chickfila', 'sweetgreen', 'pret a manger', 'gregory\'s coffee',
  'gregorys coffee', 'blue bottle', 'bluestone lane', 'joe & the juice', '7-eleven', 'crumbl', 'white castle',
  'le pain quotidien', 'paris baguette', 'tous les jours', 'wingstop', 'bareburger', 'dos toros', 'dig inn',
  'juice press', 'playa bowls', 'jollibee', 'panda express', 'olive garden', 'red lobster', 'cheesecake factory',
  'buffalo wild wings', 'chopt', 'auntie anne', 'jamba juice', 'pollo loco', 'gong cha', 'heytea', 'joe coffee',
  'kung fu tea', 'sharetea', 'coco fresh', 'tiger sugar', 'spot dessert', 'curves for women', 'crossfit interval',
  'interval plus crossfit', 'robeks', 'outback steakhouse', 'chillis', 'steak n shake', 'sonic drive', 'saudi binladin',
  'binladin group', 'bin laden group', 'مجموعة بن لادن', 'nesma & partners', 'nesma and partners', 'el seif engineering',
  'al-seif engineering', 'almabani', 'al mabani general contractors', 'المباني مقاولون عامون', 'albawani',
  'al bawani', 'al-bawani', 'albawani company', 'shibh al jazira', 'sajco', 'kabbani construction', 'al muhaidib',
  'saudi oger', 'سعودي أوجيه', 'al yamama company', 'al ayuni', 'al-ayuni', 'العيوني للاستثمار والمقاولات',
  'al kifah contracting', 'alkifah contracting', 'al latifia', 'rolaco', 'al arrab contracting', 'consolidated contractors company',
  'arabtec', 'al habtoor', 'alec engineering', 'al naboodah', 'drake & scull', 'drake and scull', 'samsung c&t',
  'hyundai e&c', 'hyundai engineering', 'bechtel', 'china harbour', 'china state construction', 'cscec',
  'larsen & toubro', 'l&t construction', 'vinci construction', 'bouygues', 'webuild group', 'al jaber engineering',
  'al-rashid trading & contracting', 'al rashid trading and contracting', 'saudi services for electro mechanic',
  'dar al-handasah', 'dar al handasah', 'دار الهندسة شاعر', 'saudconsult', 'saud consult', 'saudi consulting services',
  'سعود كونسلت', 'zuhair fayez', 'زهير فايز', 'omrania', 'khatib & alami', 'khatib and alami', 'خطيب وعلمي',
  'dar al riyadh consultants', 'abalkhail consulting', 'alfanar group', 'alfanar company', 'مجموعة الفنار',
  'aecom', 'jacobs engineering', 'wsp global', 'atkinsrealis', 'ws atkins', 'arcadis', 'mott macdonald',
  'ramboll', 'buro happold', 'hill international', 'fluor corporation', 'kbr inc', 'emcor', 'gensler', 'foster + partners',
  'foster and partners', 'perkins and will', 'perkins&will', 'perkinswill', 'skidmore owings', 'hok architects',
  'keo international', 'dewan architects', 'henning larsen', 'zaha hadid', 'albert speer', 'saudi diyar consultants',
  'parsons corporation', 'arabian oud', 'العربية للعود', 'abdul samad al qurashi', 'abdulsamad alqurashi',
  'abdul samad alqurashi', 'عبدالصمد القرشي', 'عبد الصمد القرشي', 'ibrahim al qurashi', 'ibraheem alqurashi',
  'إبراهيم القرشي', 'ابراهيم القرشي', 'ajmal perfumes', 'أجمل للعطور', 'اجمل للعطور', 'rasasi perfumes',
  'الرصاصي للعطور', 'al haramain perfumes', 'الحرمين للعطور', 'swiss arabian', 'سويس أرابيان', 'سويس ارابيان',
  'lattafa perfumes', 'لطافة للعطور', 'sephora', 'سيفورا', 'bath & body works', 'bath and body works', 'باث اند بودي وركس',
  'deraah', 'درعة للعطور', 'al majed oud', 'al majed for oud', 'almajed for oud', 'aldakheel oud', 'al dakheel oud',
  'banafa for oud', 'gazzaz stores', 'paris gallery', 'al rehab perfumes', 'الرحاب للعطور', 'nabeel perfumes',
  'نبيل للعطور', 'afnan perfumes', 'asgharali', 'ard al zaafaran', 'ahmed al maghribi', 'hind al oud', 'oud elite',
  'surrati perfumes', 'mikyajy', 'golden scent', 'l\'occitane', 'jo malone', 'diptyque', 'faces beauty',
  'mckinsey', 'mckinsey & company', 'boston consulting group', 'bain & company', 'bain and company',
  'deloitte', 'pwc', 'pricewaterhousecoopers', 'ernst & young', 'kpmg', 'accenture', 'oliver wyman', 'roland berger',
  'arthur d. little', 'booz allen', 'booz allen hamilton', 'alvarez & marsal', 'alvarez and marsal', 'protiviti',
  'simon-kucher', 'capgemini', 'ibm consulting', 'ديلويت', 'برايس ووترهاوس كوبرز', 'إرنست ويونغ', 'كي بي إم جي',
  'ماكنزي آند كومباني', 'بوز ألن هاملتون', 'أكسنتشر', 'century21', 'sotheby\'s international realty', 'engel & volkers',
  'engel & völkers', 'jll', 'jones lang lasalle', 'cbre', 'knight frank', 'savills', 'colliers', 'colliers international',
  'cushman & wakefield', 'compass real estate', 'berkshire hathaway homeservices', 'exp realty', 'redfin',
  'zillow', 'dar al arkan', 'دار الأركان', 'roshn', 'روشن العقارية', 'retal urban development', 'rafal real estate',
  'emaar properties', 'saudi real estate company', 'الشركة العقارية السعودية', 'bin saedan real estate', 'بن سعيدان للعقارات',
  'wasalt', 'property finder', 'bayut', 'aqar.fm', 'amlak international', 'أملاك العالمية للتمويل', 'كي بي ام جي',
  'ernst and young', 'grant thornton', 'جرانت ثورنتون', 'bdo dr. mohamed al-amri', 'rsm saudi arabia', 'rsm allied accountants',
  'crowe saudi', 'al-azem al-sudairy', 'العظم والسديري', 'baker tilly', 'forvis mazars', 'alkharashi & co',
  'الخراشي وشركاه', 'moore saudi', 'pkf al-bassam', 'pkf al bassam', 'nexia saudi', 'bakodah & aboulkhair',
  'talal abu-ghazaleh', 'طلال أبو غزالة', 'طلال ابو غزالة', 'el-sayed el-ayouty', 'السيد العيوطي وشركاه',
  'h&r block', 'jackson hewitt', 'liberty tax', 'memac ogilvy', 'impact bbdo', 'bbdo', 'fp7 mccann', 'mccann worldgroup',
  'leo burnett', 'publicis', 'saatchi & saatchi', 'tbwa', 'wunderman thompson', 'havas', 'dentsu',
  'essencemediacom', 'zenith media', 'phd media', 'initiative media', 'ipg mediabrands',
  'grey advertising', 'choueiri group', 'mbc media solutions', 'tihama advertising', 'al arabia outdoor',
  'تهامة للإعلان', 'تهامة للاعلان', 'ميماك أوجلفي', 'إمباكت بي بي دي أو', 'havelock one', 'depa interiors',
  'alec fitout', 'bluehaus', 'ikea', 'home centre', 'home box', 'midas furniture', 'pottery barn', 'west elm',
  'ashley furniture', 'jysk', 'ايكيا', 'إيكيا', 'هوم سنتر', 'هوم بوكس', 'ميداس للأثاث', 'المطلق للأثاث',
  'الرقيب للأثاث', 'ibm', 'sap arabia', 'cisco systems', 'huawei technologies', 'dell technologies', 'hewlett packard enterprise',
  'infosys', 'tata consultancy services', 'wipro', 'cognizant', 'ntt data', 'solutions by stc', 'stc solutions',
  'sirar by stc', 'elm company', 'thiqah business services', 'al moammar information systems', 'saudi business machines',
  'ejada systems', 'tahakom', 'takamol holding', 'obeikan digital solutions', 'devoteam', 'lean business services',
  'حلول إس تي سي', 'حلول اس تي سي', 'ثقة لخدمات الأعمال', 'المعمر لأنظمة المعلومات', 'الشركة السعودية لآلات الأعمال',
  'adecco', 'manpowergroup', 'manpower group', 'randstad', 'hays recruitment', 'michael page', 'robert walters',
  'robert half', 'kelly services', 'korn ferry', 'heidrick & struggles', 'spencer stuart', 'egon zehnder',
  'teksystems', 'aerotek', 'allegis group', 'express employment professionals', 'peopleready', 'insight global',
  'spherion', 'kforce', 'aston carter', 'labor finders', 'maharah human resources', 'smasco', 'saudi manpower solutions',
  'almawarid manpower', 'al mawarid manpower', 'sawaid recruitment', 'mueen recruitment', 'mueen human resources',
  'alriyadh national recruitment', 'riyadh national recruitment', 'jaddarah workforce', 'مهارة للموارد البشرية',
  'سماسكو', 'الشركة السعودية لحلول القوى البشرية', 'الموارد للقوى البشرية', 'معين للموارد البشرية', 'شركة معين للاستقدام',
  'شركة الرياض الوطنية للاستقدام', 'شركة جدارة للاستقدام', 'state farm', 'allstate', 'farmers insurance',
  'geico', 'progressive insurance', 'nationwide insurance', 'liberty mutual', 'american family insurance',
  'aflac', 'metlife', 'prudential financial', 'prudential insurance', 'new york life', 'northwestern mutual',
  'travelers insurance', 'chubb insurance', 'aig insurance', 'axa insurance', 'allianz', 'zurich insurance',
  'marsh mclennan', 'marsh & mclennan', 'aon insurance', 'aon saudi arabia', 'willis towers watson', 'arthur j. gallagher',
  'gallagher insurance', 'brown & brown insurance', 'hub international', 'lockton', 'howden insurance', 'howden group',
  'hartford insurance', 'erie insurance', 'goosehead insurance', 'tawuniya', 'bupa arabia', 'medgulf', 'al rajhi takaful',
  'malath insurance', 'walaa insurance', 'saico insurance', 'salama insurance', 'arabian shield insurance',
  'arabian shield cooperative', 'gulf union alahlia', 'gulf union insurance', 'allianz saudi fransi', 'gig saudi',
  'alinma tokio marine', 'buruj cooperative', 'united cooperative assurance', 'chubb arabia', 'liva insurance',
  'al etihad cooperative', 'amana insurance', 'wataniya insurance', 'aljazira takaful', 'saudi enaya', 'allied cooperative insurance',
  'saudi reinsurance', 'najm for insurance services', 'bcare', 'general organization for social insurance',
  'التعاونية للتأمين', 'بوبا العربية', 'ميدغلف', 'الراجحي تكافل', 'ملاذ للتأمين', 'ولاء للتأمين', 'سلامة للتأمين',
  'الدرع العربي للتأمين', 'أليانز السعودي الفرنسي', 'الإنماء طوكيو مارين', 'بروج للتأمين', 'المتحدة للتأمين التعاوني',
  'الاتحاد للتأمين التعاوني', 'أمانة للتأمين التعاوني', 'الوطنية للتأمين', 'ليفا للتأمين', 'الجزيرة تكافل',
  'نجم لخدمات التأمين', 'الإعادة السعودية', 'المؤسسة العامة للتأمينات الاجتماعية', 'التأمينات الاجتماعية',
  'almosafer', 'al mosafer', 'seera group', 'al tayyar travel', 'flyin', 'wego', 'tajawal', 'booking.com',
  'expedia', 'hotels.com', 'trivago', 'skyscanner', 'kanoo travel', 'attar travel', 'elaf travel', 'saudi international travel',
  'fursan travel', 'dnata', 'emirates holidays', 'musafir.com', 'holidayme', 'flynas', 'flyadeal', 'american express travel',
  'amex gbt', 'carlson wagonlit', 'bcd travel', 'flight centre', 'aaa travel', 'liberty travel', 'travel leaders',
  'cruise planners', 'dream vacations', 'cruiseone', 'uniglobe', 'مجموعة سيرا', 'الطيار للسفر', 'كانو للسفر',
  'عطار للسفر', 'ايلاف للسفر', 'فرسان للسفر', 'فلاي ناس', 'طيران ناس', 'طيران أديل', 'طيران اديل', 'الخطوط الجوية العربية السعودية',
  'الخطوط السعودية', 'berlitz', 'بيرلتز', 'day translations', 'transperfect', 'lionbridge', 'mars translation',
  'marstranslation', 'rws moravia', 'aramex', 'أرامكس', 'ارامكس', 'smsa express', 'سمسا إكسبرس', 'سمسا اكسبرس',
  'naqel express', 'ناقل إكسبرس', 'ناقل اكسبرس', 'zajil express', 'زاجل إكسبرس', 'زاجل اكسبرس', 'saudi post',
  'البريد السعودي', 'spl saudi post', 'dhl', 'fedex', 'ups store', 'united parcel service', 'j&t express',
  'imile', 'aymakan', 'saudia cargo', 'الخطوط السعودية للشحن', 'bahri logistics', 'البحري للخدمات اللوجستية',
  'almajdouie', 'المجدوعي للخدمات اللوجستية', 'agility logistics', 'db schenker', 'kuehne+nagel', 'kuehne + nagel',
  'ceva logistics', 'expeditors international', 'gac saudi arabia', 'hala supply chain', 'mosanada logistics',
  'tamer logistics', 'crane worldwide logistics', 'transworld saudi logistics', 'gl events', 'informa markets',
  'informa connect', 'dmg events', 'pico group', 'mci group', 'jack morton worldwide', 'momentum worldwide',
  'mdlbeast', 'sela company', 'riyadh exhibitions company', 'al harithy company for exhibitions', '1st arabia for exhibition',
  '1st arabia tradeshows', 'messe frankfurt', 'reed exhibitions', 'rx global', 'terrapinn', 'richard attias',
  'dhahran expo', 'شركة معارض الرياض المحدودة', 'شركة الحارثي للمعارض',
];

const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CHAIN_RES = CHAIN_DENYLIST.map(c => new RegExp("(?:^|[^a-z0-9])" + escRe(c) + "(?:'?s)?(?![a-z0-9])", 'i'));

function isChain(name) {
  const lower = String(name || '').toLowerCase();
  if (CHAIN_RES.some(re => re.test(lower))) return true;
  // "Branch" / "فرع" or a "#12" store number almost always means a franchise location.
  // A trailing store number ("Nahdi Pharmacy No. 12") is a branch too — but only
  // at the END, so "Studio No. 5 Salon" is still a lead.
  if (/\bbranch\b|فرع|فروع|\s#\s*\d+|\bno\.\s*\d+\s*$/i.test(String(name || ''))) return true;
  // The Curves gym franchise, but not "Curves Hair Studio" / "Curves Beauty Salon".
  if (/^curves\b(?!.*\b(?:hair|salon|beauty|barber|boutique|studio|nails?|spa)\b)/i.test(String(name || '').trim())) return true;
  return false;
}

module.exports = { isChain, CHAIN_DENYLIST };
