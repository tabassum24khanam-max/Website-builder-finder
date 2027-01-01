const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { q, db, deleteUserCompletely, logAdminAction } = require('../db');
const { requireOwner, isGuestEmail, isOwnerEmail } = require('../middleware/auth');
const { sendMail, mailConfigured, checkMail, escapeHtml, MAIL_USER } = require('../lib/mailer');
const { appBaseUrl } = require('../lib/app-url');
const { rawSub, alreadyStopped, cancelAtPeriodEnd, endNow } = require('../lib/subscription-state');
const { TIERS, getTier } = require('../db/tiers');
const serperPool = require('../agent/serper-pool');
const { serperCredits, aiKey } = require('../lib/key-check');
const paypal = require('../agent/paypal-client');
const backups = require('../lib/restore');

const router = express.Router();

router.get('/stats', requireOwner, (req, res) => {
  const totalUsers = q.countRealUsers.get().n;
  const totalGuests = q.countGuestUsers.get().n;

  const activeByTier = { free: 0, starter: 0, pro: 0 };
  for (const row of q.countSubsByTierStatus.all()) {
    if (row.status === 'active') activeByTier[row.tier] = (activeByTier[row.tier] || 0) + row.n;
  }
  const mrr = activeByTier.starter * TIERS.starter.price + activeByTier.pro * TIERS.pro.price;

  res.json({
    totalUsers,
    totalGuests,
    activeByTier,
    mrr: Math.round(mrr * 100) / 100,
    testMoney: process.env.PAYPAL_MODE !== 'live', // PayPal's practice mode: nobody has paid anything
    totalSearches: q.countAllSearches.get().n,
    totalLeads: q.countAllLeads.get().n,
    totalMessages: q.listContacts.all().length,
  });
});

router.get('/users', requireOwner, (req, res) => {
  const rows = q.listUsersForOwner.all().map(u => ({ ...u, price: getTier(u.tier).price, isGuest: isGuestEmail(u.email), isOwner: isOwnerEmail(u.email) }));
  res.json(rows);
});

router.get('/messages', requireOwner, (req, res) => {
  res.json(q.listContacts.all());
});

// Answers "is this actually working right now" for the two external services
// that silently degrade instead of erroring loudly: Serper (falls back to
// OpenStreetMap) and PayPal (a bad Plan/Webhook ID just makes checkout fail
// for customers with no signal to the owner). Every PayPal check is a live
// API call against the currently-configured credentials, not just "is the
// env var set" — a Plan ID from the wrong sandbox/live app IS set, but wrong.
router.get('/billing-health', requireOwner, async (req, res) => {
  const others = Promise.all([serperCredits(), aiKey(), checkMail()]); // asked while PayPal answers

  const paypalConfigured = !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);
  const paypalMode = process.env.PAYPAL_MODE === 'live' ? 'live' : 'sandbox';
  const checks = { starter: null, pro: null, webhook: null };

  if (paypalConfigured) {
    const planChecks = await Promise.all(['starter', 'pro'].map(async (tier) => {
      const envVar = `PAYPAL_PLAN_ID_${tier.toUpperCase()}`;
      const planId = process.env[envVar];
      if (!planId) return [tier, { ok: false, error: `${envVar} not set` }];
      try {
        const plan = await paypal.getPlan(planId);
        return [tier, { ok: plan.status === 'ACTIVE', status: plan.status, name: plan.name }];
      } catch (e) {
        return [tier, { ok: false, error: e.message }];
      }
    }));
    for (const [tier, result] of planChecks) checks[tier] = result;

    if (!process.env.PAYPAL_WEBHOOK_ID) {
      checks.webhook = { ok: false, error: 'PAYPAL_WEBHOOK_ID not set' };
    } else {
      try {
        const hook = await paypal.getWebhook(process.env.PAYPAL_WEBHOOK_ID);
        checks.webhook = { ok: true, url: hook.url };
      } catch (e) {
        checks.webhook = { ok: false, error: e.message };
      }
    }
  }

  const [credits, ai, mail] = await others;
  const serper = serperPool.poolStatus();
  serper.accounts = serper.accounts.map(a => ({ ...a, ...credits[a.name] }));
  res.json({
    serper, ai,
    paypal: { configured: paypalConfigured, mode: paypalMode, ...checks },
    mail: { configured: mailConfigured(), working: mail.ok, error: mail.error, from: MAIL_USER },
    storage: require('../db').storage(),
    config: {
      ownerPasswordSet: !!process.env.OWNER_PASSWORD,
      appUrlSet: !!(process.env.APP_URL || process.env.APP_BASE_URL || process.env.RAILWAY_PUBLIC_DOMAIN),
      sessionSecretFromEnv: (process.env.SESSION_SECRET || '').length >= 16,
      persistentDisk: process.env.DATA_DIR || '(repo folder)',
    },
  });
});

