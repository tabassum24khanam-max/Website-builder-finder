// A tab somebody forgot: it stays quiet, so the server can sleep, and catches up when it is looked at again.
(async () => {
  const H = await require('./lib/harness')('screens-forgotten-tab'),
    { W, sleep } = H,
    P = await require('./lib/browser')(H.port);
  const { ok, end } = require('./lib/check');
  const p = await P.open();
  await p.addInitScript(() => {
    window.__h = false;
    Object.defineProperty(document, 'hidden', { get: () => window.__h, configurable: true });
    const WS = window.WebSocket;
    window.__ws = 0;
    window.WebSocket = class extends WS {
      constructor(...a) {
        super(...a);
        window.__ws++;
      }
    };
  });
  const look = h =>
      p.evaluate(h => {
        window.__h = h;
        document.dispatchEvent(new Event('visibilitychange'));
      }, h),
    made = () => p.evaluate(() => window.__ws),
    on = () => p.evaluate(() => state.wsConnected);
  await p.guest();
  await p.waitForFunction(() => state.wsConnected);
  const n0 = await made();
  await look(true);
  await p.evaluate(() => state.ws.close());
  await sleep(3800);
  ok('hidden: no new connection', (await made()) === n0 && !(await on()), await made());
  await look(false);
  await p.waitForFunction(() => state.wsConnected);
  ok('seen again: connected at once', (await made()) === n0 + 1, await made());
  await p.evaluate(() => state.ws.close());
  await p.waitForFunction(() => state.wsConnected, null, { timeout: 6000 });
  ok('seen and cut off: connects by itself', (await made()) === n0 + 2, await made());
  W.serperDelay = 900;
  await p.pick('Contractors');
  await p.evaluate(() => {
    document.getElementById('location-input').value = 'Al Yasmin, Riyadh';
  });
  await p.click('#start-btn, #search-btn, #btn-start').catch(() => {});
  await p.waitForFunction(() => state.activeSearchId, null, { timeout: 8000 }).catch(() => {});
  if (await p.evaluate(() => !!state.activeSearchId)) {
    const n = await made();
    await look(true);
    await p.evaluate(() => state.ws.close());
    await p.waitForFunction(n => window.__ws > n, n, { timeout: 6000 });
    ok('hidden while a search runs: stays connected', true);
  } else console.log('  FAIL no search started');
  const q = await P.open();
  await q.goto(q.B);
  await q.evaluate(() => {
    Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await sleep(300);
  ok('a visitor on the first page does not connect', await q.evaluate(() => !state.ws));
  console.log('page errors', P.errs.slice(0, 3), 'server errors', H.errs.slice(0, 3));
  await P.close();
  ok('no errors in the page', !P.errs.length, P.errs);
  end();
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 900));
  process.exit(1);
});
