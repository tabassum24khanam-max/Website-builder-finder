// Subscription state transitions shared by the customer cancel route, the
// PayPal webhook and the owner's admin actions, so they can never disagree
// about what "cancelled" means.
const { q } = require('../db');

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

module.exports = { cancelAtPeriodEnd, endNow };