// Snapshots the live database via SQLite's online backup API rather than
// copying the file directly — the app runs in WAL mode, so a raw file copy
// while users are actively searching could grab it mid-write or miss
// committed-but-not-yet-checkpointed rows. db.backup() is safe under
// concurrent writes and always yields a consistent point-in-time copy.
// Meant for migrating to a new Railway project/volume, not routine backups.
router.get('/backup', requireOwner, async (req, res) => {
  const tmpPath = path.join(os.tmpdir(), `leadhunter-backup-${Date.now()}-${Math.round(Math.random() * 1e9)}.db`);
  try {
    await db.backup(tmpPath);
    logAdminAction('backup', null, null);
    const stamp = new Date().toISOString().slice(0, 10);
    res.download(tmpPath, `leadhunter-backup-${stamp}.db`, () => {
      fs.unlink(tmpPath, () => {}); // best-effort cleanup regardless of download outcome
    });
  } catch (e) {
    fs.unlink(tmpPath, () => {});
    res.status(500).json({ error: 'Backup failed: ' + e.message });
  }
});

// Putting a backup back takes two steps: send the file and see what is in it, then
// say yes. See lib/restore.js for what it replaces and what it leaves alone.
const restoreStep = work => async (req, res) => {
  try { res.json(await work(req)); }
  catch (e) {
    req.resume(); // read what is still coming, or the browser shows "connection lost" instead of the reason
    if (!(e instanceof backups.Refused)) console.error('Restore:', e);
    res.status(e.status || 500).json({ error: e instanceof backups.Refused ? e.message : 'The file did not arrive completely. Please try again.' });
  }
};
// The one who pressed the button has another account number in the backup.
const stayLoggedIn = (req, result) => { req.session.userId = q.getUserByEmail.get(req.user.email).id; return result; };
router.get('/restore', requireOwner, (req, res) => res.json({ undo: backups.undoable(), lastBackup: q.lastAdminAction.get('backup') || null }));
router.post('/restore', requireOwner, restoreStep(req => backups.receive(req)));
router.post('/restore/undo', requireOwner, restoreStep(async req => stayLoggedIn(req, await backups.undo())));
router.post('/restore/:id', requireOwner, restoreStep(async req => stayLoggedIn(req, await backups.restore(req.params.id))));

// One-click equivalent of scripts/paypal-setup.js, run server-side so the
// (possibly live) PAYPAL_CLIENT_SECRET never has to leave Railway to set up
// a fresh environment. IMPORTANT: this CREATES a new Product + Starter/Pro
// Plans every time it's called (the webhook is reused). Re-running it against
// an environment that already has working Plan IDs just creates duplicates;
// it's meant for first-time setup or going live (PAYPAL_MODE=live).
router.post('/paypal-setup', requireOwner, async (req, res) => {
  if (!process.env.PAYPAL_CLIENT_ID || !process.env.PAYPAL_CLIENT_SECRET) {
    return res.status(400).json({ error: 'PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET not set in this environment.' });
  }

  try {
    const { productId, plans } = await paypal.createProductAndPlans();

    // The plans exist at PayPal now, so their IDs are always handed over, even
    // when the webhook step fails: losing them would mean making them again.
    let webhookId = null, webhookSkippedReason = null;
    const baseUrl = appBaseUrl(req);
    const webhookUrl = baseUrl ? `${baseUrl}/api/billing/webhook` : null;
    if (!webhookUrl) webhookSkippedReason = 'APP_BASE_URL not set — register the webhook manually in the PayPal dashboard.';
    else {
      try { webhookId = (await paypal.createWebhook(webhookUrl)).id; }
      catch (e) { webhookSkippedReason = `PayPal did not accept the webhook (${e.message}). Add it by hand in the PayPal dashboard with this address: ${webhookUrl}`; }
    }

    res.json({
      success: true,
      mode: process.env.PAYPAL_MODE === 'live' ? 'live' : 'sandbox',
      productId,
      planIdStarter: plans.starter,
      planIdPro: plans.pro,
      webhookId,
      webhookUrl,
      webhookSkippedReason,
    });
  } catch (e) {
    res.status(502).json({ error: 'PayPal setup failed: ' + e.message, detail: e.body || null });
  }
});

