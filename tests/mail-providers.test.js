// The address behind an @: a mail provider, or the business's own website?
const assert = require('assert');
const { mailHost } = require('../agent/own-site');
const w = { country: 'Saudi Arabia', area: 'Riyadh', near: 'Riyadh' };
const yes =
  'gmail.com hotmail.com yahoo.com outlook.com icloud.com aol.com live.com uol.com.br yahoo.com.sg yahoo.com.br ymail.com mail.com yahoo.com.mx singnet.com.sg gamil.com terra.com.br yahoo.fr orange.fr libero.it yahoo.co.uk me.com bigpond.com wanadoo.fr sbcglobal.net xtra.co.nz prodigy.net.mx gmai.com comcast.net att.net shaw.ca optusnet.com.au verizon.net free.fr bol.com.br email.com rogers.com rediffmail.com videotron.ca virgilio.it batelco.com.bh bellsouth.net telus.net web.de t-online.de tiscali.it gmil.com vsnl.com vsnl.net telkomsa.net ovi.com ig.com.br gmx.de gmx.com sympatico.ca windowslive.com gmail.con pec.it pldtdsl.net naver.com optonline.net atomicmail.io mail.dk mail.ru btinternet.com btconnect.com virginmedia.com sky.com emirates.net.ae eim.ae austin.rr.com googlemail.com proton.me qq.com 163.com bigpond.net.au hotmail.com.tr msn.com mac.com gmail.com.br cox.net charter.net outlook.sa live.com.mx gmail.co facebook.com instagram.com'.split(
    ' ',
  );
const no =
  'joekoenjewelers.com carusalon.com okkuriyadh.sa heidipost.com skyaustin.com thesky.com postoffice.com usabarber.com freedom.com weblab.de me-dental.com emailmarketing.com alshaya.com hilton.com marinaviewhotel.com chapsandco.com webuild.sa mylist.com gallery.com live-salon.com orangegym.com telecom-sa.com delara.sa gmc.com gym.com gali.com saudia.com.sa x-gym.co.uk'.split(
    ' ',
  );
const b = { name: 'Rosa Salon' };
assert.deepEqual(
  yes.filter(h => mailHost('a@' + h, b, w)),
  [],
  'taken for their own website',
);
assert.deepEqual(
  no.filter(h => !mailHost('a@' + h, b, w)),
  [],
  'taken for a mail provider',
);
console.log(
  'their name:',
  mailHost('info@terra.sa', { name: 'Terra Restaurant' }, w),
  mailHost('info@sky.sa', { name: 'Sky Cafe' }, w),
  mailHost('x@live.com', { name: 'Live Salon' }, w),
  mailHost('x@terra.com.br', { name: 'Rosa' }, w),
);
assert.equal(mailHost('info@terra.sa', { name: 'Terra Restaurant' }, w), 'terra.sa');
assert.equal(mailHost('x@terra.com.br', { name: 'Rosa' }, w), null);
assert.deepEqual(
  [null, '', 'x', 'a@b', 'a@localhost', 'a@1.2.3.4', 'a@evil.local'].filter(e => mailHost(e, b, w)),
  [],
  'not an address',
);
console.log('ok');
