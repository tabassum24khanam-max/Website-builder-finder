require('dotenv').config();

const express = require('express');
const session = require('express-session');
const { WebSocketServer } = require('ws');
const { createServer } = require('http');
const path = require('path');
const { v4: uuid } = require('uuid');
const cookie = require('cookie');
const cookieSignature = require('cookie-signature');

const { q, db, dataDir, previouslySeenNames, sweepStaleSearches } = require('./db');
const { getTier, searchStyle } = require('./db/tiers');
const SqliteSessionStore = require('./db/session-store');
const authRouter = require('./routes/auth');
const billingRouter = require('./routes/billing');
const { paymentState, refreshPlan } = require('./lib/subscription-state');
const ownerRouter = require('./routes/owner');
const { requireAuth, isOwnerEmail, ownerEmail } = require('./middleware/auth');
const { aiConfigured } = require('./agent/ai-client');
const { runSearch, stopSearch } = require('./agent');
const { sendMail, mailConfigured, checkMail, escapeHtml, MAIL_USER } = require('./lib/mailer');
const { drawCell } = require('./lib/pdf-text');
const { rateLimit, windowCounter, clientIp } = require('./lib/rate-limit');

// Safety net: this app has Express 4 route handlers doing `async (req, res) =>
// {...}` with no try/catch in several places, and Express 4 does not forward
// a rejected handler promise anywhere — by default Node treats that as an
// unhandled rejection and crashes the ENTIRE process (every connected user,
// every in-flight search), not just the one bad request. Specific instances
// found so far are fixed at the source (see routes/auth.js), but this is a
// deliberate backstop for anything not yet found: an unhandled rejection
// almost always means one request failed in isolation, so log it and keep
// serving everyone else. An uncaughtException is different — Node's own docs
// say the process may be in a corrupted state afterward — so that one still
// exits (Railway's restartPolicyType=on_failure brings it back up cleanly)
// rather than limping on unpredictably.
process.on('unhandledRejection', (reason) => {
  console.error('⚠️  Unhandled promise rejection (server stayed up; one request likely failed):', reason);
});
process.on('uncaughtException', (err) => {
  // A connection to some website or visitor broke when nobody was listening for it any more.
  // Nothing of ours is damaged by that, so it must not end everybody's searches.
  if (err && err.syscall && ['ECONNRESET', 'EPIPE', 'ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH'].includes(err.code)) {
    console.error('⚠️  A connection broke off (server stayed up):', err.code, err.syscall);
    return;
  }
  console.error('🔥 Uncaught exception — exiting for a clean restart:', err);
  process.exit(1);
});

const app = express();
const server = createServer(app);
// The socket only ever SENDS to the browser — never read anything big from it.
const wss = new WebSocketServer({ server, maxPayload: 1024 });

const PORT = process.env.PORT || 3000;
// Never fall back to a hardcoded, publicly-readable secret — anyone who can
// read this repo could forge a login cookie. If SESSION_SECRET isn't set, a
// random one is generated ONCE and persisted next to the database (so it
// survives redeploys when the volume is mounted, and sessions stay valid).
function loadSessionSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16) return process.env.SESSION_SECRET;
  const fs = require('fs');
  const file = path.join(dataDir, '.session-secret');
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  } catch (_) {}
  const generated = require('crypto').randomBytes(32).toString('hex');
  try { fs.writeFileSync(file, generated, { mode: 0o600 }); } catch (e) { console.error('Could not persist session secret:', e.message); }
  return generated;
}
const SESSION_SECRET = loadSessionSecret();
const SESSION_COOKIE_NAME = 'lh_sid';

// Railway terminates TLS at its edge proxy, so without this Express sees the
// hop as plain HTTP, `req.secure` stays false, and session cookies marked
// `secure` are silently never set — i.e. nobody can stay logged in.
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
  if (process.env.NODE_ENV === 'production') res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});

const sessionStore = new SqliteSessionStore();

// Private Claude connection. Before the general body parser: it checks the
// token first, and sample websites need a larger limit.
app.use('/mcp', require('./routes/mcp')((data, userId) => broadcast(data, userId)));
app.use(express.json({
  limit: '200kb',
  // PayPal signs the exact bytes it sent, so its messages are kept as they came.
  verify: (req, res, buf) => { if (req.originalUrl.startsWith('/api/billing/webhook')) req.rawBody = buf; },
}));
const ownerExempt = (r) => (r.user && !isOwnerEmail(r.user.email) ? r.user.id : null);
const searchLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 40, keyFn: ownerExempt, message: 'You are searching very fast — please wait a little before starting another search.' });
// A lookup can cost a search credit. New free accounts are free to make, so
// those share a limit per network; paying customers have their own.
const locateLimits = [[120, r => (isFreeUser(r.user) ? null : r.user.id)], [40, r => (isFreeUser(r.user) ? clientIp(r) : null)]]
  .map(([max, keyFn]) => rateLimit({ windowMs: 60 * 60 * 1000, max, keyFn, message: 'Too many location lookups. Try again later.' }));
const contactLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 5, message: 'Too many messages. Please try again later.' });
app.use(session({
  store: sessionStore,
  name: SESSION_COOKIE_NAME,
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true, // counts from the last visit, so nobody who uses the app is logged out (a guest would lose their leads)
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  },
}));
const { renderPage } = require('./lib/legal');
for (const key of ['terms', 'privacy', 'refunds']) {
  app.get('/' + key, (req, res) => res.type('html').send(renderPage(key)));
}
app.use('/api/auth', authRouter);
app.use('/api/billing', billingRouter);
app.use('/api/owner', ownerRouter);
app.use('/api/outreach', require('./routes/outreach'));
app.use(require('./routes/oauth').router);
app.use('/s', require('./routes/samples'));
// The page carries the version it was built from, so it can tell when the live
// app has moved on (the tick at the top of the owner's screen).
const INDEX_HTML = require('fs').readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');
const BUILD = (/^[0-9a-f]{7,40}$/i.test(process.env.RAILWAY_GIT_COMMIT_SHA || '') ? process.env.RAILWAY_GIT_COMMIT_SHA : require('crypto').createHash('sha256').update(INDEX_HTML).digest('hex')).slice(0, 7);
const PAGE = INDEX_HTML.replace('__BUILD__', BUILD);
app.get(['/', '/index.html'], (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(PAGE));
app.get('/api/version', (req, res) => res.set('Cache-Control', 'no-store').json({ version: BUILD }));
app.use(express.static(path.join(__dirname, 'public')));

// ─── WebSocket broadcast helpers ────────────────────────────────────────────
// Every ws connection is tagged with the userId of whoever's session cookie
// it arrived with (decoded by hand — same signing scheme express-session
// itself uses — since the WS upgrade never goes through Express middleware).
// broadcast() REQUIRES a userId and only delivers to that user's own sockets:
// without this, every visitor's search log and leads were being sent to
// every other connected browser, guest or not.

const clients = new Set();

function sessionFromCookieHeader(cookieHeader, cb) {
  if (!cookieHeader) return cb(null, null);
  let raw;
  try { raw = cookie.parse(cookieHeader)[SESSION_COOKIE_NAME]; } catch (_) { return cb(null, null); }
  if (!raw || raw.substr(0, 2) !== 's:') return cb(null, null);
  const sid = cookieSignature.unsign(raw.slice(2), SESSION_SECRET);
  if (!sid) return cb(null, null);
  sessionStore.get(sid, (err, sessionData) => {
    if (err || !sessionData) return cb(null, null);
    cb(sessionData.userId || null, sid);
  });
}

// Is this socket's login session still alive? (store.get calls back
// synchronously.) Logout, "sign out everywhere" after a password reset, an
// expired session or a deleted account all end the live feed — it used to keep
// streaming to a socket opened before the session ended.
function socketStillAuthed(ws) {
  if (!ws.userId || !ws.sid) return false;
  let ok = false;
  sessionStore.get(ws.sid, (err, d) => { ok = !err && !!d && d.userId === ws.userId; });
  return ok;
}

wss.on('connection', (ws, request) => {
  // Browsers always send Origin; reject cross-site pages opening our socket.
  const origin = request.headers.origin;
  if (origin) {
    let host = null; try { host = new URL(origin).host; } catch (_) {}
    if (host !== request.headers.host) { ws.close(1008, 'bad origin'); return; }
  }
  clients.add(ws);
  ws.userId = null;
  ws.sid = null;
  sessionFromCookieHeader(request.headers.cookie, (userId, sid) => {
    if (!userId) { ws.close(1008, 'not logged in'); clients.delete(ws); return; } // nothing to stream to an anonymous socket
    ws.userId = userId; ws.sid = sid;
    // One person has a few tabs and devices, not hundreds: the oldest connection makes way.
    const mine = [...clients].filter(c => c.userId === userId);
    for (const old of mine.slice(0, Math.max(0, mine.length - 10))) { clients.delete(old); old.close(1013, 'too many connections'); }
  });
  ws.on('close', () => clients.delete(ws));
  ws.on('error', () => clients.delete(ws));
  ws.on('message', () => {}); // we never act on incoming frames
  // Send current search status on connect
  ws.send(JSON.stringify({ type: 'connected' }));
});

function broadcast(data, userId) {
  if (!userId) return; // fail closed — never fall back to a global send
  const msg = JSON.stringify(data);
  for (const ws of clients) {
    if (ws.readyState !== 1 || ws.userId !== userId) continue;
    if (!socketStillAuthed(ws)) { try { ws.close(1008, 'session ended'); } catch (_) {} clients.delete(ws); continue; }
    try { ws.send(msg); } catch (_) {}
  }
}

// ─── Client config (Google Maps browser key — referrer-restricted, safe to expose) ──

app.get('/api/config', (req, res) => {
  res.json({
    googleMapsKey: process.env.GOOGLE_MAPS_API_KEY || '',
    // PayPal's Client ID is meant to be public — it's how their JS SDK
    // identifies which account to bill into, not a credential on its own.
    paypalClientId: process.env.PAYPAL_CLIENT_ID || '',
    businessName: process.env.BUSINESS_NAME || 'LeadHunter AI',
    supportEmail: process.env.SUPPORT_EMAIL || 'azk40772@gmail.com',
    ...paymentState(), // paymentsOpen: customers can buy. paymentsTest: PayPal sandbox, owner only.
    paypalPlans: {
      starter: process.env.PAYPAL_PLAN_ID_STARTER || '',
      pro: process.env.PAYPAL_PLAN_ID_PRO || '',
    },
  });
});

// Deploy healthcheck (railway.toml). Must stay PUBLIC — it used to point at
// /api/stats, which broke the deploy the moment that route required a login.
app.get('/api/health', (req, res) => {
  db.prepare('SELECT 1').get(); // throws -> 500: an app without its database is not healthy
  res.json({ ok: true });
});

// Resolve a pasted Google Maps link / Plus Code / lat,lng / address → coordinates
// the search starts from.
app.get('/api/resolve-location', requireAuth, locateLimits, async (req, res) => {
  try {
    const { resolveLocation } = require('./agent/locate');
    // An address OpenStreetMap does not know costs a search credit: it counts like a search does.
    const meter = require('./agent/meter'), limit = isOwner(req.user) ? null : checkQuota(req.user).tier.costSteps;
    const ctx = meter.createContext({
      onSpend: usd => q.addSearchCost.run({ user_id: req.user.id, usd }),
      spent: () => (q.getSearchCost.get(req.user.id) || {}).usd || 0, stop: limit ? limit.ai : Infinity,
    });
    const r = await meter.runWith(ctx, () => resolveLocation({ q: req.query.q, city: req.query.city, country: req.query.country }));
    if (!r) return res.status(404).json({ error: 'Could not read a location from that link or code.' });
    // Reverse-geocode the point so the UI can fill City/Street/Zip to match the
    // pin — otherwise the form fields stay stale and (worse) the search queries
    // get built from the wrong area text.
    try {
      const { reverseGeocode } = require('./agent/osm');
      const rev = await reverseGeocode(r.lat, r.lng);
      if (rev) Object.assign(r, { city: rev.city || null, neighborhood: rev.neighborhood || null, zip: rev.zip || null, country: rev.country || null });
    } catch {}
    res.json(r);
  } catch (e) {
    console.error('Location lookup failed:', e.message);
    res.status(500).json({ error: 'Could not look that location up. Please try again.' });
  }
});

// ─── Searches ────────────────────────────────────────────────────────────────

// What a search cost, from its saved columns (see agent/meter.js for the live one).
function costOfSearch(s) {
  return require('./agent/meter').costOf({
    serperRequests: s.serper_requests || 0, serperCredits: s.serper_credits || 0, freeSearches: s.free_searches || 0,
    aiRequests: s.ai_requests || 0, aiTokens: s.ai_tokens || 0, cacheHits: s.cache_hits || 0, skippedFree: s.skipped_free || 0,
    memoryHits: s.memory_hits || 0, savedCredits: s.saved_credits || 0,
  });
}

// What a search cost to run is the owner's business; customers never receive it.
const COST_COLUMNS = ['serper_requests', 'serper_credits', 'free_searches', 'ai_requests', 'ai_tokens', 'cache_hits', 'skipped_free', 'memory_hits', 'saved_credits'];
function withCost(s, user) {
  if (isOwner(user)) return { ...s, cost: costOfSearch(s) };
  const out = { ...s };
  for (const c of COST_COLUMNS) delete out[c];
  return out;
}

app.get('/api/searches', requireAuth, (req, res) => {
  res.json(q.listSearchesByUser.all(req.user.id).map(s => withCost(s, req.user)));
});

app.get('/api/searches/:id', requireAuth, (req, res) => {
  const search = q.getSearch.get(req.params.id);
  if (!search || search.user_id !== req.user.id) return res.status(404).json({ error: 'Not found' });
  const leads = q.getLeadsBySearch.all(req.params.id);
  res.json({ ...withCost(search, req.user), leads });
});

const runs = new Map(); // the searches going on right now: id -> a promise that ends when they do
app.delete('/api/searches/:id', requireAuth, async (req, res) => {
  const search = q.getSearch.get(req.params.id);
  if (!search || search.user_id !== req.user.id) return res.status(404).json({ error: 'Not found' });
  // A search that is still running is stopped first: it would go on spending search credits for nobody.
  if (stopSearch(search.id)) await Promise.race([runs.get(search.id), new Promise(r => setTimeout(r, 4000).unref())]);
  if (isFreeUser(req.user)) q.keepFreeCount.run(search.id);
  q.deleteSearch.run(search.id);
  res.json({ success: true });
});

// Check if user is the owner (unlimited everything)
function isOwner(user) {
  return !!user && isOwnerEmail(user.email);
}
function isFreeUser(user) {
  return !isOwner(user) && getTier(q.getSubscriptionByUserId.get(user.id).tier).price === 0;
}

// Plan lookup + cap check before a search starts. Monthly rollovers (period
// end passed -> fresh quota, or cancelled plan -> back to Free) are handled in
// ONE place: the q.getSubscriptionByUserId wrapper in db/index.js.
// Free tier has no period — its cap is lifetime, not monthly.
function checkQuota(user) {
  const sub = q.getSubscriptionByUserId.get(user.id);
  const tier = getTier(sub.tier);
  const monthly = tier.monthlySearches != null;
  const used = monthly ? sub.searches_used : sub.searches_used_lifetime;
  const cap = monthly ? tier.monthlySearches : tier.lifetimeSearches;
  return { tier, used, cap, ok: cap == null || used < cap };
}

// Validate radius against tier limits
function validateRadius(radiusKm, tier) {
  const radius = parseInt(radiusKm);
  if (!tier.radiusOptions.includes(radius) || radius > tier.maxRadiusKm) {
    return { ok: false, error: `Max radius for your plan is ${tier.maxRadiusKm}km. Available: ${tier.radiusOptions.join(', ')}km.` };
  }
  return { ok: true };
}

// Validate lead count against tier limits
function validateCount(count, tier) {
  const n = parseInt(count);
  if (!tier.countOptions.includes(n) || n > tier.maxCount) {
    return { ok: false, error: `Max leads per search on your plan is ${tier.maxCount}. Available: ${tier.countOptions.join(', ')}.` };
  }
  return { ok: true };
}

// requireAuth (not optionalAuth): every visitor gets their guest session from
// POST /api/auth/guest first (rate limited). optionalAuth here let a script with
// no cookie mint a brand-new guest — with a fresh free quota — on EVERY request.
const setting = (name, def) => (/^\d+$/.test(process.env[name] || '') ? +process.env[name] : def);
const FREE_SEARCHES_PER_DAY = setting('FREE_SEARCHES_PER_DAY', 50);
const FREE_SEARCHES_PER_IP = setting('FREE_SEARCHES_PER_IP', 10); // a day, however many new guest accounts one visitor makes
const FREE_CREDITS_PER_DAY = setting('FREE_CREDITS_PER_DAY', 300); // all free visitors together: after that their searches use quick checks only
const MAX_RUNNING_SEARCHES = setting('MAX_RUNNING_SEARCHES', 12); // all customers together: this is one small server
const freeByIp = windowCounter(24 * 60 * 60 * 1000);
app.post('/api/searches', requireAuth, searchLimiter, (req, res, next) => { refreshPlan(req.user).then(() => next()); }, (req, res) => {
  const raw = req.body || {};
  // Coerce everything to bounded strings up front: an object/array in a text
  // field used to crash the handler with a 500 (after already charging AI usage).
  const str = (v, max) => ((typeof v === 'string' || typeof v === 'number') ? String(v).trim().slice(0, max) : '');
  const category = str(raw.category, 100);
  const location = str(raw.location, 200);
  const country = str(raw.country, 100);
  const zip = str(raw.zip, 20);
  const street = str(raw.street, 200);
  const { radius_km, radius, limit_count, count, lat, lng, no_website_only = true, ai_mode = false, exclude_names, skip_seen = false } = raw;
  // Search style: 'efficient' (cheaper: fewer lookups, reuse recent results), 'thorough' (everything, the original
  // behaviour) or, for the owner, 'free' (no credits at all: the free maps and what is remembered).
  const mode = raw.mode === 'free' ? (isOwner(req.user) ? 'free' : 'efficient') : raw.mode === 'efficient' ? 'efficient' : 'thorough';
  const fresh = raw.fresh === true; // "Fresh results": ignore remembered answers (costs more)
  const effectiveRadius = parseInt(radius_km || radius) || 5;
  const effectiveCount = parseInt(limit_count || count) || 6;

  const pin = parseFloat(lat) && parseFloat(lng) ? `${parseFloat(lat).toFixed(4)}, ${parseFloat(lng).toFixed(4)}` : ''; // enough on its own: the map may not know a name for that spot
  if (!category || !(location || zip || street || pin)) {
    return res.status(400).json({ error: 'Choose a kind of business and a place first.' });
  }

  const quota = checkQuota(req.user);
  const isOwnerUser = isOwner(req.user);

  // Owner bypass
  if (!isOwnerUser && !quota.ok) {
    return res.status(402).json({
      error: `You've used all ${quota.cap} searches on the ${quota.tier.label} plan.`,
      tier: quota.tier.label, used: quota.used, cap: quota.cap,
    });
  }

  // Free searches cost the owner real search credits, and anyone can open new
  // guest sessions, so all free accounts together share a daily ceiling.
  const free = !isOwnerUser && quota.tier.price === 0;
  if (free) {
    const owner = q.getUserByEmail.get(ownerEmail() || '');
    if (q.countFreeSearchesToday.get((owner && owner.id) || '').n >= FREE_SEARCHES_PER_DAY || freeByIp.count(clientIp(req)) >= FREE_SEARCHES_PER_IP) {
      return res.status(429).json({ error: 'All free searches for today are used. Please try again tomorrow. Your own free searches are still there.' });
    }
  }
  if (!isOwnerUser) {
    if (q.countRunningByUser.get(req.user.id).n >= (free ? 1 : 2)) {
      return res.status(409).json({ error: `You already have ${free ? 'a search' : 'two searches'} running. Wait for it to finish, or stop it, then start the next one.` });
    }
    if (q.countRunning.get().n >= MAX_RUNNING_SEARCHES) {
      return res.status(503).json({ error: 'Many people are searching right now. Please try again in a few minutes. This search was not counted.' });
    }
  }

  // Validate radius and lead count against tier limits (owner bypass)
  if (!isOwnerUser) {
    const radiusCheck = validateRadius(effectiveRadius, quota.tier);
    if (!radiusCheck.ok) {
      return res.status(400).json({ error: radiusCheck.error });
    }
    const countCheck = validateCount(effectiveCount, quota.tier);
    if (!countCheck.ok) {
      return res.status(400).json({ error: countCheck.error });
    }
  }

  // AI Deep Research: decide if it's allowed NOW, but only CHARGE for it once
  // every other check has passed (it used to be charged before validation, so a
  // rejected request still burned a customer's monthly AI search).
  const sub = q.getSubscriptionByUserId.get(req.user.id);
  let aiModeAllowed = false;
  if (ai_mode && mode !== 'free') {
    if (isOwnerUser) {
      aiModeAllowed = aiConfigured(); // owner has no cap, but needs an AI key to do anything different
    } else {
      const aiCap = quota.tier.aiSearchesPerMonth || 0;
      if (aiCap === 0) {
        return res.status(402).json({ error: 'AI Deep Research is not available on your plan. Upgrade to access it.' });
      }
      if (sub.ai_searches_used >= aiCap) {
        return res.status(402).json({ error: `You've used all ${aiCap} AI Deep Research searches this month. Untick it to run a normal search, or wait for your plan to renew.` });
      }
      if (!aiConfigured()) {
        return res.status(503).json({ error: 'AI Deep Research is temporarily unavailable. Untick it to run a normal search (no search was used).' });
      }
      aiModeAllowed = true;
    }
  }

  // Keep the structured location parts separate — the agent geocodes the most
  // specific combination (neighborhood/zip/city) for a precise center and a hard
  // distance filter, instead of stuffing everything into one ambiguous string.
  const city = (location || '').trim();
  const zipCode = (zip || '').trim();
  const neighborhood = (street || '').trim() || null;
  const cleanLocation = city || zipCode || neighborhood || pin; // for DB / display
  if (!category || !cleanLocation) {
    return res.status(400).json({ error: 'Choose a kind of business and a place first.' });
  }
  // No key required: without SERPER_API_KEY (or with a dead one) discovery
  // falls back to OpenStreetMap and enrichment to the free DDG/Bing search.

  // Detect if this is a "research" re-run (excludeNames provided means re-search with exclusions)
  const isResearch = Array.isArray(exclude_names) && exclude_names.length > 0;

  const searchId = uuid();
  q.insertSearch.run({
    id: searchId, category, location: cleanLocation, country,
    radius_km: effectiveRadius, limit_count: effectiveCount,
    user_id: req.user.id,
    lat: parseFloat(lat) || null, lng: parseFloat(lng) || null,
    zip: zipCode || null, street: neighborhood || null,
  });
  q.incrementSearchUsage.run(req.user.id);
  if (aiModeAllowed && !isOwnerUser) { q.incrementAIUsage.run(req.user.id); q.setSearchUsedAI.run(searchId); }
  if (free) freeByIp.add(clientIp(req));
  // Safety limit: a customer who has cost a good part of what they pay gets a cheaper style.
  const style = isOwnerUser ? { mode, saver: mode === 'free' }
    : free && q.countFreeCreditsToday.get((q.getUserByEmail.get(ownerEmail() || '') || {}).id || '').n >= FREE_CREDITS_PER_DAY ? { mode: 'efficient', saver: true }
      : searchStyle({ tier: quota.tier, spent: sub.period_cost, mode, ai: aiModeAllowed });
  q.setSearchMode.run({ id: searchId, mode: style.mode });
  const search = q.getSearch.get(searchId);

  // Attach extra fields the agent needs but aren't in the DB schema
  search.lat = parseFloat(lat) || null;
  search.lng = parseFloat(lng) || null;
  search.no_website_only = !!no_website_only;
  search.aiMode = aiModeAllowed;
  search.mode = style.mode;
  search.saver = style.saver;
  Object.assign(search, { stopAt: style.stop, mostAt: style.most }); // US dollars, see searchStyle
  search.fresh = fresh && !style.saver;
  search.excludeNames = Array.isArray(exclude_names) ? exclude_names.filter(n => typeof n === 'string' && n.trim()).slice(0, 500) : [];

  // "Find more": also skip every business this user's past searches (any day,
  // any session) already looked at for this category + area, so a repeat scan
  // surfaces genuinely different businesses. Free for the owner; a Starter/Pro
  // feature for customers. The search still costs one search from their plan.
  const skipSeen = { requested: !!skip_seen, applied: false, remembered: 0 };
  if (skip_seen) {
    const remembered = previouslySeenNames(req.user.id, category, city || cleanLocation, { noWebsiteOnly: !!no_website_only, lat: search.lat, lng: search.lng, radiusKm: effectiveRadius });
    skipSeen.remembered = remembered.length;
    if (isOwnerUser || quota.tier.findMore) {
      const merged = new Map();
      for (const n of [...search.excludeNames, ...remembered]) merged.set(String(n).toLowerCase(), n);
      search.excludeNames = [...merged.values()].slice(0, 1000);
      skipSeen.applied = true;
    }
  }
  search.neighborhood = neighborhood;
  search.city = city || null;
  search.zip = zipCode || null;

  res.json({ success: true, search, skipSeen });

  // Start agent in background. Bind broadcast to this request's user so
  // agent/index.js — which just calls broadcast(event) — never has to know
  // about users at all; every event it fires stays scoped to this caller.
  const userBroadcast = (data) => {
    if (!isOwnerUser) {
      if (data.type === 'search_cost') return;
      // Supplier names, credits and raw errors mean nothing to a customer.
      if (data.type === 'agent_log' && /serper|credit|openai|deepseek|api key/i.test(data.message || '')) return;
      if (data.type === 'search_error') data = { ...data, error: `${data.plain ? data.error : 'Something went wrong on our side. Please try again.'} This search was not counted.` };
    }
    broadcast(data, req.user.id);
  };
  userBroadcast({ type: 'search_started', search });
  if (style.saver && !isOwnerUser) userBroadcast({ type: 'agent_log', searchId, level: 'info', message: `💡 ${free ? 'Many people are trying the app today' : 'You have searched a lot this month'}, so this search uses quick checks only. Look a business up on Google before you write to it.` });
  else if (style.mode !== mode) userBroadcast({ type: 'agent_log', searchId, level: 'info', message: '💡 You have searched a lot this month, so this search runs in the Efficient style.' });
  // A search that fails on OUR side (crash, every data source down), or finds
  // nothing at all, must not cost the customer one of their searches. runSearch
  // reports failures by setting status 'error' rather than throwing, so check
  // afterwards.
  const refundIfFailed = (run) => {
    const done = q.getSearch.get(searchId);
    if (done && (done.status === 'error' || (done.status === 'done' && !done.leads_found))) {
      q.refundSearchUsage.run(req.user.id);
      if (aiModeAllowed && !isOwnerUser) q.refundAIUsage.run(req.user.id);
    } else if (run && run.aiFailed) { // no key, no money on it, or no answer: the results came without the AI check
      if (!isOwnerUser) q.refundAIUsage.run(req.user.id);
      userBroadcast({ type: 'agent_log', searchId, level: 'warn', message: '⚠️ The AI did not answer, so these results are not AI-checked. This AI search was not counted.' });
    }
  };
  runs.set(searchId, runSearch(search, userBroadcast).then(refundIfFailed).catch(err => {
    q.updateSearchStatus.run({ id: searchId, status: 'error', leads_found: 0 });
    refundIfFailed();
    userBroadcast({ type: 'search_error', searchId, error: err.message });
  }).finally(() => runs.delete(searchId)));
});

app.post('/api/searches/:id/stop', requireAuth, (req, res) => {
  const search = q.getSearch.get(req.params.id);
  if (!search || search.user_id !== req.user.id) return res.status(404).json({ error: 'Not found' });
  const wasRunning = stopSearch(req.params.id); // flips the flag AND aborts in-flight Serper/AI requests
  // Marked 'running' in the database but not running in this process (e.g. the
  // server restarted): there is nothing to wait for — end it now.
  if (!wasRunning && search.status === 'running') {
    q.updateSearchStatus.run({ id: search.id, status: 'stopped', leads_found: q.getLeadsBySearch.all(search.id).length });
    broadcast({ type: 'search_stopped', searchId: search.id, total: q.getLeadsBySearch.all(search.id).length }, req.user.id);
  }
  res.json({ success: true, status: q.getSearch.get(search.id).status });
});

// ─── Leads ───────────────────────────────────────────────────────────────────

// A lead has no owner column of its own — ownership is via its search.
function leadBelongsToUser(lead, userId) {
  if (!lead) return false;
  const search = q.getSearch.get(lead.search_id);
  return !!search && search.user_id === userId;
}

app.get('/api/leads', requireAuth, (req, res) => {
  res.json(q.listLeadsByUser.all(req.user.id));
});

app.get('/api/leads/:id', requireAuth, (req, res) => {
  const lead = q.getLead.get(req.params.id);
  if (!leadBelongsToUser(lead, req.user.id)) return res.status(404).json({ error: 'Not found' });
  res.json(lead);
});

const LEAD_STATUSES = ['new', 'contacted', 'replied', 'converted', 'skipped', 'rejected'];
app.put('/api/leads/:id', requireAuth, (req, res) => {
  const lead = q.getLead.get(req.params.id);
  if (!leadBelongsToUser(lead, req.user.id)) return res.status(404).json({ error: 'Not found' });
  const b = req.body || {};
  if (b.status != null && !LEAD_STATUSES.includes(b.status)) return res.status(400).json({ error: 'Unknown status.' });
  const text = (v, old) => (typeof v === 'string' ? v.slice(0, 5000) : old);
  q.updateLead.run({
    id: req.params.id,
    status: b.status || lead.status,
    notes: text(b.notes, lead.notes),
    outreach_message: text(b.outreach_message ?? b.outreachMessage, lead.outreach_message), // older clients sent camelCase
  });
  broadcast({ type: 'lead_updated', lead: q.getLead.get(req.params.id) }, req.user.id);
  res.json({ success: true });
});

app.delete('/api/leads/:id', requireAuth, (req, res) => {
  const lead = q.getLead.get(req.params.id);
  if (!leadBelongsToUser(lead, req.user.id)) return res.status(404).json({ error: 'Not found' });
  q.deleteLead.run(req.params.id);
  res.json({ success: true });
});

// ─── Stats ───────────────────────────────────────────────────────────────────

app.get('/api/stats', requireAuth, (req, res) => {
  res.json(q.statsByUser.get(req.user.id));
});

// ─── Exports ─────────────────────────────────────────────────────────────────

// "25 Dec 2026, 22:19" by the customer's own clock (the page sends its time zone),
// or in UTC and labelled so. The database keeps UTC.
function localTime(t, tz) {
  const d = t instanceof Date ? t : new Date(String(t).replace(' ', 'T') + 'Z');
  if (isNaN(d)) return '';
  const show = timeZone => d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone });
  try { return show(String(tz)); } catch (_) { return show('UTC') + ' UTC'; }
}

