const express = require('express');
const { q, db } = require('../db');
const { requireAuth } = require('../middleware/auth');
const paypal = require('../agent/paypal-client');
const { cancelAtPeriodEnd, endNow } = require('../lib/subscription-state');

const router = express.Router();

function planTierById() {
  return {
    [process.env.PAYPAL_PLAN_ID_STARTER]: 'starter',
    [process.env.PAYPAL_PLAN_ID_PRO]: 'pro',
  };
}

// Frontend calls this right after the PayPal button's onApprove fires. We
// re-check with PayPal directly rather than trusting the client — this only
// gives instant UI feedback; the webhook below is the actual source of truth
// for the subscription's status going forward (renewals, cancellations).
//
// SECURITY: subscriptionId comes from the client, so it must never be trusted
// as proof of ownership on its own — anyone could POST any ACTIVE
// subscriptionId (their own from a previous account, one glimpsed in
// devtools/a screenshot/a proxy log, etc.) and, without the check below,
// silently attach someone else's real payment to their own account, or let
// N free accounts all claim the same paid subscription. The frontend sets
// custom_id to the caller's own user id at subscription-CREATE time (see
// renderPaypalButton in public/index.html) specifically so this endpoint has
// something from PayPal itself — not the request body — to check ownership
// against. The UNIQUE index on subscriptions.paypal_subscription_id
// (db/index.js) is the second, structural layer of the same defense.
router.post('/confirm', requireAuth, async (req, res) => {
  const subscriptionId = String(req.body.subscriptionId || '');
  if (!subscriptionId) return res.status(400).json({ error: 'subscriptionId required' });

  let sub;
  try {
    sub = await paypal.getSubscription(subscriptionId);
  } catch (e) {
    return res.status(502).json({ error: 'Could not verify the subscription with PayPal: ' + e.message });
  }

  if (sub.custom_id !== req.user.id) {
    return res.status(403).json({ error: 'This subscription does not belong to your account.' });
  }

  const tier = planTierById()[sub.plan_id];
  if (!tier) return res.status(400).json({ error: 'Unrecognized plan ID.' });
  if (sub.status !== 'ACTIVE') return res.status(400).json({ error: `Subscription is ${sub.status}, not active yet.` });

  try {
    q.updateSubscriptionTier.run({
      user_id: req.user.id, tier, status: 'active',
      paypal_subscription_id: subscriptionId,
      period_start: new Date().toISOString(),
      period_end: (sub.billing_info && sub.billing_info.next_billing_time) || null,
    });
    // Same reasoning as the ACTIVATED webhook case: a user who previously
    // cancelled and is re-subscribing on the same account must not start
    // their new subscription already sitting at their old AI usage cap.
    q.resetAIUsage.run(req.user.id);
  } catch (e) {
    // Should be unreachable given the custom_id check above — kept as a clean
    // error instead of a 500 in case a race or a future bug still hits the
    // UNIQUE constraint, rather than crashing or leaking a raw SQLite error.
    if (String(e.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'This subscription is already linked to a different account.' });
    }
    return res.status(500).json({ error: 'Could not save the subscription.' });
  }

  res.json({ success: true, tier });
});

// Self-service cancel from the pricing modal. Stops renewal at PayPal but the
// customer keeps the plan they already paid for until the end of the period
// (access is dropped lazily by q.getSubscriptionByUserId once it passes).
router.post('/cancel', requireAuth, async (req, res) => {
  const sub = q.getSubscriptionByUserId.get(req.user.id);
  if (!sub || !sub.paypal_subscription_id || sub.tier === 'free' || sub.status === 'cancelled') {
    return res.status(400).json({ error: 'No active paid subscription to cancel.' });
  }

  try {
    await paypal.cancelSubscription(sub.paypal_subscription_id, 'Customer requested cancellation');
  } catch (e) {
    return res.status(502).json({ error: 'Could not cancel with PayPal: ' + e.message });
  }

  cancelAtPeriodEnd(req.user.id, sub);
  const after = q.getSubscriptionByUserId.get(req.user.id);
  res.json({ success: true, tier: after.tier, accessUntil: after.status === 'cancelled' ? after.period_end : null });
});

// PayPal calls this directly (no session/cookie) — this is the real source
// of truth for renewals, cancellations, refunds and payment failures.
router.post('/webhook', async (req, res) => {
  let verified = false;
  try { verified = await paypal.verifyWebhookSignature(req.headers, req.body); } catch (_) {}
  if (!verified) return res.status(400).json({ error: 'Signature verification failed' });

  const event = req.body || {};
  const type = String(event.event_type || '');
  const resource = event.resource || {};

  // BILLING.SUBSCRIPTION.* events carry the subscription id in resource.id.
  // PAYMENT.SALE.* events are about a *payment*: resource.id is the SALE id
  // and the subscription id is billing_agreement_id. Using resource.id for
  // those (as this used to) never matched a row, so renewals silently never
  // reset quotas or advanced the billing date.
  const subscriptionId = type.startsWith('PAYMENT.SALE.') ? resource.billing_agreement_id : resource.id;
  const row = subscriptionId
    ? db.prepare('SELECT user_id FROM subscriptions WHERE paypal_subscription_id = ?').get(subscriptionId)
    : null;
  if (!row) return res.json({ received: true });

  try {
    const current = q.getSubscriptionByUserId.get(row.user_id);
    switch (type) {
      case 'BILLING.SUBSCRIPTION.ACTIVATED':
      case 'PAYMENT.SALE.COMPLETED': {
        // Sale/activation payloads don't include plan or the next billing
        // date, so ask PayPal (we've verified this webhook is genuine).
        const sub = await paypal.getSubscription(subscriptionId);
        const tier = planTierById()[sub.plan_id];
        if (!tier || sub.status !== 'ACTIVE') break;
        q.updateSubscriptionTier.run({
          user_id: row.user_id, tier, status: 'active',
          paypal_subscription_id: subscriptionId,
          period_start: new Date().toISOString(),
          period_end: (sub.billing_info && sub.billing_info.next_billing_time) || null,
        });
        // New billing period: fresh monthly search AND AI quota.
        q.resetSearchUsage.run({
          user_id: row.user_id,
          period_start: new Date().toISOString(),
          period_end: (sub.billing_info && sub.billing_info.next_billing_time) || null,
        });
        q.resetAIUsage.run(row.user_id);
        break;
      }
      case 'BILLING.SUBSCRIPTION.CANCELLED':
        cancelAtPeriodEnd(row.user_id, current);
        break;
      case 'BILLING.SUBSCRIPTION.EXPIRED':
      case 'BILLING.SUBSCRIPTION.SUSPENDED':
        endNow(row.user_id, current);
        break;
      case 'PAYMENT.SALE.REFUNDED':
      case 'PAYMENT.SALE.REVERSED':
        // Money went back to the customer (refund or chargeback): access ends
        // now and the subscription must stop billing them again.
        try { await paypal.cancelSubscription(subscriptionId, 'Payment refunded/reversed'); } catch (_) {}
        endNow(row.user_id, current, 'refunded');
        break;
    }
  } catch (e) {
    // Non-2xx makes PayPal retry the delivery later instead of losing it.
    console.error('Webhook processing failed:', type, e.message);
    return res.status(500).json({ error: 'processing failed' });
  }

  res.json({ received: true });
});

module.exports = router;
