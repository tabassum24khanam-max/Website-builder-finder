// Own websites are own websites; social pages, menus, maps and directories are not.
const now = require('../agent/util').isSocialOrDirectory;
let bad = 0;
const t = (x, want) => {
  if (now(x) !== want) {
    bad++;
    console.log('WRONG', now(x), x);
  }
};
for (const x of [
  'https://www.medex.com',
  'https://phoenix.com/',
  'https://theporch.com',
  'https://almanta.com',
  'https://smart.menu',
  'https://afternoon.com',
  'https://sawa.media',
  'https://relax.com.sa',
  'https://luxbox.com.sa/en',
  'https://art.me',
  'https://www.rosehotels.com/',
  'https://boudl-hotels.com',
  'https://mybooking.com',
  'https://x.community',
  'https://www.netflix.com',
  'https://changi.com',
  'https://example.com/redirect?u=https://x.com/abc',
  'https://example.com/maps.google',
  'https://kantami.com',
  'https://avindar.net',
  'https://mt.co',
  'https://art.co',
  'http://sosaurdo.sa',
  'https://bento.menu',
  'https://abc.wixsite.com/shop',
  'https://salla.sa/abc',
  'https://clinic.g.com',
  'medex.com',
])
  t(x, false);
for (const x of [
  'https://x.com/abc',
  'https://www.x.com/abc',
  'x.com/abc',
  'https://t.me/abc',
  'https://maps.google.com/?cid=1',
  'https://www.google.com/maps/place/x',
  'https://www.google.com.sa/maps?q=1',
  'https://goo.gl/maps/abc',
  'https://maps.app.goo.gl/abc',
  'https://menu-world.com/x',
  'https://riyadh.restaurants-guide.com/x',
  'https://wa.me/9665',
  'https://api.whatsapp.com/send?phone=966',
  'https://www.app.foodbit.io/burger-hunch---riyadh',
  'https://m.facebook.com/abc',
  'https://ar-ar.facebook.com/abc',
  'http://instagram.com/x',
  'https://vm.tiktok.com/x',
  'https://linktr.ee/x',
  'https://www.tripadvisor.com.sa/x',
  'https://sa.linkedin.com/company/x',
  'https://abc.business.site',
  'https://abc.square.site/',
  'https://hungerstation.com/sa',
  'https://thechefz.co/x',
  'https://food.noon.com/x',
  'https://www.toasttab.com/local/x',
  'https://sites.google.com/view/x',
  'https://restaurantguru.com/x',
  'https://ar.wikipedia.org/wiki/x',
  '//www.instagram.com/x',
  'HTTPS://WWW.INSTAGRAM.COM/X',
  ' https://www.instagram.com/x',
])
  t(x, true);
// the platforms and directories the app has to know, on their own and with www. or a country in front
let n = 0;
for (const host of `instagram.com facebook.com fb.com tiktok.com linkedin.com youtube.com youtu.be twitter.com x.com snapchat.com pinterest.com threads.net whatsapp.com wa.me t.me telegram.com tripadvisor.com yelp.com foursquare.com zomato.com trustpilot.com maps.google google.com/maps goo.gl/maps maps.app wikipedia.org wikiwand.com wikidata.com opentable.com grubhub.com doordash.com ubereats.com deliveroo.com talabat.com hungerstation.com jahez.com chefz.com toyou.com mrsool.com swiggy.com district.in noon.com amazon.com booking.com agoda.com expedia.com hotels.com justdial.com sulekha.com menupages.com wafyapp.com mexil.com linktr.ee bit.ly tinyurl.com restaurants-world.com menu-world.com menu-res.com restaurant-guru.com wheree.com near-place.com top10place.com places-world.com menu-abc.com restaurants-guide.com goto-where.com taker.io finedinemenu.com yallaqrcodes.com mahally.com mat3am.com ksarestaurant.com eyeofriyadh.com cafesriyadh.com saudicoffeecrafters.com wanderboat.com wanderlog.com welcomesaudi.com safarway.com timeoutriyadh.com whatsonsaudiarabia.com qavashop.com daymarkcoffeeguide.com houseofsaud.com the-fork.com thefork.com restaurantji.com wa.link linkin.bio beacons.ai taplink.com bio.link lnk.bio solo.to msha.ke maroof.sa sites.google.com houzz.com angi.com homeadvisor.com bbb.org thumbtack.com buildzoom.com porch.com nextdoor.com yellowpages.com manta.com directoryksa.com saudiayp.com leadstal.com gludo.com protenders.com opensooq.com mourjan.com haraj.com yango.com 2gis.com`.split(
  ' ',
))
  for (const pre of ['https://', 'https://www.', 'http://sa.']) {
    n++;
    t(pre + host + '/x', true);
  }
const long = 'https://' + 'a.'.repeat(200000) + 'com/',
  t0 = Date.now();
now(long);
now('https://' + 'x.co'.repeat(100000));
const ms = Date.now() - t0;
if (ms > 50) {
  bad++;
  console.log('SLOW', ms);
}
console.log(bad ? `${bad} wrong` : `ok, ${n} addresses of platforms, a very long address in ${ms} ms`);
process.exit(bad ? 1 : 0);
