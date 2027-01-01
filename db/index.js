const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dataDir = process.env.DATA_DIR || '.';
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'leadhunter.db'));
db.pragma('journal_mode = WAL');
db.pragma('journal_size_limit = 16000000'); // the file with the latest changes shrinks again after a big one
db.pragma('foreign_keys = ON');

// Base schema MUST be created before the migrations below run — on a brand
// new database (e.g. a freshly mounted Railway volume) these ALTER TABLEs
// would otherwise silently no-op against tables that don't exist yet, and
// the CREATE INDEX statements further down would then crash the process on
// every boot (indexing a column that never got added).
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at    DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS subscriptions (
    id                     TEXT PRIMARY KEY,
    user_id                TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    tier                   TEXT NOT NULL DEFAULT 'free',
    status                 TEXT NOT NULL DEFAULT 'active',
    paypal_subscription_id TEXT,
    period_start           DATETIME,
    period_end             DATETIME,
    searches_used          INTEGER NOT NULL DEFAULT 0,
    searches_used_lifetime INTEGER NOT NULL DEFAULT 0,
    created_at             DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at             DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Every business a user's searches have looked at (saved as a lead OR skipped:
  -- chains, ones with a real website...). "Find more" excludes these so a new
  -- scan of the same area surfaces businesses the previous scans never showed.
  CREATE TABLE IF NOT EXISTS seen_businesses (
    user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_key  TEXT NOT NULL,
    city_key      TEXT NOT NULL,
    name_key      TEXT NOT NULL,
    name          TEXT NOT NULL,
    lat           REAL,
    lng           REAL,
    had_website   INTEGER NOT NULL DEFAULT 0,  -- skipped only because it already has a website
    seen_at       DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, category_key, city_key, name_key)
  );

  -- One row per AI (DeepSeek/OpenAI) request, so the owner can see exactly
  -- what spends the AI budget, when, and how much — without Railway logs.
  CREATE TABLE IF NOT EXISTS ai_usage (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    at                INTEGER NOT NULL,          -- ms since epoch
    feature           TEXT NOT NULL,             -- phone-hunt | deep-research | query-variants | other
    provider          TEXT,
    model             TEXT,
    prompt_tokens     INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    ok                INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS idx_ai_usage_at ON ai_usage(at);

  -- What the app already learned about a business (public web data: website,
  -- phone, Instagram/TikTok). Efficient searches reuse it for 30 days instead
  -- of paying for the same lookups again.
  -- Raw Serper replies, shared by all customers (public business data only).
  CREATE TABLE IF NOT EXISTS serper_cache (
    cache_key  TEXT PRIMARY KEY,
    path       TEXT NOT NULL,
    data       TEXT NOT NULL,
    fetched_at INTEGER NOT NULL,
    credits    REAL NOT NULL DEFAULT 1,
    hits       INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_serper_cache_at ON serper_cache(fetched_at);
  -- Geocoding / reverse geocoding / AI-worded query variants per area.
  CREATE TABLE IF NOT EXISTS area_cache (
    cache_key  TEXT PRIMARY KEY,
    data       TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS business_cache (
    cache_key  TEXT PRIMARY KEY,
    data       TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    sid     TEXT PRIMARY KEY,
    data    TEXT NOT NULL,
    expires INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS searches (
    id         TEXT PRIMARY KEY,
    category   TEXT NOT NULL,
    location   TEXT NOT NULL,
    country    TEXT NOT NULL DEFAULT '',
    radius_km  INTEGER DEFAULT 10,
    limit_count INTEGER DEFAULT 20,
    status     TEXT DEFAULT 'running',
    leads_found INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    completed_at DATETIME
  );

  CREATE TABLE IF NOT EXISTS leads (
    id                       TEXT PRIMARY KEY,
    search_id                TEXT NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
    name                     TEXT NOT NULL,
    category                 TEXT,
    city                     TEXT,
    address                  TEXT,
    phone                    TEXT,
    website                  TEXT,
    website_status           TEXT,
    rating                   REAL,
    review_count             INTEGER DEFAULT 0,
    instagram_handle         TEXT,
    instagram_followers      INTEGER,
    instagram_posts          INTEGER,
    instagram_posts_per_month REAL,
    instagram_last_post      TEXT,
    instagram_bio            TEXT,
    instagram_url            TEXT,
    tiktok_handle            TEXT,
    tiktok_url               TEXT,
    linkedin_company_url     TEXT,
    linkedin_owner_name      TEXT,
    linkedin_owner_url       TEXT,
    email                    TEXT,
    owner_email              TEXT,
    ai_score                 INTEGER DEFAULT 0,
    marketing_score          INTEGER DEFAULT 0,
    ai_reasoning             TEXT,
    outreach_message         TEXT,
    maps_url                 TEXT,
    lat                      REAL,
    lng                      REAL,
    photo_url                TEXT,
    owner_phone              TEXT,
    status                   TEXT DEFAULT 'new',
    notes                    TEXT,
    scraped_at               DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at               DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id          TEXT PRIMARY KEY,
    email       TEXT,
    name        TEXT,
    message     TEXT,
    sent_at     BOOLEAN DEFAULT 0,
    created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Migrations for existing databases — now guaranteed to run against tables
// that exist (either just created above, or pre-existing from an older
// deploy), so these safely no-op only when the column is already present.
try { db.exec('ALTER TABLE leads ADD COLUMN lat REAL'); } catch (_) {}
try { db.exec('ALTER TABLE leads ADD COLUMN lng REAL'); } catch (_) {}
try { db.exec('ALTER TABLE leads ADD COLUMN photo_url TEXT'); } catch (_) {}
try { db.exec('ALTER TABLE leads ADD COLUMN owner_phone TEXT'); } catch (_) {}
try { db.exec('ALTER TABLE leads ADD COLUMN tiktok_handle TEXT'); } catch (_) {}
try { db.exec('ALTER TABLE leads ADD COLUMN tiktok_url TEXT'); } catch (_) {}
try { db.exec('ALTER TABLE searches ADD COLUMN user_id TEXT'); } catch (_) {}
try { db.exec('ALTER TABLE subscriptions ADD COLUMN ai_searches_used INTEGER NOT NULL DEFAULT 0'); } catch (_) {}
try { db.exec('ALTER TABLE subscriptions ADD COLUMN period_cost REAL NOT NULL DEFAULT 0'); } catch (_) {} // what this month's searches cost us, in US dollars (see searchStyle in tiers.js)
try { db.exec('ALTER TABLE searches ADD COLUMN research_rounds_used INTEGER NOT NULL DEFAULT 0'); } catch (_) {}
// Where the search was centred, so History's "Find more" can re-run the EXACT
// spot (pin / zip / street) instead of falling back to the city centre.
try { db.exec('ALTER TABLE leads ADD COLUMN possible_website TEXT'); } catch (_) {} // unconfirmed own-site hint (⚠️ on the card)
// Search style + what the search actually cost (so Efficient vs Thorough can be compared).
try { db.exec('ALTER TABLE users ADD COLUMN home_json TEXT'); } catch (_) {} // the customer's saved home location
try { db.exec('ALTER TABLE users ADD COLUMN outreach_json TEXT'); } catch (_) {} // Messages page: name + templates
// What free visitors used today and then deleted: deleting must not give the day's free searches back.
db.exec('CREATE TABLE IF NOT EXISTS free_deleted (day TEXT PRIMARY KEY, searches INTEGER NOT NULL, credits REAL NOT NULL)');
// One row per phone number, so "never contact" survives deleting the search
// and the same business turning up again in another one.
db.exec(`CREATE TABLE IF NOT EXISTS outreach (
  user_id TEXT NOT NULL, phone TEXT NOT NULL, lead_id TEXT, name TEXT, country TEXT, state TEXT NOT NULL,
  sent_at INTEGER, offer_sent_at INTEGER, replied_at INTEGER, updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, phone)
)`);
// What Claude sends is the exact text the owner approved, frozen at approval.
for (const col of ['message TEXT', 'approved_at INTEGER', 'claimed_at INTEGER', 'note TEXT']) { try { db.exec('ALTER TABLE outreach ADD COLUMN ' + col); } catch (_) {} }
try { db.exec('ALTER TABLE leads ADD COLUMN phone_source TEXT'); } catch (_) {} // 'listing' = the business's own Google listing, 'map' = the open map only, 'web' = read off another page, NULL = saved before this was tracked
try { db.exec('ALTER TABLE leads ADD COLUMN facebook_url TEXT'); } catch (_) {}
try { db.exec('ALTER TABLE leads ADD COLUMN claude_checked_at INTEGER'); } catch (_) {} // Claude verified this business
// Free sample websites, served at /s/<slug>.
db.exec(`CREATE TABLE IF NOT EXISTS samples (
  slug TEXT PRIMARY KEY, user_id TEXT NOT NULL, lead_id TEXT NOT NULL, name TEXT NOT NULL, html TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (user_id, lead_id)
)`);
for (const col of ["memory_hits INTEGER NOT NULL DEFAULT 0", "saved_credits REAL NOT NULL DEFAULT 0", "mode TEXT", "serper_credits REAL NOT NULL DEFAULT 0", "serper_requests INTEGER NOT NULL DEFAULT 0", "free_searches INTEGER NOT NULL DEFAULT 0",
  "ai_requests INTEGER NOT NULL DEFAULT 0", "ai_tokens INTEGER NOT NULL DEFAULT 0", "cache_hits INTEGER NOT NULL DEFAULT 0", "skipped_free INTEGER NOT NULL DEFAULT 0"]) {
  try { db.exec('ALTER TABLE searches ADD COLUMN ' + col); } catch (_) {}
}
try { db.exec('ALTER TABLE searches ADD COLUMN lat REAL'); } catch (_) {}
try { db.exec('ALTER TABLE searches ADD COLUMN lng REAL'); } catch (_) {}
try { db.exec('ALTER TABLE searches ADD COLUMN zip TEXT'); } catch (_) {}
try { db.exec('ALTER TABLE searches ADD COLUMN street TEXT'); } catch (_) {}
try { db.exec('ALTER TABLE searches ADD COLUMN ai_mode_used BOOLEAN DEFAULT 0'); } catch (_) {}
try { db.exec('ALTER TABLE users ADD COLUMN is_owner BOOLEAN DEFAULT 0'); } catch (_) {}

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_leads_search ON leads(search_id);
  CREATE INDEX IF NOT EXISTS idx_leads_score  ON leads(ai_score DESC);
  CREATE INDEX IF NOT EXISTS idx_searches_user ON searches(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires);
  CREATE INDEX IF NOT EXISTS idx_contacts_created ON contacts(created_at DESC);
`);

try { db.exec('ALTER TABLE contacts ADD COLUMN replied_at DATETIME'); } catch (_) {}
try { db.exec('ALTER TABLE contacts ADD COLUMN reply_text TEXT'); } catch (_) {}

db.exec(`
  CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    used       INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS admin_actions (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    action         TEXT NOT NULL,
    target_user_id TEXT,
    target_email   TEXT,
    detail         TEXT,
    created_at     DATETIME DEFAULT CURRENT_TIMESTAMP
  );
`);

// Defense in depth against a real billing bug: without this, nothing stopped
// the same PayPal subscription id from being written onto more than one
// user's row (one payment upgrading unlimited accounts, or letting anyone
// who learns a subscription id cancel a stranger's real subscription). The
// real fix is routes/billing.js checking PayPal's own custom_id before ever
// writing this column — this index just makes it structurally impossible
// for that check to be bypassed by a future bug. Partial (WHERE ... NOT
// NULL) because every free-tier row legitimately has this column NULL.
try {
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_paypal_id ON subscriptions(paypal_subscription_id) WHERE paypal_subscription_id IS NOT NULL');
} catch (e) {
  console.error('  ⚠️  Could not create idx_subscriptions_paypal_id — duplicate paypal_subscription_id values already exist in the DB:', e.message);
}

const q = {
  insertUser:     db.prepare('INSERT INTO users (id, email, password_hash) VALUES (@id, @email, @password_hash)'),
  getUserByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
  getUserById:    db.prepare('SELECT * FROM users WHERE id = ?'),
  // Upgrades a guest row in place (same id, same subscription/history) into a
  // real login instead of creating a second account and orphaning their data.
  updateUserCredentials: db.prepare('UPDATE users SET email = @email, password_hash = @password_hash WHERE id = @id'),

  insertSubscription: db.prepare(`
    INSERT INTO subscriptions (id, user_id, tier, status) VALUES (@id, @user_id, @tier, @status)
  `),
  getSubscriptionByUserId: db.prepare('SELECT * FROM subscriptions WHERE user_id = ?'),
  updateSubscriptionTier: db.prepare(`
    UPDATE subscriptions
    SET tier = @tier, status = @status, paypal_subscription_id = @paypal_subscription_id,
        period_start = @period_start, period_end = @period_end, updated_at = CURRENT_TIMESTAMP
    WHERE user_id = @user_id
  `),
  // A search that failed on OUR side must not cost the customer a search.
  refundSearchUsage: db.prepare(`
    UPDATE subscriptions
    SET searches_used = MAX(searches_used - 1, 0), searches_used_lifetime = MAX(searches_used_lifetime - 1, 0),
        updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ?
  `),
  refundAIUsage: db.prepare('UPDATE subscriptions SET ai_searches_used = MAX(ai_searches_used - 1, 0) WHERE user_id = ?'),
  incrementSearchUsage: db.prepare(`
    UPDATE subscriptions
    SET searches_used = searches_used + 1, searches_used_lifetime = searches_used_lifetime + 1,
        updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ?
  `),
  resetSearchUsage: db.prepare(`
    UPDATE subscriptions
    SET searches_used = 0, period_cost = 0, period_start = @period_start, period_end = @period_end, updated_at = CURRENT_TIMESTAMP
    WHERE user_id = @user_id
  `),

  getSearchCost: db.prepare('SELECT period_cost AS usd FROM subscriptions WHERE user_id = ?'),
  addSearchCost: db.prepare('UPDATE subscriptions SET period_cost = period_cost + @usd WHERE user_id = @user_id'),

  insertSearch: db.prepare(`
    INSERT INTO searches (id, category, location, country, radius_km, limit_count, user_id, lat, lng, zip, street)
    VALUES (@id, @category, @location, @country, @radius_km, @limit_count, @user_id, @lat, @lng, @zip, @street)
  `),
  updateSearchStatus: db.prepare(`
    UPDATE searches
    SET status = @status, leads_found = @leads_found, completed_at = CURRENT_TIMESTAMP
    WHERE id = @id
  `),
  getSearch:         db.prepare('SELECT * FROM searches WHERE id = ?'),
  countFreeSearchesToday: db.prepare("SELECT COUNT(*) + COALESCE((SELECT searches FROM free_deleted WHERE day = date('now')), 0) n FROM searches s JOIN subscriptions b ON b.user_id = s.user_id WHERE b.tier = 'free' AND s.user_id != ? AND s.status != 'error' AND s.created_at >= date('now')"),
  countFreeCreditsToday: db.prepare("SELECT COALESCE(SUM(s.serper_credits), 0) + COALESCE((SELECT credits FROM free_deleted WHERE day = date('now')), 0) n FROM searches s JOIN subscriptions b ON b.user_id = s.user_id WHERE b.tier = 'free' AND s.user_id != ? AND s.created_at >= date('now')"),
  listSearches:      db.prepare('SELECT * FROM searches ORDER BY created_at DESC'),
  listSearchesByUser: db.prepare('SELECT * FROM searches WHERE user_id = ? ORDER BY created_at DESC'),
  keepFreeCount:     db.prepare("INSERT INTO free_deleted (day, searches, credits) SELECT date('now'), status != 'error', COALESCE(serper_credits, 0) FROM searches WHERE id = ? AND created_at >= date('now') ON CONFLICT (day) DO UPDATE SET searches = searches + excluded.searches, credits = credits + excluded.credits"),
  deleteSearch:      db.prepare('DELETE FROM searches WHERE id = ?'),

  insertLead: db.prepare(`
    INSERT INTO leads (
      id, search_id, name, category, city, address, phone, website, website_status,
      rating, review_count, instagram_handle, instagram_followers, instagram_posts,
      instagram_posts_per_month, instagram_last_post, instagram_bio, instagram_url,
      tiktok_handle, tiktok_url, facebook_url,
      linkedin_company_url, linkedin_owner_name, linkedin_owner_url,
      email, owner_email, ai_score, marketing_score, ai_reasoning, outreach_message, maps_url, lat, lng, photo_url, owner_phone, possible_website, phone_source
    ) VALUES (
      @id, @search_id, @name, @category, @city, @address, @phone, @website, @website_status,
      @rating, @review_count, @instagram_handle, @instagram_followers, @instagram_posts,
      @instagram_posts_per_month, @instagram_last_post, @instagram_bio, @instagram_url,
      @tiktok_handle, @tiktok_url, @facebook_url,
      @linkedin_company_url, @linkedin_owner_name, @linkedin_owner_url,
      @email, @owner_email, @ai_score, @marketing_score, @ai_reasoning, @outreach_message, @maps_url, @lat, @lng, @photo_url, @owner_phone, @possible_website, @phone_source
    )
  `),
  updateLead: db.prepare(`
    UPDATE leads SET status = @status, notes = @notes, outreach_message = @outreach_message,
    updated_at = CURRENT_TIMESTAMP WHERE id = @id
  `),
  getLead:          db.prepare('SELECT * FROM leads WHERE id = ?'),
  getLeadsBySearch: db.prepare('SELECT * FROM leads WHERE search_id = ? ORDER BY ai_score DESC'),
  deleteLead:       db.prepare('DELETE FROM leads WHERE id = ?'),
  listLeadsByUser:  db.prepare(`
    SELECT leads.* FROM leads JOIN searches ON leads.search_id = searches.id
    WHERE searches.user_id = ? ORDER BY leads.scraped_at DESC
  `),

  stats: db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN website_status = 'none' OR website IS NULL OR website = '' THEN 1 ELSE 0 END) as no_website,
      SUM(CASE WHEN ai_score >= 7 THEN 1 ELSE 0 END) as high_score,
      SUM(CASE WHEN email IS NOT NULL AND email != '' THEN 1 ELSE 0 END) as has_email,
      SUM(CASE WHEN instagram_handle IS NOT NULL THEN 1 ELSE 0 END) as has_instagram,
      SUM(CASE WHEN status = 'contacted' THEN 1 ELSE 0 END) as contacted,
      SUM(CASE WHEN status = 'converted' THEN 1 ELSE 0 END) as converted
    FROM leads
  `),
  statsByUser: db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN leads.website_status = 'none' OR leads.website IS NULL OR leads.website = '' THEN 1 ELSE 0 END) as no_website,
      SUM(CASE WHEN leads.ai_score >= 7 THEN 1 ELSE 0 END) as high_score,
      SUM(CASE WHEN leads.email IS NOT NULL AND leads.email != '' THEN 1 ELSE 0 END) as has_email,
      SUM(CASE WHEN leads.instagram_handle IS NOT NULL THEN 1 ELSE 0 END) as has_instagram,
      SUM(CASE WHEN leads.status = 'contacted' THEN 1 ELSE 0 END) as contacted,
      SUM(CASE WHEN leads.status = 'converted' THEN 1 ELSE 0 END) as converted
    FROM leads JOIN searches ON leads.search_id = searches.id
    WHERE searches.user_id = ?
  `),

  insertContact: db.prepare(`
    INSERT INTO contacts (id, email, name, message)
    VALUES (@id, @email, @name, @message)
  `),
  updateContactSent: db.prepare(`
    UPDATE contacts SET sent_at = 1 WHERE id = @id
  `),
  listContacts: db.prepare('SELECT * FROM contacts ORDER BY created_at DESC'),
  getContactsByEmail: db.prepare('SELECT * FROM contacts WHERE email = ? ORDER BY created_at DESC'),

  insertPasswordReset: db.prepare('INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES (@token_hash, @user_id, @expires_at)'),
  getPasswordReset: db.prepare('SELECT * FROM password_resets WHERE token_hash = ?'),
  markPasswordResetUsed: db.prepare('UPDATE password_resets SET used = 1 WHERE token_hash = ?'),
  invalidateUserResets: db.prepare('UPDATE password_resets SET used = 1 WHERE user_id = ?'),
  updateUserPassword: db.prepare('UPDATE users SET password_hash = ? WHERE id = ?'),
  deleteSessionsForUser: db.prepare('DELETE FROM sessions WHERE data LIKE ?'),

  insertAdminAction: db.prepare('INSERT INTO admin_actions (action, target_user_id, target_email, detail) VALUES (@action, @target_user_id, @target_email, @detail)'),
  lastAdminAction: db.prepare('SELECT created_at FROM admin_actions WHERE action = ? ORDER BY id DESC LIMIT 1'),
  listAdminActions: db.prepare('SELECT * FROM admin_actions ORDER BY id DESC LIMIT 100'),
  getContactById: db.prepare('SELECT * FROM contacts WHERE id = ?'),
  markContactReplied: db.prepare('UPDATE contacts SET replied_at = CURRENT_TIMESTAMP, reply_text = @reply_text WHERE id = @id'),

  setSearchMode: db.prepare('UPDATE searches SET mode = @mode WHERE id = @id'),
  setSearchUsedAI: db.prepare('UPDATE searches SET ai_mode_used = 1 WHERE id = ?'),
  countRunningByUser: db.prepare("SELECT COUNT(*) n FROM searches WHERE status = 'running' AND user_id = ?"),
  countRunning: db.prepare("SELECT COUNT(*) n FROM searches WHERE status = 'running'"),
  saveSearchMeter: db.prepare(`
    UPDATE searches SET serper_credits = @serperCredits, serper_requests = @serperRequests, free_searches = @freeSearches,
      ai_requests = @aiRequests, ai_tokens = @aiTokens, cache_hits = @cacheHits, skipped_free = @skippedFree,
      memory_hits = @memoryHits, saved_credits = @savedCredits WHERE id = @id
  `),
  insertSeen: db.prepare(`
    INSERT INTO seen_businesses (user_id, category_key, city_key, name_key, name, lat, lng, had_website)
    VALUES (@user_id, @category_key, @city_key, @name_key, @name, @lat, @lng, @had_website)
    ON CONFLICT(user_id, category_key, city_key, name_key) DO UPDATE SET had_website = excluded.had_website, seen_at = CURRENT_TIMESTAMP
  `),
  // Businesses skipped only for having a website stay eligible when the next
  // search turns the "only without a website" filter off.
  listSeenNames: db.prepare('SELECT name FROM seen_businesses WHERE user_id = ? AND category_key = ? AND city_key = ? AND (had_website = 0 OR ? = 1)'),
  // The same spot under another label ("Al Yasmin" / "Al Yasmin District, Riyadh").
  listSeenNear: db.prepare(`SELECT name FROM seen_businesses WHERE user_id = ? AND category_key = ? AND (had_website = 0 OR ? = 1)
    AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?`),
  // Leads saved before seen_businesses existed (or by the MCP connector) count too.
  listLeadNamesForArea: db.prepare(`
    SELECT leads.name AS name FROM leads JOIN searches s ON s.id = leads.search_id
    WHERE s.user_id = ? AND lower(trim(s.category)) = ? AND lower(trim(COALESCE(NULLIF(leads.city, ''), s.location))) = ?
  `),
  countSeenForArea: db.prepare('SELECT COUNT(*) AS n FROM seen_businesses WHERE user_id = ? AND category_key = ? AND city_key = ?'),

  incrementAIUsage: db.prepare(`
    UPDATE subscriptions
    SET ai_searches_used = ai_searches_used + 1, updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ?
  `),
  resetAIUsage: db.prepare(`
    UPDATE subscriptions
    SET ai_searches_used = 0, updated_at = CURRENT_TIMESTAMP
    WHERE user_id = ?
  `),
  incrementResearchRounds: db.prepare(`
    UPDATE searches SET research_rounds_used = research_rounds_used + 1 WHERE id = ?
  `),

  // Owner portal — read-only aggregate/list views, never exposed except via requireOwner routes.
  countRealUsers: db.prepare(`SELECT COUNT(*) n FROM users WHERE email NOT LIKE '%@leadhunter.local'`),
  countGuestUsers: db.prepare(`SELECT COUNT(*) n FROM users WHERE email LIKE '%@leadhunter.local'`),
  countSubsByTierStatus: db.prepare(`SELECT tier, status, COUNT(*) n FROM subscriptions GROUP BY tier, status`),
  countAllSearches: db.prepare(`SELECT COUNT(*) n FROM searches`),
  countAllLeads: db.prepare(`SELECT COUNT(*) n FROM leads`),
  listUsersForOwner: db.prepare(`
    SELECT u.id, u.email, u.created_at,
           s.tier, s.status, s.searches_used, s.searches_used_lifetime, s.ai_searches_used,
           s.period_end, s.period_cost, s.paypal_subscription_id
    FROM users u LEFT JOIN subscriptions s ON s.user_id = u.id
    WHERE u.email NOT LIKE '%@leadhunter.local'
    ORDER BY u.created_at DESC LIMIT 2000
  `),
};


// ─── Subscription lifecycle ──────────────────────────────────────────────────
// Every read of a subscription goes through here so a plan's real state is
// always applied lazily, no matter which code path asked:
//  • cancelled / comped plans keep their tier until period_end, then drop to
//    free ("cancel anytime, keep what you paid for") — see routes/billing.js
//  • an ACTIVE PayPal plan whose renewal we have not heard about keeps working
//    for a week on the allowance it had. Meanwhile lib/subscription-state.js
//    asks PayPal, which either starts the new month or ends the plan.
const rawGetSub = q.getSubscriptionByUserId;
q.getSubscriptionByUserId = {
  get(userId) {
    const sub = rawGetSub.get(userId);
    if (!sub || sub.tier === 'free' || !sub.period_end) return sub;
    const now = new Date();
    if (new Date(sub.period_end) > now) return sub;
    if (sub.status === 'cancelled' || sub.status === 'comped') {
      db.prepare("UPDATE subscriptions SET tier='free', status='ended', period_start=NULL, period_end=NULL, updated_at=CURRENT_TIMESTAMP WHERE user_id=?").run(userId);
      return rawGetSub.get(userId);
    }
    // 'lapsed', not 'ended': as soon as PayPal confirms a payment, by itself or
    // when asked on the customer's next visit, the plan switches back on.
    if (sub.status === 'active' && sub.paypal_subscription_id && now - new Date(sub.period_end) > 7 * 24 * 3600 * 1000) {
      db.prepare("UPDATE subscriptions SET tier='free', status='lapsed', period_start=NULL, period_end=NULL, updated_at=CURRENT_TIMESTAMP WHERE user_id=?").run(userId);
      return rawGetSub.get(userId);
    }
    return sub;
  },
};

// Removes a user and everything of theirs. Searches have no FK to users, so
// they (and their leads, via cascade) are deleted explicitly.
// Normalizers shared by the writer (agent) and the reader (server) so both
// sides always build the same area/category keys.
const areaKey = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
const nameKey = (v) => String(v || '').trim().toLowerCase().replace(/[^a-z0-9\u00c0-\uffff]+/g, ' ').trim();

function rememberBusiness(userId, category, cityLabel, biz, hadWebsite = false) {
  if (!userId || !biz || !biz.name) return;
  try {
    q.insertSeen.run({
      user_id: userId, category_key: areaKey(category), city_key: areaKey(cityLabel),
      name_key: nameKey(biz.name), name: String(biz.name).slice(0, 200),
      lat: biz.lat || null, lng: biz.lng || null, had_website: hadWebsite ? 1 : 0,
    });
  } catch (_) { /* memory is best-effort; never break a search over it */ }
}

// ── Business cache (Efficient searches reuse recent lookups) ─────────────────
const CACHE_MS = (parseInt(process.env.CACHE_DAYS, 10) > 0 ? parseInt(process.env.CACHE_DAYS, 10) : 30) * 864e5;
const cacheKeyFor = (name, location, country) => `v2|${nameKey(name)}|${areaKey(location)}|${areaKey(country)}`;
function getBusinessCache(name, location, country) {
  try {
    const r = db.prepare('SELECT data, fetched_at FROM business_cache WHERE cache_key = ?').get(cacheKeyFor(name, location, country));
    if (!r || Date.now() - r.fetched_at > CACHE_MS) return null;
    return { ...JSON.parse(r.data), _ageMs: Date.now() - r.fetched_at };
  } catch (_) { return null; }
}
function putBusinessCache(name, location, country, data) {
  try {
    db.prepare('INSERT INTO business_cache (cache_key, data, fetched_at) VALUES (?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at')
      .run(cacheKeyFor(name, location, country), JSON.stringify(data), Date.now());
  } catch (_) {}
}
try { db.prepare('DELETE FROM business_cache WHERE fetched_at < ?').run(Date.now() - CACHE_MS); } catch (_) {}
// After this module has finished loading (memory.js reads the exports of this file).
function housekeeping() {
  try { require('../agent/memory').purge(); } catch (_) {}
  try { dropOldGuests(); } catch (_) {}
}
setImmediate(() => { housekeeping(); setInterval(housekeeping, 3600 * 1000).unref(); });

// Average cost per search style over the last 30 days (owner comparison table).
function modeStats() {
  return db.prepare(`SELECT COALESCE(mode, 'thorough') AS mode, COUNT(*) AS searches, AVG(serper_credits) AS avg_credits, AVG(ai_requests) AS avg_ai_requests,
      AVG(ai_tokens) AS avg_ai_tokens, AVG(leads_found) AS avg_leads, SUM(serper_credits) AS total_credits, SUM(leads_found) AS total_leads, AVG(cache_hits) AS avg_cache_hits
    FROM searches WHERE status = 'done' AND created_at >= datetime('now', '-30 days') GROUP BY COALESCE(mode, 'thorough')`).all();
}

// Every business name already seen for this user + category + area. The area is
// its label and, when the search has a pin, everything around that pin.
function previouslySeenNames(userId, category, cityLabel, { noWebsiteOnly = true, lat, lng, radiusKm } = {}) {
  const c = areaKey(category), a = areaKey(cityLabel);
  const names = new Map();
  for (const r of q.listSeenNames.all(userId, c, a, noWebsiteOnly ? 1 : 0)) names.set(nameKey(r.name), r.name);
  for (const r of q.listLeadNamesForArea.all(userId, c, a)) names.set(nameKey(r.name), r.name);
  if (lat && lng && radiusKm) {
    const dLat = radiusKm / 111, dLng = dLat / Math.max(0.1, Math.cos(lat * Math.PI / 180));
    for (const r of q.listSeenNear.all(userId, c, noWebsiteOnly ? 1 : 0, lat - dLat, lat + dLat, lng - dLng, lng + dLng)) names.set(nameKey(r.name), r.name);
  }
  return [...names.values()];
}

const deleteUserCompletely = db.transaction((userId) => {
  db.prepare('DELETE FROM contacts WHERE lower(email) = (SELECT lower(email) FROM users WHERE id = ?)').run(userId);
  db.prepare('DELETE FROM searches WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM seen_businesses WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM outreach WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM samples WHERE user_id = ?').run(userId);
  require('../lib/oauth-store').dropAllGrants(userId);
  db.prepare('DELETE FROM sessions WHERE data LIKE ?').run(`%"userId":"${userId}"%`);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
});

// A guest is only a cookie. Once that cookie is gone nobody can open the account
// again, so after two months it is removed (a few at a time).
function dropOldGuests() {
  const live = new Set();
  for (const r of db.prepare('SELECT data FROM sessions WHERE expires > ?').iterate(Date.now())) {
    const m = r.data.match(/"userId":"([^"]+)"/); if (m) live.add(m[1]);
  }
  const old = db.prepare("SELECT id FROM users WHERE email LIKE '%@leadhunter.local' AND created_at < datetime('now', '-60 days')").all();
  for (const u of old.filter(x => !live.has(x.id)).slice(0, 100)) deleteUserCompletely(u.id);
}

// How much room the database takes, how much is left and how big the disk is. Deleted rows leave
// empty room inside the file, which is used again: that counts as free.
function storage() {
  const size = (f) => { try { return fs.statSync(path.join(dataDir, f)).size; } catch (_) { return 0; } };
  const mb = n => Math.round(n / 1e6), empty = db.pragma('freelist_count', { simple: true }) * db.pragma('page_size', { simple: true });
  let free = null, total = null;
  try { const d = fs.statfsSync(dataDir); free = mb(d.bavail * d.bsize + empty); total = mb(d.blocks * d.bsize); } catch (_) {}
  return { usedMb: mb(size('leadhunter.db') + size('leadhunter.db-wal') - empty), freeMb: free, totalMb: total };
}

// A redeploy / crash kills in-flight searches, leaving them 'running' forever
// (History spinner, cannot be stopped). Called at shutdown and at boot: marks
// them failed and gives each customer their search back.
function sweepStaleSearches() {
  const rows = db.prepare("SELECT id, user_id, ai_mode_used FROM searches WHERE status = 'running'").all();
  const upd = db.prepare("UPDATE searches SET status = 'error', completed_at = CURRENT_TIMESTAMP, leads_found = (SELECT COUNT(*) FROM leads WHERE search_id = searches.id) WHERE id = ?");
  for (const r of rows) {
    upd.run(r.id);
    if (r.user_id) q.refundSearchUsage.run(r.user_id);
    if (r.user_id && r.ai_mode_used) q.refundAIUsage.run(r.user_id);
  }
  return rows.length;
}

function logAdminAction(action, user, detail) {
  q.insertAdminAction.run({ action, target_user_id: user ? user.id : null, target_email: user ? user.email : null, detail: detail ? String(detail).slice(0, 500) : null });
}

// ── AI usage tracking ────────────────────────────────────────────────────────
const insertAIUsage = db.prepare('INSERT INTO ai_usage (at, feature, provider, model, prompt_tokens, completion_tokens, ok) VALUES (?, ?, ?, ?, ?, ?, ?)');
function recordAIUsage({ feature, provider, model, promptTokens = 0, completionTokens = 0, ok = true }) {
  try { insertAIUsage.run(Date.now(), feature || 'other', provider || null, model || null, promptTokens | 0, completionTokens | 0, ok ? 1 : 0); } catch (_) {}
}
function aiUsageSince(sinceMs) {
  return db.prepare(`SELECT feature, COUNT(*) AS requests, SUM(prompt_tokens) AS prompt_tokens, SUM(completion_tokens) AS completion_tokens,
    SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS failed FROM ai_usage WHERE at >= ? GROUP BY feature ORDER BY requests DESC`).all(sinceMs);
}
function aiUsageByHour(sinceMs) {
  return db.prepare(`SELECT (at / 3600000) * 3600000 AS hour, COUNT(*) AS requests, SUM(prompt_tokens + completion_tokens) AS tokens
    FROM ai_usage WHERE at >= ? GROUP BY hour ORDER BY hour`).all(sinceMs);
}
function aiTokensSince(sinceMs) {
  const r = db.prepare('SELECT COUNT(*) AS requests, COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS tokens FROM ai_usage WHERE at >= ?').get(sinceMs);
  return r || { requests: 0, tokens: 0 };
}
// Keep 90 days of history.
try { db.prepare('DELETE FROM ai_usage WHERE at < ?').run(Date.now() - 90 * 864e5); } catch (_) {}

module.exports = { db, q, dataDir, deleteUserCompletely, logAdminAction, sweepStaleSearches, storage, getBusinessCache, putBusinessCache, modeStats, recordAIUsage, aiUsageSince, aiUsageByHour, aiTokensSince, rememberBusiness, previouslySeenNames, nameKey };
