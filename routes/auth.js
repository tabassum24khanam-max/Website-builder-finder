const express = require('express');
const crypto = require('crypto');
const { v4: uuid } = require('uuid');
const { q, logAdminAction } = require('../db');
const { provisionGuest, isGuestEmail, isOwnerEmail, requireAuth: requireAuthLocal } = require('../middleware/auth');
const { rateLimit, clientIp } = require('../lib/rate-limit');
const { sendMail, mailWorks, escapeHtml } = require('../lib/mailer');
const { appBaseUrl } = require('../lib/app-url');
const { refreshPlan } = require('../lib/subscription-state');
const passwords = require('../lib/passwords');

// The owner account is created ONLY by the boot-time bootstrap (see
// bootstrapOwner in server.js). Public signup/claim must never be able to
// register the owner's email — signup doesn't verify email ownership, so on a
// fresh database whoever got there first would silently become the owner.
const OWNER_RESERVED = { error: 'That email is reserved. Log in instead.' };

const router = express.Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESET_TTL_MS = 60 * 60 * 1000; // reset links live for 1 hour

// Brute-force / abuse protection (in-memory, per client IP).
const loginLimiter  = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, message: 'Too many login attempts. Try again in a few minutes.' });
const signupLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 15, message: 'Too many sign-ups from this network. Try again later.' });
const guestLimiter  = rateLimit({ windowMs: 60 * 60 * 1000, max: 30, message: 'Too many new sessions from this network. Try again later.' });
const forgotLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 5,  message: 'Too many reset requests. Try again in an hour.' });
const resetLimiter  = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, message: 'Too many attempts. Try again in a few minutes.' });
// Per-account lock keyed on email + IP: it still stops one network hammering one
// account, but a stranger on another network can no longer lock the real owner
// (or any customer) out by spamming their email with wrong passwords.
const loginEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10,
  keyFn: r => String((r.body && r.body.email) || '').trim().toLowerCase() + '|' + clientIp(r),
  message: 'Too many login attempts for this account. Try again in a few minutes.',
});

// What is wrong with what the customer typed, if anything.
const passwordProblem = (p) => (p.length < 8 ? 'Password must be at least 8 characters.' : p.length > 200 ? 'Password must be at most 200 characters.' : null);
const loginProblem = (email, password) => (email.length > 254 || !EMAIL_RE.test(email) ? 'Enter a valid email address.' : passwordProblem(password));

const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');

function publicUser(user) {
  return { id: user.id, email: user.email, isGuest: isGuestEmail(user.email), isOwner: isOwnerEmail(user.email) };
}

// Called once on first page load when there's no session yet. Silently gives
// the visitor a free-tier account with no email/password required — this is
// what lets "5 free searches, no signup" actually work end to end. If a
// session already exists (guest or real), it's a no-op that just echoes it back.
router.post('/guest', guestLimiter, (req, res) => {
  const existingId = req.session && req.session.userId;
  if (existingId) {
    const user = q.getUserById.get(existingId);
    if (user) return res.json({ success: true, user: publicUser(user), subscription: q.getSubscriptionByUserId.get(user.id) });
  }

  try {
    const user = provisionGuest(req);
    res.json({ success: true, user: publicUser(user), subscription: q.getSubscriptionByUserId.get(user.id) });
  } catch (e) {
    res.status(500).json({ error: 'Failed to start a session.' });
  }
});

router.post('/signup', signupLimiter, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const problem = loginProblem(email, password);
  if (problem) return res.status(400).json({ error: problem });
  if (isOwnerEmail(email)) return res.status(403).json(OWNER_RESERVED);
  if (q.getUserByEmail.get(email)) return res.status(409).json({ error: 'An account with that email already exists.' });

  const id = uuid();
  // Hashing is the only await in this handler — a second request for the
  // SAME email can (and, under any real concurrency, eventually will) pass
  // the getUserByEmail check above before this one finishes hashing. Without
  // this try/catch, the second insertUser.run() throws a synchronous SQLite
  // UNIQUE-constraint error inside an async handler with nothing to catch
  // it — Node treats that as an unhandled rejection and crashes the entire
  // process, dropping every other connected user, not just these two requests.
  const password_hash = await passwords.hash(password);
  try {
    q.insertUser.run({ id, email, password_hash });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'An account with that email already exists.' });
    return res.status(500).json({ error: 'Could not create the account.' });
  }
  q.insertSubscription.run({ id: uuid(), user_id: id, tier: 'free', status: 'active' });

  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Could not start session.' });
    req.session.userId = id;
    res.json({ success: true, user: publicUser({ id, email }) });
  });
});

// Turns the CURRENT guest session into a real login — same user id, same
// subscription row, same search/lead history, just with an email+password
// attached now. This is the "Sign up to save your leads" path; it's different
// from /signup because /signup always creates a brand-new (empty) account.
router.post('/claim', signupLimiter, async (req, res) => {
  const userId = req.session && req.session.userId;
  const currentUser = userId && q.getUserById.get(userId);
  if (!currentUser || !isGuestEmail(currentUser.email)) {
    return res.status(400).json({ error: 'No guest session to upgrade. Use signup instead.' });
  }

  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const problem = loginProblem(email, password);
  if (problem) return res.status(400).json({ error: problem });
  if (isOwnerEmail(email)) return res.status(403).json(OWNER_RESERVED);
  if (q.getUserByEmail.get(email)) return res.status(409).json({ error: 'An account with that email already exists.' });

  // Same race as /signup (see its comment) — the hashing await leaves a gap
  // for two claims/signups racing on the same email to both pass the check
  // above before either writes; catch it here instead of crashing the process.
  const password_hash = await passwords.hash(password);
  try {
    q.updateUserCredentials.run({ id: currentUser.id, email, password_hash });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'An account with that email already exists.' });
    return res.status(500).json({ error: 'Could not save the account.' });
  }
  res.json({ success: true, user: publicUser({ id: currentUser.id, email }) });
});