// ─── Admin controls ──────────────────────────────────────────────────────────
// Everything below is owner-only and writes a row to admin_actions, so there is
// always a record of who/what/when for anything that touches a customer.

// Loads :id and refuses to touch the owner account itself. Only what the owner
// bought for a test may be stopped or refunded (own = true).
function target(req, res, own = false) {
  const user = q.getUserById.get(req.params.id);
  if (!user) { res.status(404).json({ error: 'User not found.' }); return null; }
  if (!own && isOwnerEmail(user.email)) { res.status(400).json({ error: "This is the owner account — it can't be changed from here." }); return null; }
  return user;
}

// 'lapsed' = paid period over and no word from PayPal, so it may still be billing.
const hasLivePaypal = (sub) => !!(sub && sub.paypal_subscription_id && ((sub.status === 'active' && sub.tier !== 'free') || sub.status === 'lapsed'));

// Stops the billing. Already stopped at PayPal is the outcome we want.
async function stopBilling(sub, reason) {
  try { await paypal.cancelSubscription(sub.paypal_subscription_id, reason); }
  catch (e) { if (!alreadyStopped(e)) throw e; }
}

// Give someone a paid plan for free (testing, partners, goodwill). Not for
// people who are paying through PayPal — that would hide a live subscription.
router.post('/users/:id/grant', requireOwner, (req, res) => {
  const user = target(req, res); if (!user) return;
  const tier = String(req.body.tier || '');
  const months = Math.min(24, Math.max(1, parseInt(req.body.months, 10) || 1));
  if (!['starter', 'pro'].includes(tier)) return res.status(400).json({ error: 'Tier must be starter or pro.' });
  if (isGuestEmail(user.email)) return res.status(400).json({ error: 'Guests have no account to attach a plan to — ask them to sign up first.' });
  const sub = rawSub(user.id);
  if (hasLivePaypal(sub)) return res.status(409).json({ error: 'This customer has a live PayPal subscription. Cancel or refund it first.' });

  const start = new Date();
  const end = new Date(start); end.setUTCMonth(end.getUTCMonth() + months);
  q.updateSubscriptionTier.run({ user_id: user.id, tier, status: 'comped', paypal_subscription_id: null, period_start: start.toISOString(), period_end: end.toISOString() });
  q.resetSearchUsage.run({ user_id: user.id, period_start: start.toISOString(), period_end: end.toISOString() });
  q.resetAIUsage.run(user.id);
  logAdminAction('grant', user, `${tier} for ${months} month(s), free`);
  res.json({ success: true, tier, until: end.toISOString() });
});

// Takes a paid plan away right now (cancelling the PayPal subscription first
// if there is one, so they are not billed for a plan they no longer get).
router.post('/users/:id/revoke', requireOwner, async (req, res) => {
  const user = target(req, res, true); if (!user) return;
  const sub = rawSub(user.id);
  if (!sub || (sub.tier === 'free' && !hasLivePaypal(sub))) return res.status(400).json({ error: 'This account is already on Free.' });
  if (hasLivePaypal(sub)) {
    try { await stopBilling(sub, 'Cancelled by support'); }
    catch (e) { return res.status(502).json({ error: 'Could not cancel at PayPal, so nothing was changed: ' + e.message }); }
  }
  endNow(user.id, sub, 'ended');
  logAdminAction('revoke', user, `was ${sub.tier}/${sub.status}`);
  res.json({ success: true });
});

// Same as the customer pressing Cancel: no more charges, access until period end.
router.post('/users/:id/cancel-subscription', requireOwner, async (req, res) => {
  const user = target(req, res, true); if (!user) return;
  const sub = rawSub(user.id);
  if (!hasLivePaypal(sub)) return res.status(400).json({ error: 'No active PayPal subscription to cancel.' });
  try { await stopBilling(sub, 'Cancelled by support'); }
  catch (e) { return res.status(502).json({ error: 'Could not cancel at PayPal: ' + e.message }); }
  cancelAtPeriodEnd(user.id, sub);
  logAdminAction('cancel-subscription', user, 'renewal stopped, access kept until period end');
  res.json({ success: true });
});

