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
  'dar al riyadh consultants', 'abalkhail consulting', 'alfanar group', 'alfanar company', 'مجموعة الفنار', 'aecom',
  'jacobs engineering', 'wsp global', 'atkinsrealis', 'ws atkins', 'arcadis', 'mott macdonald', 'ramboll',
  'buro happold', 'hill international', 'fluor corporation', 'kbr inc', 'emcor', 'gensler', 'foster + partners', 'foster and partners',
  'perkins and will', 'perkins&will', 'perkinswill', 'skidmore owings', 'hok architects', 'keo international',
  'dewan architects', 'henning larsen', 'zaha hadid', 'albert speer', 'saudi diyar consultants', 
  'parsons corporation', 'arabian oud', 'العربية للعود', 'abdul samad al qurashi',
  'abdulsamad alqurashi', 'abdul samad alqurashi', 'عبدالصمد القرشي', 'عبد الصمد القرشي', 'ibrahim al qurashi',
  'ibraheem alqurashi', 'إبراهيم القرشي', 'ابراهيم القرشي', 'ajmal perfumes', 'أجمل للعطور', 'اجمل للعطور',
  'rasasi perfumes', 'الرصاصي للعطور', 'al haramain perfumes', 'الحرمين للعطور', 'swiss arabian', 'سويس أرابيان', 'سويس ارابيان',
  'lattafa perfumes', 'لطافة للعطور', 'sephora', 'سيفورا', 'bath & body works', 'bath and body works', 'باث اند بودي وركس',
  'deraah', 'درعة للعطور', 'al majed oud', 'al majed for oud', 'almajed for oud', 'aldakheel oud', 'al dakheel oud',
  'banafa for oud', 'gazzaz stores', 'paris gallery', 'al rehab perfumes', 'الرحاب للعطور', 'nabeel perfumes', 'نبيل للعطور',
  'afnan perfumes', 'asgharali', 'ard al zaafaran', 'ahmed al maghribi', 'hind al oud', 'oud elite', 'surrati perfumes',
  'mikyajy', 'golden scent', 'l\'occitane', 'jo malone', 'diptyque', 'faces beauty',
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
