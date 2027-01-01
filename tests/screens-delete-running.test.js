// Deleting a search that is still running, on the page where it runs and from the history.
(async () => {
  const H = await require('./lib/harness')('screens-delete-running'),
    { W, db, sleep } = H,
    P = await require('./lib/browser')(H.port);
  const { ok, end } = require('./lib/check');
  const p = await P.open({ w: 390, h: 800 });
  await p.guest();
  W.serperDelay = 1500;
  await p.pick('Contractors');
  await p.where('Al Yasmin Riyadh');
  await p.click('#start-btn');
  await p.waitForFunction(() => state.activeSearchId);
  const id = await p.evaluate(() => state.activeSearchId);
  await p.evaluate(() => navigateTo('history'));
  await p.waitForFunction(() => /Contractors/.test(document.getElementById('page-history').innerText));
  await p.evaluate(i => {
    deleteSearch(i);
  }, id);
  ok('the question says it is still running', /still running|stops/i.test(await p.innerText('#ask-box')), await p.innerText('#ask-box'));
  await p.click('#ask-yes');
  await p.waitForFunction(() => /Search deleted/.test(document.getElementById('toast-container').innerText));
  ok('gone from the database', !db.prepare('select 1 from searches where id=?').get(id));
  const paid = W.serper.length;
  await sleep(300);
  ok(
    'no search is shown as running any more',
    await p.evaluate(
      () =>
        !state.activeSearchId &&
        !document.getElementById('start-btn').disabled &&
        getComputedStyle(document.getElementById('start-btn')).display !== 'none',
    ),
    await p.evaluate(() => [
      state.activeSearchId,
      document.getElementById('start-btn').disabled,
      document.getElementById('start-btn').outerHTML.slice(0, 200),
    ]),
  );
  const sub = await p.innerText('#toast-container');
  console.log('  toasts:', sub.replace(/\n+/g, ' | '));
  W.serperDelay = 20;
  await p.evaluate(() => navigateTo('new-search'));
  await p.screenshot({ path: H.D + '/screen.png' });
  console.log('  status line:', await p.innerText('#status-bar-text').catch(() => ''));
  await p.click('#start-btn');
  await p.waitForFunction(() => /^Done/.test(document.getElementById('status-bar-text').textContent), null, { timeout: 20000 });
  ok('the next search works', (await p.evaluate(() => document.querySelectorAll('#live-leads-container .lead-card').length)) === 6);
  console.log('page errors', P.errs.slice(0, 3), 'server errors', H.errs.slice(0, 3));
  await P.close();
  ok('no errors in the page', !P.errs.length, P.errs);
  end();
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 900));
  process.exit(1);
});
