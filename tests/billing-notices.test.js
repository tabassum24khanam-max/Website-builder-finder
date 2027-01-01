// PayPal's notices: first payment, renewals, refunds, cancelling, upgrades, and what is caught up when a notice never came.
const assert = require('assert');
const H = require('./lib/harness');
(async () => {
  const { W, db, mk, signup, owner, hook, days, row, set, R, errs } = await H('billing-notices');
  const ok = n => console.log('ok', n);
  let k = 0;
  const buy = async (u, plan = 'P-S', next = 30) => {
    const id = 'I-' + ++k;
    W.subs.set(id, {
      id,
      custom_id: u.id,
      plan_id: plan,
      status: 'ACTIVE',
      billing_info: { next_billing_time: days(next), failed_payments_count: 0, last_payment: { time: days(0) } },
    });
    const r = await u.post('/api/billing/confirm', { subscriptionId: id });
    assert.equal(r.status, 200, r.text);
    u.sub = id;
    return id;
  };
  const me = async u => (await u.get('/api/auth/me')).json.subscription;
  // 1. one payment, many notices -> one allowance
  let u = await signup();
  let id = await buy(u);
  assert.equal(row(u).tier, 'starter');
  set(u, { searches_used: 7, ai_searches_used: 2 });
  for (const t of ['BILLING.SUBSCRIPTION.ACTIVATED', 'PAYMENT.SALE.COMPLETED', 'PAYMENT.SALE.COMPLETED'])
    assert.equal((await hook(t, t[0] === 'B' ? { id } : { billing_agreement_id: id })).status, 200);
  assert.equal(row(u).searches_used, 7);
  assert.equal(row(u).ai_searches_used, 2);
  ok('repeat notices keep the used count');
  // 2. renewal -> new allowance, once
  set(u, { period_end: days(-0.1) });
  W.subs.get(id).billing_info = { next_billing_time: days(30), failed_payments_count: 0, last_payment: { time: days(0) } };
  await hook('PAYMENT.SALE.COMPLETED', { billing_agreement_id: id });
  assert.equal(row(u).searches_used, 0);
  set(u, { searches_used: 3 });
  await hook('PAYMENT.SALE.COMPLETED', { billing_agreement_id: id });
  assert.equal(row(u).searches_used, 3);
  ok('renewal resets once');
  // 3. raw bytes reach PayPal untouched
  const raw = Buffer.from('{"event_type":"X.Y",  "resource":{"id":"n\\u00e9","amount":1.0, "big":12345678901234567890,"t":"شركة"}}');
  let r = await mk('6.6.6.6')('POST', '/api/billing/webhook', raw, { 'paypal-transmission-sig': 'good' });
  assert.equal(r.status, 200);
  assert.equal(W.raw, raw.toString());
  r = await hook('PAYMENT.SALE.REFUNDED', { billing_agreement_id: id }, 'bad');
  assert.equal(r.status, 400);
  assert.equal(row(u).tier, 'starter');
  ok('raw webhook');
  // 4. renewal notice never came
  const miss = async (info, status = 'ACTIVE', endDays = -1) => {
    const x = await signup();
    const i = await buy(x);
    set(x, { period_end: days(endDays), searches_used: 60 });
    W.subs.get(i).status = status;
    Object.assign(W.subs.get(i).billing_info, info);
    return [x, await me(x), i];
  };
  let [a, s] = await miss({ next_billing_time: days(29), last_payment: { time: days(-1) } });
  assert.equal(s.tier, 'starter');
  assert.equal(s.searches_used, 0);
  assert(Date.parse(s.period_end) > Date.now() + 28 * 864e5);
  ok('missed renewal: paid');
  [a, s] = await miss({ next_billing_time: null, last_payment: { time: days(-31) } }, 'CANCELLED');
  assert.equal(s.tier, 'free');
  assert.equal(s.status, 'ended');
  ok('missed cancel');
  [a, s] = await miss({ next_billing_time: null, last_payment: { time: days(-10) } }, 'CANCELLED');
  assert.equal(s.tier, 'starter');
  assert.equal(s.status, 'cancelled');
  ok('missed cancel mid-period keeps what is paid');
  [a, s] = await miss({}, 'SUSPENDED');
  assert.equal(s.tier, 'free');
  ok('missed suspension');
  [a, s] = await miss({ next_billing_time: days(29), failed_payments_count: 1 });
  assert.equal(s.tier, 'starter');
  assert.equal(s.searches_used, 60);
  assert(Date.parse(s.period_end) < Date.now() + 1.1 * 864e5);
  ok('failed charge: stays on, no new allowance');
  [a, s] = await miss({ next_billing_time: days(-0.01), last_payment: { time: days(-30) } });
  assert.equal(s.searches_used, 60);
  assert.equal(s.tier, 'starter');
  ok('charge not made yet');
  let i;
  [a, s, i] = await miss({ next_billing_time: days(29), failed_payments_count: 1 });
  W.subs.get(i).billing_info = { next_billing_time: days(25), failed_payments_count: 0, last_payment: { time: days(0) } };
  await hook('PAYMENT.SALE.COMPLETED', { billing_agreement_id: i });
  assert.equal(row(a).searches_used, 0);
  ok('late payment -> new allowance');
  // 5. PayPal unreachable: a week of grace, then paused, then back
  u = await signup();
  id = await buy(u);
  set(u, { period_end: days(-2), searches_used: 9 });
  W.down = true;
  s = await me(u);
  assert.equal(s.tier, 'starter');
  assert.equal(s.searches_used, 9);
  assert(Date.parse(s.period_end) < Date.now());
  set(u, { period_end: days(-8) });
  s = await me(u);
  assert.equal(s.tier, 'free');
  assert.equal(s.status, 'lapsed');
  W.down = false;
  W.subs.get(id).billing_info.next_billing_time = days(22);
  r = await owner.post(`/api/owner/users/${u.id}/grant`, { tier: 'pro' });
  assert.equal(r.status, 409);
  await hook('PAYMENT.SALE.COMPLETED', { billing_agreement_id: id });
  assert.equal(row(u).tier, 'starter');
  assert.equal(row(u).searches_used, 0);
  ok('grace, lapsed, back');
  const real = Date.now;
  u = await signup();
  id = await buy(u);
  set(u, { period_end: days(-9) });
  W.down = true;
  assert.equal((await me(u)).status, 'lapsed');
  W.down = false;
  const t0 = real();
  Date.now = () => real() + 11 * 60000;
  W.subs.get(id).billing_info.next_billing_time = days(20);
  assert.equal((await me(u)).tier, 'starter');
  Date.now = real;
  ok('lapsed comes back on a visit');
  u = await signup();
  id = await buy(u);
  set(u, { period_end: days(-9) });
  W.down = true;
  await me(u);
  W.down = false;
  W.subs.delete(id);
  Date.now = () => real() + 25 * 60000;
  assert.equal((await me(u)).status, 'ended');
  Date.now = real;
  ok('unknown at PayPal -> ended');
  // slow PayPal never holds the page for long
  // 6. refunds
  const amt = { amount_with_breakdown: { gross_amount: { value: '9.00', currency_code: 'USD' } } };
  u = await signup();
  id = await buy(u);
  W.tx.set(id, [
    { id: 'T-old', status: 'COMPLETED', time: days(-30), ...amt },
    { id: 'T-new', status: 'COMPLETED', time: days(0), ...amt },
  ]);
  W.refunded = [];
  r = await owner.post(`/api/owner/users/${u.id}/refund`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(W.refunded, ['/v2/payments/captures/T-new/refund']);
  W.tx.get(id)[1].status = 'REFUNDED';
  assert.equal(row(u).status, 'refunded');
  await hook('BILLING.SUBSCRIPTION.CANCELLED', { id });
  await hook('BILLING.SUBSCRIPTION.SUSPENDED', { id });
  assert.equal(row(u).status, 'refunded');
  r = await owner.post(`/api/owner/users/${u.id}/refund`);
  assert.equal(r.status, 409);
  set(u, { status: 'ended' });
  r = await owner.post(`/api/owner/users/${u.id}/refund`);
  assert.equal(r.status, 409, r.text);
  assert.equal(W.refunded.length, 1);
  ok('refund only once');
  u = await signup();
  id = await buy(u);
  W.tx.set(id, [{ id: 'SALE1', status: 'COMPLETED', time: days(0), ...amt }]);
  W.refunded = [];
  W.fail = { '/v2/payments/captures/SALE1/refund': 404 };
  r = await owner.post(`/api/owner/users/${u.id}/refund`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(W.refunded, ['/v1/payments/sale/SALE1/refund']);
  W.fail = {};
  ok('sale refund fallback');
  // REFUNDED notice carries only the sale id
  u = await signup();
  id = await buy(u);
  W.saleSub = id;
  await hook('PAYMENT.SALE.REFUNDED', { id: 'RF', sale_id: 'S9' });
  assert.equal(row(u).status, 'refunded');
  assert.equal(W.subs.get(id).status, 'CANCELLED');
  ok('refund made in PayPal');
  // 7. stop / revoke / delete when PayPal already stopped it, or never heard of it
  for (const st of ['CANCELLED', null]) {
    u = await signup();
    id = await buy(u);
    if (st) W.subs.get(id).status = st;
    else W.subs.delete(id);
    r = await owner.post(`/api/owner/users/${u.id}/cancel-subscription`);
    assert.equal(r.status, 200, r.text);
    assert.equal(row(u).status, 'cancelled');
    u = await signup();
    id = await buy(u);
    if (st) W.subs.get(id).status = st;
    else W.subs.delete(id);
    r = await owner.post(`/api/owner/users/${u.id}/revoke`);
    assert.equal(r.status, 200, r.text);
    assert.equal(row(u).tier, 'free');
    u = await signup();
    id = await buy(u);
    if (st) W.subs.get(id).status = st;
    else W.subs.delete(id);
    r = await owner.del(`/api/owner/users/${u.id}`, { confirmEmail: u.email });
    assert.equal(r.status, 200, r.text);
    assert(!row(u));
  }
  u = await signup();
  id = await buy(u);
  W.fail = { '/cancel': 500 };
  r = await owner.del(`/api/owner/users/${u.id}`, { confirmEmail: u.email });
  assert.equal(r.status, 502);
  assert(row(u));
  W.fail = {};
  u = await signup();
  id = await buy(u);
  set(u, { status: 'ended', tier: 'free' });
  r = await owner.del(`/api/owner/users/${u.id}`, { confirmEmail: u.email });
  assert.equal(r.status, 200);
  assert.equal(W.subs.get(id).status, 'CANCELLED');
  ok('stop / revoke / delete');
  // 8. customer cancel, upgrade
  u = await signup();
  const one = await buy(u);
  set(u, { searches_used: 9 });
  const two = await buy(u, 'P-P');
  assert.equal(W.subs.get(one).status, 'CANCELLED');
  assert.equal(row(u).tier, 'pro');
  assert.equal(row(u).searches_used, 0);
  await hook('BILLING.SUBSCRIPTION.CANCELLED', { id: one });
  assert.equal(row(u).tier, 'pro');
  r = await u.post('/api/billing/cancel');
  assert(r.json.accessUntil);
  assert.equal(row(u).tier, 'pro');
  await hook('BILLING.SUBSCRIPTION.CANCELLED', { id: two });
  assert.equal(row(u).status, 'cancelled');
  set(u, { period_end: days(-0.01) });
  assert.equal((await me(u)).tier, 'free');
  ok('upgrade, cancel');
  // 9. setup button
  W.hooks = [];
  r = await owner.post('/api/owner/paypal-setup');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.webhookId, 'WH1');
  assert.equal(r.json.webhookUrl, 'https://app.example/api/billing/webhook');
  assert.equal(r.json.planIdStarter, 'P-NEW-Starter');
  W.hooks[0].event_types = W.hooks[0].event_types.slice(0, 2);
  r = await owner.post('/api/owner/paypal-setup');
  assert.equal(r.json.webhookId, 'WH1');
  assert.equal(W.hooks.length, 1);
  assert.equal(W.hooks[0].event_types.length, 9);
  W.fail = { '/v1/notifications/webhooks': 400 };
  r = await owner.post('/api/owner/paypal-setup');
  assert.equal(r.status, 200);
  assert(r.json.planIdPro && !r.json.webhookId && /did not accept/.test(r.json.webhookSkippedReason));
  W.fail = {};
  ok('setup button');
  r = await owner.get('/api/owner/billing-health');
  assert.equal(r.json.mail.working, false);
  assert(r.json.storage.usedMb >= 0 && r.json.storage.freeMb > 0);
  ok('health ' + JSON.stringify(r.json.storage) + ' ' + r.json.mail.error);
  // 10. nobody can use someone else's payment
  u = await signup();
  const v = await signup();
  id = await buy(u);
  r = await v.post('/api/billing/confirm', { subscriptionId: id });
  assert.equal(r.status, 403);
  assert.equal((await mk('7.7.7.7').get('/api/owner/users')).status, 403);
  console.log(
    'server errors logged:',
    errs.filter(e => !/Webhook could not|paypal down/.test(e)),
  );
  console.log('N1 OK');
  process.exit();
})().catch(e => {
  console.error = console.warn;
  console.log('FAIL', e);
  process.exit(1);
});