// Refunds the customer's most recent PayPal payment in full, stops renewals and
// ends their paid access. Money moves in PayPal — only do this per the refund policy.
const refundsInFlight = new Set();
router.post('/users/:id/refund', requireOwner, async (req, res) => {
  const user = target(req, res, true); if (!user) return;
  const sub = rawSub(user.id);
  if (!sub || !sub.paypal_subscription_id) {
    return res.status(400).json({ error: 'No PayPal payment on this account (free or comped plans have nothing to refund).' });
  }
  // A second click used to refund the PREVIOUS month's payment too.
  if (sub.status === 'refunded') {
    return res.status(409).json({ error: 'This customer has already been refunded. If you really need to refund an older payment, do it in PayPal.' });
  }
  if (refundsInFlight.has(user.id)) return res.status(409).json({ error: 'A refund for this customer is already in progress.' });
  refundsInFlight.add(user.id);
  try {
    await doRefund(req, res, user, sub);
  } finally { refundsInFlight.delete(user.id); }
});

async function doRefund(req, res, user, sub) {
  let tx;
  try { tx = (await paypal.listTransactions(sub.paypal_subscription_id))[0]; }
  catch (e) { return res.status(502).json({ error: 'Could not look up their payments at PayPal: ' + e.message }); }
  if (!tx) return res.status(404).json({ error: 'PayPal shows no completed payment to refund.' });
  // Only ever the newest payment. If that one went back already (here or in
  // PayPal itself), stop, instead of moving on to the month before.
  if (tx.status !== 'COMPLETED') return res.status(409).json({ error: 'Their latest payment has already been refunded at PayPal. If you really need to refund an older one, do it in PayPal.' });

  const gross = tx.amount_with_breakdown && tx.amount_with_breakdown.gross_amount;
  const amount = gross ? `${gross.value} ${gross.currency_code}` : 'full amount';
  try { await paypal.refundCapture(tx.id, String(req.body.note || '').slice(0, 200) || 'Refund per our refund policy'); }
  catch (e) { return res.status(502).json({ error: 'PayPal refused the refund: ' + e.message }); }

  // Money is back with the customer; now make sure they can't be charged again
  // and no longer have paid access. A failed cancel is reported, not hidden.
  let cancelWarning = null;
  try { await stopBilling(sub, 'Refunded by support'); }
  catch (e) { cancelWarning = 'Refund succeeded but cancelling the PayPal subscription failed (' + e.message + '). Cancel it in PayPal so they are not charged again.'; }
  endNow(user.id, sub, 'refunded');
  logAdminAction('refund', user, `refunded ${amount}${cancelWarning ? ' (cancel at PayPal FAILED)' : ''}`);
  res.json({ success: true, refunded: amount, warning: cancelWarning });
}

// For "I can't get into my account" — makes a one-hour reset link. Emails it if
// mail is set up; the link is always returned so you can send it yourself.
router.post('/users/:id/reset-link', requireOwner, async (req, res) => {
  const user = target(req, res); if (!user) return;
  if (isGuestEmail(user.email)) return res.status(400).json({ error: 'Guests have no password to reset.' });
  const token = crypto.randomBytes(32).toString('hex');
  q.invalidateUserResets.run(user.id);
  q.insertPasswordReset.run({ token_hash: crypto.createHash('sha256').update(token).digest('hex'), user_id: user.id, expires_at: Date.now() + 60 * 60 * 1000 });
  const base = appBaseUrl(req) || `${req.protocol}://${req.get('host')}`; // owner-initiated, so the Host header is trusted here
  const link = `${base}/?reset=${token}`;
  let emailed = false;
  if (mailConfigured()) {
    const r = await sendMail({
      to: user.email, subject: 'Reset your LeadHunter password',
      text: `Open this link within 1 hour to choose a new password:\n${link}`,
      html: `<p><a href="${escapeHtml(link)}">Choose a new password</a> (valid for 1 hour).</p>`,
    });
    emailed = r.ok;
  }
  logAdminAction('reset-link', user, emailed ? 'emailed' : 'generated (not emailed)');
  res.json({ success: true, link, emailed });
});