app.get('/api/export/:searchId/excel', requireAuth, async (req, res) => {
  let leads;
  if (req.params.searchId === 'all') {
    leads = q.listLeadsByUser.all(req.user.id);
  } else {
    const search = q.getSearch.get(req.params.searchId);
    if (!search || search.user_id !== req.user.id) return res.status(404).json({ error: 'Not found' });
    leads = q.getLeadsBySearch.all(req.params.searchId);
  }

  const ExcelJS = require('exceljs'); // big libraries are loaded when somebody needs them: a small server has no room for all of them at once
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Leads');

  ws.columns = [
    { header: 'Business Name', key: 'name', width: 28 },
    { header: 'Category', key: 'category', width: 16 },
    { header: 'City', key: 'city', width: 16 },
    { header: 'Address', key: 'address', width: 30 },
    { header: 'Phone', key: 'phone', width: 18 },
    { header: 'Owner Phone', key: 'owner_phone', width: 18 },
    { header: 'Website', key: 'website', width: 30 },
    { header: 'Website Status', key: 'website_status', width: 16 },
    { header: 'May Be Their Website (look first)', key: 'possible_website', width: 32 },
    { header: 'Rating', key: 'rating', width: 8 },
    { header: 'Reviews', key: 'review_count', width: 10 },
    { header: 'Score', key: 'ai_score', width: 10 },
    { header: 'Marketing Score', key: 'marketing_score', width: 16 },
    { header: 'Why', key: 'ai_reasoning', width: 40 },
    { header: 'Email', key: 'email', width: 28 },
    { header: 'Instagram', key: 'instagram_handle', width: 20 },
    { header: 'IG Followers', key: 'instagram_followers', width: 14 },
    { header: 'IG Posts/Month', key: 'instagram_posts_per_month', width: 14 },
    { header: 'IG Last Post', key: 'instagram_last_post', width: 14 },
    { header: 'TikTok', key: 'tiktok_handle', width: 20 },
    { header: 'TikTok URL', key: 'tiktok_url', width: 32 },
    { header: 'Facebook', key: 'facebook_url', width: 36 },
    { header: 'LinkedIn', key: 'linkedin_company_url', width: 36 },
    { header: 'Owner', key: 'linkedin_owner_name', width: 20 },
    { header: 'Owner LinkedIn', key: 'linkedin_owner_url', width: 36 },
    { header: 'Outreach Message', key: 'outreach_message', width: 50 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Notes', key: 'notes', width: 30 },
    { header: 'Found On', key: 'scraped_at', width: 20 },
  ].filter(c => !/^(possible_website|owner_phone|tiktok|facebook|linkedin|instagram_(followers|posts|last))/.test(c.key) || leads.some(l => l[c.key])); // these are often empty from top to bottom

  // Header style
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1a1f2e' } };
  ws.getRow(1).height = 20;

  for (const lead of leads) {
    const row = ws.addRow({ ...lead, scraped_at: localTime(lead.scraped_at, req.query.tz) });
    // Color code by score
    const score = lead.ai_score || 0;
    const fill = score >= 8 ? '22c55e' : score >= 6 ? 'f0a500' : 'ef4444';
    row.getCell('ai_score').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + fill } };
    row.getCell('ai_score').font = { bold: true, color: { argb: 'FF000000' } };
  }

  ws.autoFilter = { from: 'A1', to: ws.columns[ws.columns.length - 1].letter + '1' };

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename=leads-${req.params.searchId}-${Date.now()}.xlsx`);
  await wb.xlsx.write(res);
  res.end();
});

app.get('/api/export/:searchId/pdf', requireAuth, async (req, res) => {
  let leads;
  if (req.params.searchId === 'all') {
    leads = q.listLeadsByUser.all(req.user.id);
  } else {
    const search = q.getSearch.get(req.params.searchId);
    if (!search || search.user_id !== req.user.id) return res.status(404).json({ error: 'Not found' });
    leads = q.getLeadsBySearch.all(req.params.searchId);
  }

  const PDFDocument = require('pdfkit');
  const doc = new PDFDocument({ margin: 40, size: 'A4', layout: 'landscape' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename=leads-${Date.now()}.pdf`);
  doc.pipe(res);

  doc.fontSize(18).fillColor('#f0a500').text('LeadHunter AI — Lead Report', { align: 'center' });
  doc.fontSize(10).fillColor('#888').text(`Generated: ${localTime(new Date(), req.query.tz)} | Total leads: ${leads.length}`, { align: 'center' });
  doc.moveDown();

  const cols = ['Name', 'Phone', 'Score', 'Website', 'Email', 'Online', 'Status'];
  const widths = [160, 100, 45, 70, 140, 175, 70];
  let x = 40;
  let y = doc.y;

  // Header row
  doc.fillColor('#1a1f2e').rect(40, y, 760, 18).fill();
  doc.fillColor('#ffffff').fontSize(8);
  cols.forEach((col, i) => {
    doc.text(col, x, y + 4, { width: widths[i], lineBreak: false });
    x += widths[i];
  });
  y += 20;

  // Data rows
  let done = 0;
  doc.fontSize(7);
  for (const lead of leads) {
    if (y > 530) { doc.addPage({ layout: 'landscape' }); y = 40; }
    const rowColor = (lead.ai_score || 0) >= 7 ? '#0f2318' : '#1a1f2e';
    doc.fillColor(rowColor).rect(40, y, 760, 16).fill();
    doc.fillColor('#e2e8f0');
    x = 40;
    const vals = [
      lead.name, lead.phone || '—', `${lead.ai_score || 0}/10`,
      !lead.website && lead.possible_website ? 'maybe, look first' : lead.website_status || 'none', lead.email || '—',
      [lead.instagram_handle && `@${lead.instagram_handle}`, lead.tiktok_handle && `TikTok @${lead.tiktok_handle}`, lead.facebook_url && 'Facebook'].filter(Boolean).join(' / ') || '—', lead.status || 'new',
    ];
    vals.forEach((val, i) => {
      drawCell(doc, val, x + 2, y + 3, widths[i] - 6);
      x += widths[i];
    });
    y += 17;
    if (++done % 50 === 0) await new Promise(setImmediate); // a big list must not hold up everyone else
  }

  doc.end();
});