router.post('/login', loginLimiter, loginEmailLimiter, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const user = q.getUserByEmail.get(email);
  const ok = user && await passwords.check(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Incorrect email or password.' });

  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Could not start session.' });
    req.session.userId = user.id;
    res.json({ success: true, user: publicUser(user) });
  });
});

router.post('/logout', (req, res) => {
  if (!req.session) return res.json({ success: true });
  req.session.destroy(() => {
    res.clearCookie('lh_sid');
    res.json({ success: true });
  });
});

// ── Password reset ──────────────────────────────────────────────────────────
// Always answers the same way (and just as fast) whether or not the email
// exists, so this can't be used to find out who has an account.
router.post('/forgot', forgotLimiter, async (req, res) => {
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  res.json({ success: true, mail: mailWorks(), message: mailWorks()
    ? 'If an account exists for that email, a reset link is on its way. It can take a few minutes. Check your spam folder too.'
    : 'We cannot send emails right now. Write to us with Help / Contact, from the same email address, and we will send you a link by hand.' });

  const user = q.getUserByEmail.get(email);
  if (!user || isGuestEmail(user.email)) return;

  const base = appBaseUrl(req);
  if (!base) return console.error('Password reset skipped: set APP_URL (or deploy on Railway with a public domain).');

  const token = crypto.randomBytes(32).toString('hex');
  q.invalidateUserResets.run(user.id);
  q.insertPasswordReset.run({ token_hash: sha256(token), user_id: user.id, expires_at: Date.now() + RESET_TTL_MS });

  const link = `${base}/?reset=${token}`;
  const r = await sendMail({
    to: user.email,
    subject: 'Reset your LeadHunter password',
    text: `Someone asked to reset the password for your LeadHunter account.\n\nOpen this link within 1 hour to choose a new password:\n${link}\n\nIf this wasn't you, ignore this email — your password stays the same.`,
    html: `<p>Someone asked to reset the password for your LeadHunter account.</p><p><a href="${escapeHtml(link)}">Choose a new password</a> (valid for 1 hour).</p><p>If this wasn't you, ignore this email — your password stays the same.</p>`,
  });
  // The owner sees this in the action log and can send a link by hand
  // (Owner → Manage → reset link).
  if (!r.ok) logAdminAction('reset-email-failed', user, r.error);
});

router.post('/reset', resetLimiter, async (req, res) => {
  const token = String((req.body && req.body.token) || '');
  const password = String((req.body && req.body.password) || '');
  const problem = passwordProblem(password);
  if (problem) return res.status(400).json({ error: problem });

  const row = token && q.getPasswordReset.get(sha256(token));
  if (!row || row.used || row.expires_at < Date.now()) {
    return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.' });
  }

  const hash = await passwords.hash(password);
  q.updateUserPassword.run(hash, row.user_id);
  q.invalidateUserResets.run(row.user_id);
  // Sign out every other device — if the reset was needed because the account
  // was compromised, old sessions must not survive it.
  q.deleteSessionsForUser.run(`%"userId":"${row.user_id}"%`);
  require('../lib/oauth-store').dropAllGrants(row.user_id); // Claude must be connected again too
  res.json({ success: true });
});

// ── Saved home location (so a customer doesn't retype it on every search) ───
function parseHome(user) { try { return user && user.home_json ? JSON.parse(user.home_json) : null; } catch (_) { return null; } }
const clip = (v, n) => (typeof v === 'string' || typeof v === 'number') ? String(v).trim().slice(0, n) : '';
router.get('/home', requireAuthLocal, (req, res) => res.json({ home: parseHome(req.user) }));
router.put('/home', requireAuthLocal, (req, res) => {
  const b = req.body || {};
  const home = { city: clip(b.city, 200), neighborhood: clip(b.neighborhood, 200), zip: clip(b.zip, 20), country: clip(b.country, 100), label: clip(b.label, 200) };
  const lat = parseFloat(b.lat), lng = parseFloat(b.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) { home.lat = lat; home.lng = lng; }
  if (!home.city && !home.zip && !home.neighborhood && home.lat === undefined) return res.status(400).json({ error: 'Enter a location (or drop a pin) first.' });
  require('../db').db.prepare('UPDATE users SET home_json = ? WHERE id = ?').run(JSON.stringify(home), req.user.id);
  res.json({ success: true, home });
});
router.delete('/home', requireAuthLocal, (req, res) => {
  require('../db').db.prepare('UPDATE users SET home_json = NULL WHERE id = ?').run(req.user.id);
  res.json({ success: true });
});

router.get('/me', async (req, res) => {
  const userId = req.session && req.session.userId;
  const user = userId && q.getUserById.get(userId);
  if (!user) return res.json({ user: null });
  await refreshPlan(user);
  const subscription = q.getSubscriptionByUserId.get(user.id);
  res.json({ user: publicUser(user), subscription, home: parseHome(user) });
});

module.exports = router;
