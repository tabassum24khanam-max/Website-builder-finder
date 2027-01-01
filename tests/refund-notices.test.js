// Refunds and reversals that come as notices, for the right customer only.
const assert = require('assert');
(async () => {
  const H = await require('./lib/harness')('refund-notices', { PAYPAL_MODE: 'sandbox' }),
    { W, db, owner, hook, days, row } = H;
  const sub = id => {
    W.subs.set(id, {
      id,
      status: 'ACTIVE',
      plan_id: 'P-S',
      custom_id: owner.id,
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
  const last = () => db.prepare('select action,detail d from admin_actions order by id desc').get();
  let r;
  const note = p => ({
    id: 'R9',
    amount: { value: '9.00', currency_code: 'USD' },
    links: [
      { rel: 'self', href: 'https://api.paypal.com/v2/payments/refunds/R9' },
      { rel: 'up', href: 'https://api.paypal.com/v2/payments/captures/' + p },
    ],
  });
  let id = sub('I-1');
  r = await owner.post('/api/billing/confirm', { subscriptionId: id });
  assert.equal(r.status, 200, r.text);
  await owner.post(`/api/owner/users/${owner.id}/refund`);
  W.saleSub = id;
  r = await hook('PAYMENT.CAPTURE.REFUNDED', note('T-I-1'));
  assert.equal(r.status, 200);
  assert.deepEqual(last(), { action: 'paypal', d: 'payment refunded: 9.00 USD' });
  assert.equal(row(owner).status, 'refunded');
  console.log('  ok   own refund is listed');
  for (const t of ['REFUNDED', 'REVERSED']) {
    id = sub('I-' + t);
    r = await owner.post('/api/billing/confirm', { subscriptionId: id });
    assert.equal(r.status, 200, r.text);
    W.saleSub = id;
    r = await hook('PAYMENT.CAPTURE.' + t, t === 'REVERSED' ? { id: 'T-X', amount: { value: '9.00', currency_code: 'USD' } } : note('T-X'));
    assert.equal(r.status, 200);
    assert.equal(row(owner).tier, 'free');
    assert.equal(W.subs.get(id).status, 'CANCELLED');
  }
  console.log('  ok   refund or chargeback at PayPal ends the plan');
  id = sub('I-9');
  await owner.post('/api/billing/confirm', { subscriptionId: id });
  W.saleSub = 'I-1';
  await hook('PAYMENT.CAPTURE.REFUNDED', note('T-I-1'));
  assert.equal(row(owner).tier, 'starter');
  W.fail = { '/v1/payments/sale': 404 };
  r = await hook('PAYMENT.CAPTURE.REFUNDED', note('OTHER'));
  assert.equal(r.status, 200);
  W.fail = { '/v1/payments/sale': 500 };
  r = await hook('PAYMENT.CAPTURE.REFUNDED', note('OTHER'));
  assert.equal(r.status, 500);
  W.fail = {};
  r = await hook('PAYMENT.CAPTURE.REFUNDED', {});
  assert.equal(r.status, 200);
  r = await hook('PAYMENT.CAPTURE.REFUNDED', note('T-I-9'), 'bad');
  assert.equal(r.status, 400);
  assert.equal(row(owner).tier, 'starter');
  console.log('  ok   old, foreign and fake notices change nothing');
  console.log('N8 OK');
  process.exit(0);
})().catch(e => {
  console.log('FAIL', e.stack);
  process.exit(1);
});
