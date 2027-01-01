// What a plan does not include: locked options say so and open the plans, paid plans show what is left, phone and laptop.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('screens-plans', { PAYPAL_MODE: 'sandbox', DEEPSEEK_API_KEY: 'k' });
  const { owner, signup, set, days } = H, P = await require('./lib/browser')(H.port), T = {};
  const plans = p => p.waitForSelector('#upgrade-panel', { state: 'visible' });
  const more = async p => { await p.waitForSelector('#page-new-search', { state: 'visible' }); await p.click('#more-options-toggle'); await p.waitForSelector('#ai-mode-label', { state: 'visible' }); };
  for (const [k, size] of [['laptop', { w: 1366, h: 768 }], ['phone', { w: 390, h: 800 }]]) {
    T[k + ': free, a tap on the AI box or its words shows the plans'] = async () => {
      const p = await P.open(size); await p.guest(); await more(p);
      assert.match(await p.text('#ai-mode-label'), /Let an AI check every business too\s+🔒 STARTER/i);
      for (const position of [{ x: 20, y: 18 }, { x: 120, y: 18 }]) {
        await p.click('#ai-mode-label', { position, force: true }); await plans(p); // force: Playwright waits for the locked box to be free
        assert.match(await p.toasts(), /comes with the Starter plan/); assert.equal(await p.isChecked('#ai-mode'), false);
        await p.evaluate(() => closeUpgrade());
      }
      const chip = p.locator('#count-chips .locked').first(); assert.match(await chip.innerText(), /🔒/); await chip.click(); await plans(p);
    };
    T[k + ': Starter sees what is left and can tick it'] = async () => {
      const c = await signup(); set(c, { tier: 'starter', status: 'active', period_end: days(20), ai_searches_used: 2 });
      const p = await P.open(size); await p.login(c.email); await more(p);
      assert.match(await p.text('#ai-mode-usage'), /3 of 5 left this month/);
      await p.click('#ai-mode-label', { position: { x: 120, y: 18 } }); assert.equal(await p.isChecked('#ai-mode'), true);
      assert.equal(await p.isVisible('#upgrade-panel'), false);
    };
  }
  T['the owner has no limit'] = async () => {
    const p = await P.open({ w: 1366, h: 768 }); await p.login('owner@example.com'); await p.evaluate(() => navigateTo('new-search'));
    await p.evaluate(() => setMoreOptions(true)); assert.match(await p.text('#ai-mode-usage'), /unlimited/); assert.equal(await p.isDisabled('#ai-mode'), false);
    assert(owner.id);
  };
  await P.run('plans', T, H);
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
