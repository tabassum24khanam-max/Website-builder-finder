// The owner's test purchase and refund in the browser, with the app's own questions instead of pop-up boxes.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('screens-purchase', { PAYPAL_MODE: 'sandbox', DEEPSEEK_API_KEY: 'k' }),
    { W, db, owner, days, row } = H,
    P = await require('./lib/browser')(H.port);
  const T = {};
  W.fetch = async u =>
    /serper.dev\/account/.test(u)
      ? new Response('{"balance":2310,"rateLimit":50}')
      : /deepseek.*balance/.test(u)
        ? new Response('{"is_available":true,"balance_infos":[{"currency":"USD","total_balance":"1.87"}]}')
        : null;
  T.buyAndRefund = async () => {
    for (const [k, o] of [
      ['desk', {}],
      ['phone', { w: 390, h: 800 }],
    ]) {
      const id = 'S-' + k;
      W.subs.set(id, {
        id,
        status: 'ACTIVE',
        plan_id: 'P-S',
        custom_id: owner.id,
        billing_info: { next_billing_time: days(30), last_payment: { time: days(0) } },
      });
      W.tx.set(id, [
        {
          id: 'T-' + k,
          status: 'COMPLETED',
          time: days(0),
          amount_with_breakdown: { gross_amount: { value: '9.00', currency_code: 'USD' } },
        },
      ]);
      const p = await P.open(o);
      await p.login('owner@example.com');
      await p.waitForSelector('#page-start', { state: 'visible' });
      await p.evaluate(i => {
        window.__sub = i;
      }, id);
      await p.evaluate(() => openUpgrade());
      await p.waitForSelector('#paypal-btn-starter .pp');
      assert(/Test mode, only you see this/.test(await p.text('#upgrade-msg')));
      await p.click('#paypal-btn-starter .pp');
      await p.waitForFunction(() => /on the starter plan now/.test(document.getElementById('upgrade-msg').textContent));
      assert.equal(row(owner).tier, 'starter');
      await p.waitForFunction(() => document.getElementById('upgrade-panel').style.display === 'none');
      await p.evaluate(() => navigateTo('owner'));
      await p.waitForSelector('#owner-users-tbody >> text=Manage');
      await p.waitForSelector('#owner-setup-status >> text=1.87 USD left');
      assert(/2,310 credits left/.test(await p.text('#owner-serper-accounts')));
      await p.locator('#owner-users-tbody >> text=Manage').first().click();
      const m = await p.text('#owner-user-body');
      assert(/Stop renewals/.test(m) && /Refund last payment/.test(m) && !/Delete account|Give free plan|password-reset/.test(m), m);
      await p.click('text=Refund last payment + end plan');
      await p.waitForSelector('text=Yes, do it');
      assert(/Test mode: no real money moves/.test(await p.text('#owner-user-msg')));
      await p.screenshot({ path: `${H.D}/u4_${k}.png` });
      await p.click('text=Yes, do it');
      await p.waitForSelector('text=Done. Refunded 9.00 USD.');
      assert.equal(row(owner).status, 'refunded');
      assert.equal(p.dialogs.length, 0);
      await p.waitForFunction(() => ![...document.querySelectorAll('#owner-users-tbody button')].length);
      await p.waitForSelector('#owner-audit-tbody >> text=refunded 9.00 USD');
      await p.waitForFunction(() => /\$0.00/.test(document.getElementById('owner-stats').textContent));
      await p.waitForFunction(() => state.currentUser.tier === 'free');
      await p.evaluate(() => {
        closeOwnerUser();
        openUpgrade();
      });
      await p.waitForSelector('#paypal-btn-starter .pp');
      if (k === 'desk') {
        await p.evaluate(() => closeUpgrade());
        await p.locator('#owner-serper-accounts').scrollIntoViewIfNeeded();
        await p.screenshot({ path: `${H.D}/u4_health.png` });
      }
    }
  };
  await P.run('purchase', T, H);
})().catch(e => {
  console.log('SETUP', e.stack);
  process.exit(1);
});
