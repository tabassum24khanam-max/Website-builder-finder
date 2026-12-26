const express = require('express');
const { q, db, logAdminAction } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { rateLimit } = require('../lib/rate-limit');
const paypal = require('../agent/paypal-client');
const { rawSub, planTierById, alreadyStopped, cancelAtPeriodEnd, endNow, applyActive, mayBuy } = require('../lib/subscription-state');

const router = express.Router();

// /confirm costs a PayPal API call each time — keep replays/abuse cheap.
const confirmLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 20, keyFn: r => r.session && r.session.userId, message: 'Too many attempts. Please wait a few minutes.' });

// Makes `subscriptionId` (already verified ACTIVE, owned by the user and on one
// of OUR plans) the user's subscription. Shared by /confirm and the webhook so
// both behave identically no matter which arrives first.
//  • idempotent: re-confirming the subscription they already have changes nothing
//    (previously a replay reset the monthly AI quota);
//  • a different, older PayPal subscription is cancelled so the customer is never
//    billed twice (upgrade Starter→Pro used to orphan the old one);
//  • a NEW subscription starts a fresh monthly period: searches + AI quota reset.
async function activateSubscription(user, subscriptionId, ppSub, tier) {
  const prev = rawSub(user.id);
  if (prev && prev.paypal_subscription_id === subscriptionId && prev.status === 'active' && prev.tier === tier) {
    return { already: true };
  }

  let warning = null;
  if (prev && prev.paypal_subscription_id && prev.paypal_subscription_id !== subscriptionId) {
    try {
      await paypal.cancelSubscription(prev.paypal_subscription_id, 'Replaced by a new subscription');
    } catch (e) {
      if (!alreadyStopped(e)) {
        // The customer paid for the new plan, so they get it — but the old one
        // may still be billing them. Never hide that: write it to the audit log
        // the owner reads, and the server log.
        warning = `could not cancel previous PayPal subscription ${prev.paypal_subscription_id}: ${e.message}`;
        console.error('ORPHAN RISK for user', user.id, '-', warning);
        try { logAdminAction('orphan-subscription', user, `Cancel ${prev.paypal_subscription_id} in PayPal by hand — ${e.message}`); } catch (_) {}
      }
    }
  }

  // Fresh period: monthly search count AND AI count start from zero. (Free-plan
  // searches must not eat into the paid plan's allowance, and a returning
  // customer must not start locked out at their old usage.)
  applyActive(user.id, subscriptionId, tier, ppSub);
  return { already: false, warning };
}

// Frontend calls this right after the PayPal button's onApprove fires. We
// re-check with PayPal directly rather than trusting the client — this only
// gives instant UI feedback; the webhook below is the source of truth for
// renewals/cancellations and also self-heals if this call never arrives.
//
// SECURITY: subscriptionId comes from the client, so it is never trusted as
// proof of ownership: custom_id (set to the caller's user id when the
// subscription was created) must match, and the UNIQUE index on
// subscriptions.paypal_subscription_id is the structural second layer.
router.post('/confirm', requireAuth, confirmLimiter, async (req, res) => {
  const subscriptionId = String(req.body.subscriptionId || '');
  if (!subscriptionId) return res.status(400).json({ error: 'subscriptionId required' });
  if (!mayBuy(req.user)) return res.status(403).json({ error: 'Paid plans are not open yet.' });

  let ppSub;
  try {
    ppSub = await paypal.getSubscription(subscriptionId);
  } catch (e) {
    return res.status(502).json({ error: 'Could not verify the subscription with PayPal: ' + e.message });
  }

  if (ppSub.custom_id !== req.user.id) {
    return res.status(403).json({ error: 'This subscription does not belong to your account.' });
  }
  const tier = planTierById()[ppSub.plan_id];
  if (!tier) return res.status(400).json({ error: 'Unrecognized plan ID.' });
  // A buyer can call PayPal's create-subscription API directly and override the
  // plan's price/terms inline. Only subscriptions on our untouched plans count.
  if (ppSub.plan_overridden) return res.status(400).json({ error: 'This subscription uses modified terms and cannot be applied.' });
  if (ppSub.status !== 'ACTIVE') {
    // PayPal can report APPROVED for a few seconds. The ACTIVATED webhook will
    // finish the job on its own, so tell the customer to wait rather than retry.
    return res.status(409).json({ error: `PayPal is still processing your payment (status: ${ppSub.status}). Your plan will switch on automatically within a minute or two.` });
  }

  try {
    const r = await activateSubscription(req.user, subscriptionId, ppSub, tier);
    res.json({ success: true, tier, already: !!r.already });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'This subscription is already linked to a different account.' });
    }
    console.error('confirm failed:', e.message);
    res.status(500).json({ error: 'Could not save the subscription.' });
  }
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
    // Already cancelled at PayPal (e.g. a missed webhook) is the outcome we want.
    if (!alreadyStopped(e)) return res.status(502).json({ error: 'Could not cancel with PayPal: ' + e.message });
  }

  cancelAtPeriodEnd(req.user.id, sub);
  const after = q.getSubscriptionByUserId.get(req.user.id);
  res.json({ success: true, tier: after.tier, accessUntil: after.status === 'cancelled' ? after.period_end : null });
});