// Permanent. Cancels any PayPal subscription first so nobody keeps being billed
// for an account that no longer exists.
router.delete('/users/:id', requireOwner, async (req, res) => {
  const user = target(req, res); if (!user) return;
  if (String(req.body.confirmEmail || '').trim().toLowerCase() !== user.email.toLowerCase()) {
    return res.status(400).json({ error: 'Type the account email exactly to confirm deletion.' });
  }
  // Whatever our own records say about the plan, a linked subscription is
  // cancelled. Only one that may still be billing can stop the deletion.
  const sub = rawSub(user.id);
  if (sub && sub.paypal_subscription_id) {
    try { await stopBilling(sub, 'Account deleted'); }
    catch (e) { if (hasLivePaypal(sub)) return res.status(502).json({ error: 'Account NOT deleted: could not cancel their PayPal subscription (' + e.message + '). Cancel it first.' }); }
  }
  logAdminAction('delete-user', user, sub && sub.tier !== 'free' ? `had ${sub.tier}/${sub.status}` : null);
  deleteUserCompletely(user.id);
  res.json({ success: true });
});

router.post('/messages/:id/reply', requireOwner, async (req, res) => {
  const msg = q.getContactById.get(req.params.id);
  if (!msg) return res.status(404).json({ error: 'Message not found.' });
  const text = String(req.body.text || '').trim().slice(0, 5000);
  if (!text) return res.status(400).json({ error: 'Write a reply first.' });
  if (!mailConfigured()) return res.status(400).json({ error: 'Email is not set up yet (BREVO_API_KEY in Railway), so replies cannot be sent from here.' });

  const r = await sendMail({
    to: msg.email,
    replyTo: process.env.SUPPORT_EMAIL || MAIL_USER,
    subject: 'Re: your LeadHunter message',
    text: `${text}\n\n— LeadHunter support\n\n--- Your message ---\n${msg.message}`,
    html: `<p>${escapeHtml(text).replace(/\n/g, '<br>')}</p><p>— LeadHunter support</p><hr><blockquote style="color:#666">${escapeHtml(msg.message).replace(/\n/g, '<br>')}</blockquote>`,
  });
  if (!r.ok) return res.status(502).json({ error: 'Reply not sent: ' + r.error });
  q.markContactReplied.run({ id: msg.id, reply_text: text });
  logAdminAction('reply', { id: null, email: msg.email }, text.slice(0, 120));
  res.json({ success: true });
});

router.get('/audit', requireOwner, (req, res) => res.json(q.listAdminActions.all()));

// What is spending the AI (DeepSeek/OpenAI) budget — counted inside the app
// itself, so no Railway logs or paid Railway token are needed.
// Efficient vs Thorough: what an average search costs in each style (last 30 days).
router.get('/memory-stats', requireOwner, (req, res) => res.json(require('../agent/memory').stats()));

router.get('/mode-stats', requireOwner, (req, res) => {
  const { modeStats } = require('../db');
  const { costOf } = require('../agent/meter');
  res.json(modeStats().map(r => ({
    mode: r.mode, searches: r.searches,
    avgCredits: Math.round((r.avg_credits || 0) * 10) / 10, avgAiRequests: Math.round((r.avg_ai_requests || 0) * 10) / 10,
    avgAiTokens: Math.round(r.avg_ai_tokens || 0), avgLeads: Math.round((r.avg_leads || 0) * 10) / 10,
    avgCacheHits: Math.round((r.avg_cache_hits || 0) * 10) / 10,
    creditsPerLead: r.total_leads ? Math.round((r.total_credits / r.total_leads) * 10) / 10 : null,
    avgUsd: costOf({ serperCredits: r.avg_credits || 0, aiTokens: r.avg_ai_tokens || 0 }).usd,
  })));
});

router.get('/ai-usage', requireOwner, (req, res) => {
  const { aiUsageSince, aiUsageByHour, aiTokensSince } = require('../db');
  const now = Date.now();
  const ai = require('../agent/ai-client').getAI();
  res.json({
    provider: ai ? `${ai.provider} (${ai.model})` : null,
    lastHour: aiTokensSince(now - 3600e3),
    last24h: aiTokensSince(now - 24 * 3600e3),
    last7d: aiTokensSince(now - 7 * 24 * 3600e3),
    byFeature24h: aiUsageSince(now - 24 * 3600e3),
    byHour48h: aiUsageByHour(now - 48 * 3600e3),
    alertLimits: {
      tokensPerHour: parseInt(process.env.AI_ALERT_TOKENS_PER_HOUR, 10) || 3000000,
      requestsPerHour: parseInt(process.env.AI_ALERT_REQUESTS_PER_HOUR, 10) || 300,
    },
  });
});

module.exports = router;
