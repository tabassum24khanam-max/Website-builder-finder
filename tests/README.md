# Tests

```
npm install
npm test                     # everything, several side by side (about two minutes)
npm test -- restore          # only the tests with "restore" in their name
npm test -- screens          # only the ones in a browser
KEEP=1 npm test -- downloads # keeps what the test wrote (database, pictures, files) and says where
```

**Nothing here costs anything or reaches the internet.** Google (Serper), PayPal, the AI, mail, the maps, websites and DNS
are all made up, a `.env` file is ignored, and keys that are set on the computer are taken away before the app starts. Every test has its
own empty database in the temp folder and removes it at the end.

Run all of them before every push to the live branch. A change that breaks one of them is not finished.

## What is needed

- Node 22, and `npm install` in the project.
- For the `screens-…` tests, `claude-connection`, `customer-journey-…`, `start-page` and `sender-addon`: Playwright with its Chromium. It is not
  part of the app on purpose (the app must stay small). `npm install --no-save playwright && npx playwright install chromium`. Without it these are left
  out, and the last line says how many.
- For `sender-addon` and `start-page` also the programs `unzip` and `openssl`.

## What is tested

| Name | What |
| --- | --- |
| `billing-notices`, `refund-notices`, `test-purchase` | PayPal: paying, renewing, refunds, cancelling, upgrades, missed notices, the owner's test purchase |
| `cost-limit` | no customer costs more than they pay |
| `limits-and-logins`, `bad-intentions` | free limits, sign-ups, passwords, two searches at a time, attempts to get around all that |
| `passwords-…` | the helper thread for passwords |
| `places-and-regions`, `place-lookup`, `unknown-place`, `phone-numbers` | where a search looks, and whose phone number is shown |
| `same-name-elsewhere`, `website-next-door`, `who-is-it`, `names-and-handles`, `mail-providers`, `not-a-website` | is this theirs? the checks that keep wrong leads out |
| `free-style` | the owner's search style without credits; e-mail and Facebook |
| `with-and-without-ai` | the same search with and without AI |
| `search-…`, `time-limit-…`, `stopped-by-deploy` | services that are down, hang or find nothing; Stop; a new version going live in the middle |
| `shared-memory` | remembered answers, and how much room they take on a small disk |
| `missing-settings` | a missing setting is named at the start; no secret in `.env.example` |
| `restore`, `downloads` | Restore backup; the Excel and PDF files |
| `claude-connection`, `sender-addon` | Claude connected to the app; the add-on that sends WhatsApp messages |
| `customer-journey-…`, `start-page`, `screens-…` | the app in a real browser, phone and laptop |

## Writing one

Put it in `tests/<what it is about>.test.js`. Say in the first line what it proves (`(slow)` at its end lets it start first). It fails when it ends with an error
or prints a line that starts with `FAIL`.

```js
// A new customer starts with five free searches.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('five-free'), { W, signup, row } = H;
  W.places = [{ title: 'Blue Cup', type: 'Cafe', phoneNumber: '+966 55 100 0009', latitude: 24.82, longitude: 46.64, cid: '9', address: 'Riyadh' }];
  const c = await signup(), r = await c.post('/api/searches', { category: 'Cafes', location: 'Riyadh', lat: 24.82, lng: 46.64, count: 3 });
  assert.equal(r.status, 200);
  assert.equal(row(c).searches_used, 1);
  process.exit(0);
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
```

- `lib/harness.js` the whole app inside the test, and the made-up outside world (`H.W`): what it answers and what it was asked. Its first lines explain it.
- `lib/browser.js` a browser on that app. `lib/program.js` the app as a program of its own (for restarts and the sender add-on).
- `lib/busy-city.js` a city full of restaurants, for the tests that try to break a search. `lib/check.js` prints a line per check.
- `data/places.json` recorded answers of the map service (Nominatim). Data © OpenStreetMap contributors, ODbL 1.0.

People, mail addresses and phone numbers in the tests are made up. Names and web addresses of some real shops are used where a test is
about telling whose website it is. No customer data, ever: this project is public.