// Which subscription does this event belong to?
//  • BILLING.SUBSCRIPTION.* → resource.id
//  • PAYMENT.SALE.COMPLETED/REVERSED → resource.billing_agreement_id
//  • PAYMENT.SALE.REFUNDED → resource is the REFUND (no agreement id), so look the
//    original sale up at PayPal to get it.
//  • PAYMENT.CAPTURE.REFUNDED/REVERSED → the same news under PayPal's newer name. The
//    payment is in the "up" link, and its id is also the id of the sale.
async function eventSubscriptionId(type, resource) {
  if (type.startsWith('PAYMENT.CAPTURE.')) {
    const up = (resource.links || []).map(l => /\/captures\/([^/?]+)$/.exec(l.href || '')).find(Boolean);
    const paymentId = up ? up[1] : resource.id;
    if (!paymentId) return null;
    try { return (await paypal.getSale(paymentId)).billing_agreement_id || null; }
    catch (e) { if (e.status === 404) return null; throw e; } // not a subscription payment
  }
  if (!type.startsWith('PAYMENT.SALE.')) return resource.id;
  if (resource.billing_agreement_id) return resource.billing_agreement_id;
  if (type === 'PAYMENT.SALE.REFUNDED' && resource.sale_id) {
    const sale = await paypal.getSale(resource.sale_id);
    return sale && sale.billing_agreement_id;
  }
  return null;
}

// What PayPal told us, in the owner's list of actions. It is also the proof that
// PayPal's messages arrive at all.
const HEARD = {
  'BILLING.SUBSCRIPTION.ACTIVATED': 'plan started',
  'BILLING.SUBSCRIPTION.CANCELLED': 'renewals stopped',
  'BILLING.SUBSCRIPTION.SUSPENDED': 'payment failed, plan stopped',
  'BILLING.SUBSCRIPTION.EXPIRED': 'plan ended',
  'PAYMENT.SALE.COMPLETED': 'payment received',
  'PAYMENT.SALE.REFUNDED': 'payment refunded',
  'PAYMENT.SALE.REVERSED': 'payment taken back by the bank or PayPal',
  'PAYMENT.CAPTURE.REFUNDED': 'payment refunded',
  'PAYMENT.CAPTURE.REVERSED': 'payment taken back by the bank or PayPal',
};
function noteFromPaypal(userId, type, { amount } = {}) {
  if (!HEARD[type]) return;
  const total = amount && (amount.total || amount.value);
  const sum = total ? `: ${String(total).replace('-', '')} ${amount.currency || amount.currency_code || ''}` : ''; // a refund comes as -9.00
  try { logAdminAction('paypal', q.getUserById.get(userId), HEARD[type] + sum); } catch (_) {}
}