// ─── Contact Form & Email ────────────────────────────────────────────────────

// Serper key pool -> owner email when down to the last healthy account (or
// none at all) — otherwise this silently degrades to OpenStreetMap and the
// owner would only find out when a customer complains about lead quality.
if (ownerEmail()) {
  require('./agent/serper-pool').events.on('low-keys', ({ healthyCount, total, reason }) => {
    const subject = healthyCount === 0
      ? '🚨 LeadHunter: ALL Serper keys are dead — discovery has degraded to OpenStreetMap'
      : `⚠️ LeadHunter: down to your last healthy Serper key (${healthyCount}/${total})`;
    sendMail({
      to: ownerEmail(),
      subject,
      text: `${healthyCount} of ${total} Serper accounts still have credit.\n\nMost recent failure: ${reason}\n\nAdd another SERPER_API_KEY_N in Railway when you can — check the Owner dashboard for which accounts are dead.`,
    }).then(r => { if (!r.ok) console.error('Low-key alert email failed:', r.error); });
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

app.post('/api/contact', contactLimiter, (req, res) => {
  const { email, name, message } = req.body || {};

  if (!email || !message) {
    return res.status(400).json({ error: 'Email and message are required.' });
  }
  const cleanEmail = String(email).trim().toLowerCase().slice(0, 200);
  if (!EMAIL_RE.test(cleanEmail)) return res.status(400).json({ error: 'Enter a valid email address so we can reply.' });

  const contactId = uuid();
  const cleanName = String(name || 'Anonymous').trim().slice(0, 100);
  const cleanMessage = String(message).trim().slice(0, 5000);
  if (!cleanMessage) return res.status(400).json({ error: 'Email and message are required.' });

  try {
    q.insertContact.run({ id: contactId, email: cleanEmail, name: cleanName, message: cleanMessage });
  } catch (e) {
    return res.status(500).json({ error: 'Could not save your message. Please try again.' });
  }

  // The message is always safe in the database (and shown in the Owner
  // dashboard). The email is a best-effort heads-up; everything user-supplied
  // is HTML-escaped so a message can't inject markup/links into your inbox.
  if (mailConfigured()) {
    sendMail({
      to: process.env.SUPPORT_EMAIL || MAIL_USER,
      replyTo: cleanEmail,
      subject: `LeadHunter Help: ${cleanName}`.replace(/[\r\n]+/g, ' '),
      text: `From: ${cleanName} <${cleanEmail}>\n\n${cleanMessage}`,
      html: `<p><strong>From:</strong> ${escapeHtml(cleanName)} &lt;${escapeHtml(cleanEmail)}&gt;</p><p>${escapeHtml(cleanMessage).replace(/\n/g, '<br>')}</p>`,
    }).then(r => {
      if (r.ok) q.updateContactSent.run({ id: contactId });
      else console.error('Contact email failed:', r.error);
    });
  }

  res.json({ success: true, message: "We'll get back to you soon!" });
});

// ─── Owner bootstrap ─────────────────────────────────────────────────────────
// Guarantees the owner can always get in. If OWNER_EMAIL and OWNER_PASSWORD
// are set, the owner account is created (or its password re-synced) on every
// boot. That doubles as the emergency recovery path: forgot the owner
// password? Change OWNER_PASSWORD in Railway Variables and redeploy.
function bootstrapOwner() {
  const email = ownerEmail();
  const password = process.env.OWNER_PASSWORD;
  if (!email) { console.log('  ⚠️  OWNER_EMAIL not set — there will be no owner/admin access.\n'); return; }
  if (!password) {
    console.log(`  ⚠️  OWNER_PASSWORD not set — the owner account (${email}) is NOT auto-created. Set OWNER_PASSWORD in Railway Variables.\n`);
    return;
  }
  if (password.length < 10) { console.log('  ⚠️  OWNER_PASSWORD must be at least 10 characters — skipped.\n'); return; }
  const bcrypt = require('bcryptjs');
  const fs = require('fs');
  const crypto = require('crypto');
  // Remember which OWNER_PASSWORD value was last applied. The password is only
  // re-applied when you CHANGE the variable — so a password you later set via
  // "Forgot password" isn't silently overwritten by the old env value on the
  // next deploy, but changing OWNER_PASSWORD in Railway still always works as
  // the emergency recovery path.
  const fpFile = path.join(dataDir, '.owner-pw-fingerprint');
  const fingerprint = crypto.createHash('sha256').update(email + '\n' + password).digest('hex');
  let applied = '';
  try { applied = fs.readFileSync(fpFile, 'utf8').trim(); } catch (_) {}

  const existing = q.getUserByEmail.get(email);
  if (!existing) {
    const id = uuid();
    q.insertUser.run({ id, email, password_hash: bcrypt.hashSync(password, 12) });
    q.insertSubscription.run({ id: uuid(), user_id: id, tier: 'free', status: 'active' });
    console.log(`  ✅ Owner account created: ${email}\n`);
  } else if (applied !== fingerprint) {
    q.updateUserCredentials.run({ id: existing.id, email, password_hash: bcrypt.hashSync(password, 12) });
    q.deleteSessionsForUser.run(`%"userId":"${existing.id}"%`);
    require('./lib/oauth-store').dropAllGrants(existing.id);
    console.log(`  ✅ Owner password applied from OWNER_PASSWORD: ${email}\n`);
  }
  try { fs.writeFileSync(fpFile, fingerprint, { mode: 0o600 }); } catch (e) { console.error('Could not save owner fingerprint:', e.message); }
}

// Unknown API address, broken JSON or an unexpected error: always a short JSON
// answer, never an HTML page or a stack trace.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((req, res) => res.status(404).type('html').send(renderPage('missing')));
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error('Request failed:', req.method, req.path, err);
  res.status(status).json({ error: status === 500 ? 'Something went wrong. Please try again.' : 'That request could not be read.' });
});

// ─── Start ────────────────────────────────────────────────────────────────────

server.listen(PORT, () => {
  try { const swept = sweepStaleSearches(); if (swept) console.log(`  ℹ️  ${swept} search(es) interrupted by the last restart were marked failed and refunded.\n`); } catch (e) { console.error('Stale-search sweep failed:', e.message); }
  try { bootstrapOwner(); } catch (e) { console.error('Owner bootstrap failed:', e.message); }
  if (mailConfigured()) checkMail().then(m => console.log(m.ok ? '  ✅ Email is working\n' : `  ⚠️  Email is NOT working: ${m.error}\n`));
  console.log('\n  ╔══════════════════════════════════════════╗');
  console.log('  ║   ⚡ LeadHunter AI v2  —  RUNNING        ║');
  console.log(`  ║   Open: http://localhost:${PORT}            ║`);
  console.log('  ╚══════════════════════════════════════════╝\n');
  const ai = require('./agent/ai-client').getAI();
  if (!ai) {
    console.log('  ⚠️  No AI key set (DEEPSEEK_API_KEY or OPENAI_API_KEY) — AI phone hunting and AI deep search are off.\n');
  } else {
    console.log(`  ✅ AI provider: ${ai.provider} (model: ${ai.model})\n`);
  }
  const serperKeys = require('./agent/serper-pool').loadKeys();
  if (serperKeys.length > 1) {
    console.log(`  ✅ Serper account pool: ${serperKeys.length} keys (auto-rotates on credit exhaustion)\n`);
  } else if (serperKeys.length === 1) {
    console.log('  ℹ️  Serper: 1 key set — add SERPER_API_KEY_2, _3, ... for automatic fallback accounts.\n');
  } else {
    console.log('  ⚠️  No SERPER_API_KEY set — discovery falls back to OpenStreetMap (lower quality).\n');
  }
});

// Every deploy stops the old version with SIGTERM. Give customers whose search
// is cut off their search back, and close the database properly.
process.once('SIGTERM', () => {
  try { sweepStaleSearches(); db.close(); } catch (e) { console.error('Shutdown:', e.message); }
  process.exit(0);
});

module.exports = { app, server, broadcast };
