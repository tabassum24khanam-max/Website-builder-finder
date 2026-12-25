// Subscription state transitions shared by the customer cancel route, the
// PayPal webhook and the owner's admin actions, so they can never disagree
// about what "cancelled" means.
const { q, db } = require('../db');
const { isOwnerEmail } = require('../middleware/auth');
const paypal = require('../agent/paypal-client');

const DAY = 24 * 3600 * 1000;

// Raw row (no lazy demotion): exactly what is linked to PayPal.
function rawSub(userId) {
  return db.prepare('SELECT * FROM subscriptions WHERE user_id = ?').get(userId);
}

function planTierById() {
  return {
    [process.env.PAYPAL_PLAN_ID_STARTER]: 'starter',
    [process.env.PAYPAL_PLAN_ID_PRO]: 'pro',
  };
}

// PayPal's answer when there is nothing left to cancel: unknown, or already
// cancelled / not active. For "make sure it stops billing" that is a success.
const alreadyStopped = (e) => e.status === 404 || e.status === 422;

// Customer cancelled (or PayPal reports it cancelled): stop renewing, but
// they keep the plan they already paid for until the period ends. No known
// period end -> nothing to honour, drop to free now.
function cancelAtPeriodEnd(userId, sub) {
  const hasTime = sub.period_end && new Date(sub.period_end) > new Date();
  q.updateSubscriptionTier.run({
    user_id: userId,
    tier: hasTime ? sub.tier : 'free',
    status: hasTime ? 'cancelled' : 'ended',
    paypal_subscription_id: sub.paypal_subscription_id,
    period_start: hasTime ? sub.period_start : null,
    period_end: hasTime ? sub.period_end : null,
  });
}

// Access ends immediately (expired, payment suspended, refunded, admin revoke).
function endNow(userId, sub, status = 'ended') {
  q.updateSubscriptionTier.run({
    user_id: userId, tier: 'free', status,
    paypal_subscription_id: sub ? sub.paypal_subscription_id : null,
    period_start: null, period_end: null,
  });
}

const monthAfter = (from) => { const d = new Date(from); d.setUTCMonth(d.getUTCMonth() + 1); return d; };

// Writes what PayPal says about an ACTIVE subscription. PayPal tells us about
// one payment several times (the browser, ACTIVATED, SALE.COMPLETED, retries),
// so the monthly allowance only restarts when the billing period really moved.
function applyActive(userId, subscriptionId, tier, ppSub) {
  const prev = rawSub(userId);
  const bill = ppSub.billing_info || {};
  const now = Date.now();
  const known = !!prev && prev.paypal_subscription_id === subscriptionId;
  const same = known && prev.status === 'active' && prev.tier === tier;
  // Until the first payment is through, PayPal gives today (or nothing) as the
  // next billing time.
  const next = Date.parse(bill.next_billing_time || '');
  const nextKnown = next > now + DAY;
  let end = nextKnown ? new Date(next) : monthAfter(now);
  // This month isn't paid: PayPal is about to charge it, or the charge failed
  // and PayPal will try again. The plan stays on, without a new allowance, and
  // we ask again tomorrow. One that was already off stays off until then.
  const lastPaid = Date.parse((bill.last_payment && bill.last_payment.time) || '');
  const unpaid = known && (Number(bill.failed_payments_count) > 0 || (!nextKnown && now - lastPaid > 20 * DAY));
  if (unpaid && !same) return;
  if (unpaid) end = new Date(now + DAY);
  const newPeriod = !same || (!unpaid && !(Math.abs(end - Date.parse(prev.period_end || '')) < 10 * DAY));
  const start = newPeriod ? new Date(now).toISOString() : prev.period_start;
  q.updateSubscriptionTier.run({ user_id: userId, tier, status: 'active', paypal_subscription_id: subscriptionId, period_start: start, period_end: end.toISOString() });
  if (newPeriod) {
    q.resetSearchUsage.run({ user_id: userId, period_start: start, period_end: end.toISOString() });
    q.resetAIUsage.run(userId);
  }
}

// PayPal normally tells us about renewals and cancellations. When a paid period
// ran out and we heard nothing, ask, instead of cutting off someone who paid
// (or giving free months to someone who stopped).
const asked = new Map(); // userId -> when PayPal was last asked
async function syncWithPaypal(user) {
  const sub = rawSub(user.id);
  if (!sub || !sub.paypal_subscription_id) return;
  const ranOut = sub.status === 'active' && sub.period_end && Date.parse(sub.period_end) <= Date.now();
  if (!ranOut && sub.status !== 'lapsed') return;
  if (Date.now() - (asked.get(user.id) || 0) < 10 * 60 * 1000) return;
  asked.set(user.id, Date.now());

  let ppSub;
  try { ppSub = await paypal.getSubscription(sub.paypal_subscription_id); }
  catch (e) {
    if (e.status === 404 && sub.status === 'lapsed') endNow(user.id, sub); // e.g. a test-mode subscription after going live
    return; // PayPal unreachable: the week of grace in db/index.js still applies
  }
  const latest = rawSub(user.id); // a webhook may have come in while we waited
  if (!latest || latest.paypal_subscription_id !== sub.paypal_subscription_id || ![sub.status, 'lapsed'].includes(latest.status)) return;
  const tier = planTierById()[ppSub.plan_id];
  if (ppSub.status === 'ACTIVE') {
    if (tier && !ppSub.plan_overridden && mayBuy(user)) applyActive(user.id, sub.paypal_subscription_id, tier, ppSub);
  } else if (['CANCELLED', 'SUSPENDED', 'EXPIRED'].includes(ppSub.status)) {
    const paid = ppSub.billing_info && ppSub.billing_info.last_payment && ppSub.billing_info.last_payment.time;
    const until = ppSub.status === 'CANCELLED' && tier && paid ? monthAfter(paid).toISOString() : null;
    cancelAtPeriodEnd(user.id, { ...sub, tier: tier || sub.tier, period_end: until });
  }
}

// For requests a customer is waiting on: never hold them up for long.
const refreshPlan = (user) => Promise.race([syncWithPaypal(user).catch(() => {}), new Promise(ok => setTimeout(ok, 4000).unref())]);

// PayPal's sandbox takes pretend money and anyone can open a sandbox account, so
// in test mode only the owner may turn a payment into a plan.
const paypalLive = () => process.env.PAYPAL_MODE === 'live';
function paymentState() {
  const ready = !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET && process.env.PAYPAL_PLAN_ID_STARTER && process.env.PAYPAL_PLAN_ID_PRO);
  return { paymentsOpen: ready && paypalLive(), paymentsTest: ready && !paypalLive() };
}
const mayBuy = (user) => paypalLive() || isOwnerEmail(user.email);

module.exports = { rawSub, planTierById, alreadyStopped, cancelAtPeriodEnd, endNow, applyActive, refreshPlan, paymentState, mayBuy };