// PayPal calls this directly (no session/cookie) — the real source of truth
// for renewals, cancellations, refunds and payment failures.
router.post('/webhook', async (req, res) => {
  let verified = false;
  try { verified = !!req.rawBody && await paypal.verifyWebhookSignature(req.headers, req.rawBody); }
  catch (e) { console.error('Webhook could not be checked with PayPal:', e.message); }
  if (!verified) return res.status(400).json({ error: 'Signature verification failed' });

  const event = req.body || {};
  const type = String(event.event_type || '');
  const resource = event.resource || {};

  try {
    const subscriptionId = await eventSubscriptionId(type, resource);
    if (!subscriptionId) return res.json({ received: true });

    let row = db.prepare('SELECT user_id FROM subscriptions WHERE paypal_subscription_id = ?').get(subscriptionId);
    const activating = type === 'BILLING.SUBSCRIPTION.ACTIVATED' || type === 'PAYMENT.SALE.COMPLETED';

    // Customer paid but /confirm never reached us (tab closed, network drop,
    // PayPal still "APPROVED" when /confirm ran). custom_id — set by us when the
    // subscription was created — tells us who it belongs to, so link it here.
    if (!row && activating) {
      let ppSub;
      try { ppSub = await paypal.getSubscription(subscriptionId); }
      catch (e) {
        if (e.status === 404) return res.json({ received: true }); // not one of ours — nothing to retry
        throw e; // temporary PayPal problem: answer 500 so PayPal redelivers later
      }
      const user = ppSub.custom_id ? q.getUserById.get(ppSub.custom_id) : null;
      const tier = planTierById()[ppSub.plan_id];
      if (user && mayBuy(user) && tier && !ppSub.plan_overridden && ppSub.status === 'ACTIVE') {
        await activateSubscription(user, subscriptionId, ppSub, tier);
        noteFromPaypal(user.id, type, resource);
      }
      return res.json({ received: true });
    }
    if (!row) return res.json({ received: true });

    const current = q.getSubscriptionByUserId.get(row.user_id);
    switch (type) {
      case 'BILLING.SUBSCRIPTION.ACTIVATED':
      case 'PAYMENT.SALE.COMPLETED': {
        // Sale/activation payloads don't include plan or the next billing
        // date, so ask PayPal (we've verified this webhook is genuine).
        const ppSub = await paypal.getSubscription(subscriptionId);
        const tier = planTierById()[ppSub.plan_id];
        if (!tier || ppSub.plan_overridden || ppSub.status !== 'ACTIVE') break;
        applyActive(row.user_id, subscriptionId, tier, ppSub);
        break;
      }
      // After a refund PayPal also reports the cancellation. Writing 'ended' over
      // 'refunded' would let a second click on Refund give back an older payment.
      case 'BILLING.SUBSCRIPTION.CANCELLED':
        if (current.status !== 'refunded') cancelAtPeriodEnd(row.user_id, current);
        break;
      case 'BILLING.SUBSCRIPTION.EXPIRED':
      case 'BILLING.SUBSCRIPTION.SUSPENDED':
        if (current.status !== 'refunded') endNow(row.user_id, current);
        break;
      case 'PAYMENT.SALE.REFUNDED':
      case 'PAYMENT.SALE.REVERSED':
      case 'PAYMENT.CAPTURE.REFUNDED':
      case 'PAYMENT.CAPTURE.REVERSED':
        // Money went back to the customer (refund or chargeback): access ends
        // now and the subscription must stop billing them again.
        try { await paypal.cancelSubscription(subscriptionId, 'Payment refunded/reversed'); } catch (_) {}
        endNow(row.user_id, current, 'refunded');
        break;
    }
    noteFromPaypal(row.user_id, type, resource);
  } catch (e) {
    // Non-2xx makes PayPal retry the delivery later instead of losing it.
    console.error('Webhook processing failed:', type, e.message);
    return res.status(500).json({ error: 'processing failed' });
  }

  res.json({ received: true });
});

module.exports = router;
