// The owner's test purchase in PayPal's test mode, the list of PayPal's messages, and the check of the keys.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('test-purchase', { PAYPAL_MODE: 'sandbox', DEEPSEEK_API_KEY: 'ds-key', SERPER_API_KEY_2: 'g' }),
    { W, db, signup, owner, hook, days, row } = H;
  const ok = m => console.log('  ok  ', m);
  const sub = (id, user, plan = 'P-S') => {
    W.subs.set(id, {
      id,
      status: 'ACTIVE',
      plan_id: plan,
      custom_id: user.id,
      billing_info: { next_billing_time: days(30), last_payment: { time: days(0), amount: { value: '9.00', currency_code: 'USD' } } },
    });
    W.tx.set(id, [
      {
        id: 'T-' + id,
        status: 'COMPLETED',
        time: days(0),
        amount_with_breakdown: { gross_amount: { value: '9.00', currency_code: 'USD' } },
      },
    ]);
    return id;
  };
  const audit = () => db.prepare('select action,target_email e,detail d from admin_actions order by id').all();
  let r;
  // the owner buys, PayPal reports it, the owner refunds it
  let id = sub('I-1', owner);
  r = await owner.post('/api/billing/confirm', { subscriptionId: id });
  assert.equal(r.status, 200, r.text);
  assert.equal(row(owner).tier, 'starter');
  r = await hook('BILLING.SUBSCRIPTION.ACTIVATED', { id });
  assert.equal(r.status, 200);
  r = await hook('PAYMENT.SALE.COMPLETED', { id: 'S1', billing_agreement_id: id, amount: { total: '9.00', currency: 'USD' } });
  assert.equal(r.status, 200);
  let a = audit();
  assert.deepEqual(
    a.map(x => [x.action, x.e, x.d]),
    [
      ['paypal', 'owner@example.com', 'plan started'],
      ['paypal', 'owner@example.com', 'payment received: 9.00 USD'],
    ],
  );
  ok('PayPal messages are listed');
  W.refunded = [];
  r = await owner.post(`/api/owner/users/${owner.id}/refund`);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.refunded, '9.00 USD');
  assert.equal(W.refunded.length, 1);
  assert.equal(row(owner).tier, 'free');
  assert.equal(row(owner).status, 'refunded');
  assert.equal(W.subs.get(id).status, 'CANCELLED');
  r = await hook('PAYMENT.SALE.REFUNDED', {
    id: 'R1',
    sale_id: 'S1',
    billing_agreement_id: id,
    amount: { total: '-9.00', currency: 'USD' },
  });
  await hook('BILLING.SUBSCRIPTION.CANCELLED', { id });
  assert.equal(row(owner).status, 'refunded');
  a = audit()
    .slice(2)
    .map(x => x.action + ' ' + x.d);
  assert.deepEqual(a, ['refund refunded 9.00 USD', 'paypal payment refunded: 9.00 USD', 'paypal renewals stopped']);
  ok('own test purchase refunded');
  r = await owner.post(`/api/owner/users/${owner.id}/refund`);
  assert.equal(r.status, 409);
  // again, with stop renewals and remove
  id = sub('I-2', owner);
  r = await owner.post('/api/billing/confirm', { subscriptionId: id });
  assert.equal(r.status, 200, r.text);
  r = await owner.post(`/api/owner/users/${owner.id}/cancel-subscription`);
  assert.equal(r.status, 200, r.text);
  assert.equal(row(owner).status, 'cancelled');
  r = await owner.post(`/api/owner/users/${owner.id}/revoke`);
  assert.equal(r.status, 200, r.text);
  assert.equal(row(owner).tier, 'free');
  ok('stop and remove own plan');
  // everything else on the owner account stays refused
  for (const [m, p, b] of [
    ['POST', 'grant', { tier: 'pro', months: 1 }],
    ['POST', 'reset-link', {}],
  ]) {
    r = await owner(m, `/api/owner/users/${owner.id}/${p}`, b);
    assert.equal(r.status, 400, p + r.text);
  }
  r = await owner.del(`/api/owner/users/${owner.id}`, { confirmEmail: 'owner@example.com' });
  assert.equal(r.status, 400, r.text);
  assert(row(owner));
  ok('owner account cannot be deleted, granted or reset here');
  // customers: may not buy in test mode, may not use these
  const u = await signup();
  id = sub('I-3', u);
  r = await u.post('/api/billing/confirm', { subscriptionId: id });
  assert.equal(r.status, 403);
  for (const p of ['refund', 'revoke', 'cancel-subscription']) {
    r = await u.post(`/api/owner/users/${owner.id}/${p}`);
    assert.equal(r.status, 403, p);
  }
  ok('customers are kept out');
  // messages that change nothing are not listed
  let n = audit().length;
  await hook('PAYMENT.SALE.COMPLETED', { id: 'S2', billing_agreement_id: 'I-3' });
  await hook('BILLING.SUBSCRIPTION.ACTIVATED', { id: 'I-404' });
  r = await hook('BILLING.SUBSCRIPTION.ACTIVATED', { id: 'I-1' }, 'bad');
  assert.equal(r.status, 400);
  await hook('CHECKOUT.ORDER.APPROVED', { id: 'I-1' });
  assert.equal(audit().length, n);
  id = sub('I-4', owner, 'P-P');
  r = await hook('PAYMENT.SALE.COMPLETED', { id: 'S4', billing_agreement_id: id, amount: { total: '19.99', currency: 'USD' } });
  assert.equal(r.status, 200);
  assert.equal(row(owner).tier, 'pro');
  assert.equal(audit().pop().d, 'payment received: 19.99 USD');
  n = audit().length;
  W.fail = { 'GET /v1/billing/subscriptions': 500 };
  r = await hook('PAYMENT.SALE.COMPLETED', { id: 'S5', billing_agreement_id: id });
  assert.equal(r.status, 500);
  assert.equal(audit().length, n);
  W.fail = {};
  ok('only real, finished messages are listed');
  // key checks
  const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s });
  let sp, ds;
  W.fetch = async (url, o) =>
    /serper.dev\/account/.test(url) ? sp(o.headers['X-API-KEY']) : /deepseek.*balance/.test(url) ? ds(o.headers.Authorization) : null;
  const health = async () => {
    const t = Date.now();
    const x = (await owner.get('/api/owner/billing-health')).json;
    x.ms = Date.now() - t;
    return x;
  };
  sp = k => (k === 'f' ? J({ balance: 2310, rateLimit: 50 }) : J({ message: 'Unauthorized.', statusCode: 403 }, 403));
  ds = k => (assert.equal(k, 'Bearer ds-key'), J({ is_available: true, balance_infos: [{ currency: 'USD', total_balance: '1.87' }] }));
  let h = await health();
  assert.deepEqual(
    h.serper.accounts.map(x => [x.credits, x.refused]),
    [
      [2310, false],
      [null, true],
    ],
  );
  assert.deepEqual(h.ai, { ok: true, note: 'works, 1.87 USD left' });
  assert(!/ds-key/.test(JSON.stringify(h)));
  assert.equal(h.paypal.starter.ok, true);
  ds = () => J({ error: {} }, 401);
  assert.match((await health()).ai.note, /NOT accepted/);
  ds = () => J({ is_available: false, balance_infos: [{ currency: 'USD', total_balance: '0.00' }] });
  h = await health();
  assert.equal(h.ai.ok, false);
  assert.match(h.ai.note, /not enough money/);
  ds = () => {
    throw new Error('x');
  };
  sp = () => J({}, 500);
  h = await health();
  assert.equal(h.ai.ok, true);
  assert.match(h.ai.note, /did not answer/);
  assert.deepEqual(
    h.serper.accounts.map(x => [x.credits, x.refused, x.status]),
    [
      [null, false, 'healthy'],
      [null, false, 'healthy'],
    ],
  );
  delete process.env.DEEPSEEK_API_KEY;
  h = await health();
  assert.equal(h.ai.ok, false);
  assert.match(h.ai.note, /OFF/);
  ok('key checks');
  r = await u.get('/api/owner/billing-health');
  assert.equal(r.status, 403);
  console.log('server errors:', JSON.stringify(H.errs.slice(0, 5)).slice(0, 500));
  console.log('N7 OK');
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
