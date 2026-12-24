// Subscription state transitions shared by the customer cancel route, the
// PayPal webhook and the owner's admin actions, so they can never disagree
// about what "cancelled" means.
const { q } = require('../db');
const { isOwnerEmail } = require('../middleware/auth');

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

// PayPal's sandbox takes pretend money and anyone can open a sandbox account, so
// in test mode only the owner may turn a payment into a plan.
const paypalLive = () => process.env.PAYPAL_MODE === 'live';
function paymentState() {
  const ready = !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET && process.env.PAYPAL_PLAN_ID_STARTER && process.env.PAYPAL_PLAN_ID_PRO);
  return { paymentsOpen: ready && paypalLive(), paymentsTest: ready && !paypalLive() };
}
const mayBuy = (user) => paypalLive() || isOwnerEmail(user.email);

module.exports = { cancelAtPeriodEnd, endNow, paymentState, mayBuy };
