# HANDOFF — LeadHunter AI

**Read this entire file before touching any code.** This document exists so that
work can continue with *any* AI coding assistant (Claude Code, Codex, Cline,
Cursor, whatever) — or a human developer — without re-explaining the project
from scratch. It replaces an older, now-outdated handoff file that only
covered the very first phase of this project.

This file has two audiences:
1. **An AI coding assistant** picking up this project — read the whole thing,
   especially "Architecture" and "Rules for whoever works on this next."
2. **The owner (non-technical)** — read "For the owner" below. You don't need
   to understand the code, just the checklist and the warnings.

---

## For the owner (start here if you're not technical)

You don't have a software background, so here's the short version:

- This is a **web app** that finds local businesses without a website, so you
  (or your customers) can pitch them on building one. People can use it free
  (5 searches, no signup) or pay monthly for more searches and an "AI Deep
  Research" mode.
- It's **hosted on Railway** (a cloud hosting service) and **built with
  whatever AI coding assistant you're chatting with**. Every time an assistant
  finishes work, it "pushes" the changes to GitHub, and Railway automatically
  rebuilds and redeploys the live site within a minute or two.
- **You don't need to know how to code to keep working on this.** You just
  need to talk to your AI assistant in plain English about what's wrong or
  what you want changed, the same way you have been. Paste screenshots when
  something looks broken — that works well.
- **What you DO need to manage yourself** (an AI assistant cannot do these for
  you, they require your own accounts/identity): your Railway account
  settings, your PayPal business account and its live credentials, your
  Serper.dev accounts, and deciding on policies like refunds.
- If you switch to a different AI tool (Codex, Cline, etc.), the very first
  thing to do is paste this file's contents into the new chat, or tell it
  "read HANDOFF.md in this repo first." That's the entire point of this file.

**Golden rule when things feel confusing:** ask your assistant to explain
what it's about to do *before* it does anything that sounds permanent
(deleting something, pushing to a "live"/"production" branch, spending real
money via PayPal). A good assistant will already pause and ask before
anything risky — but it's always fine to ask "will this affect real users or
real money?" before saying yes.

---

## 1. What this product is

**LeadHunter AI** — you give it a business category (e.g. "cafes") and a
location, and it finds real, independent local businesses in that area that
**don't have a website** (or only a weak one — just Instagram, a Linktree, an
outdated site). For each one it tries to get a phone number, email, and
verified Instagram/TikTok handle, scores how good a prospect they are, and
drafts an outreach message. Chains and franchises are filtered out
automatically. Results are saved, searchable, and exportable to Excel/PDF.

**Business model:** Free tier (5 searches ever, no signup required — guests
get a real account silently in the background), Starter ($9/mo), and Pro
($19.99/mo), billed through PayPal Subscriptions. See the tier table below.

---

## 2. Current live state

- **GitHub repo:** `tabassum24khanam-max/website-builder-finder`
- **Active branch:** `claude/inspiring-shannon-crcCD` — this is the branch
  Railway is configured to auto-deploy from. **Work on this branch** unless
  the owner explicitly says to use a different one. (There are older branches
  like `claude/lead-generation-app-3jkrA` and `main` from earlier phases —
  don't use those, they're stale.)
- **Hosting:** Railway, via the `Dockerfile` in this repo. Push to the branch
  above → Railway rebuilds and redeploys automatically (usually 1-2 minutes).
- **Live URL:** `https://website-builder-finder-production.up.railway.app`
- **Database:** SQLite, a single file, via `better-sqlite3`. **This is the
  single biggest operational risk in this project — see "Critical: the
  database" below before doing anything else.**
- **Payments:** PayPal Subscriptions, currently in **Sandbox (test) mode** —
  no real money moves yet. Going live requires the owner's real PayPal
  Business credentials (see "PayPal: sandbox vs. live" below).

---

> **Update, 1 January 2027.** Railway's trial ended, so the live address answers
> 404 until the service runs again. The app is made to fit Railway's **Free** plan
> ($0): see DEPLOY.md. The code is complete on GitHub, the data is on the volume.
> What is new: "Free plan, restore, and the Free style" at the end of this file.

> **Update, Dec 2026 (launch-readiness pass).** Added in this pass: owner bootstrap from env vars, password reset by email, rate
> limiting, subscription lifecycle fixes (cancel keeps access to period end;
> renewal webhook now matches `billing_agreement_id`; missed webhooks self-heal),
> refund/chargeback handling, Terms/Privacy/Refund pages, and a real Owner
> admin panel (grant/revoke/stop renewals/refund/reset link/delete/reply + audit log).

> **Audit, Dec 2026.** A 49-agent review found and fixed 42 issues. Behaviour to
> know about: upgrading plans cancels the old PayPal subscription; `/confirm`
> is idempotent and the webhook self-links a payment whose `/confirm` never
> arrived (via PayPal `custom_id`); renewals more than 7 days late with no
> webhook stop granting access; searches that fail on our side, or are cut off
> by a redeploy, are refunded; `/api/searches` requires a session (guests come
> from `/api/auth/guest`); a Serper key that runs out is benched and retried
> after 30 minutes; the owner Audit log shows any `orphan-subscription` you must
> cancel by hand in PayPal. **Not verified against live PayPal** (no credentials
> in dev): refund-event mapping via `getSale`, `plan_overridden` rejection.

> **Search styles & cost (Dec 2026).** Every search has a style: **⚡ Efficient**
> (one paid look-up per business) or **🔍 Thorough** (up to three: also hunts for
> Instagram, TikTok and a direct phone number). How the money is saved is in
> "What a search costs" at the end of this file. `agent/meter.js` carries a
> per-search meter + cancel switch through every Serper/AI call: the live cost line,
> History badges and Owner → "Average per search" table come from it (Serper credits
> are read from Serper's own `credits` field). **Stop** aborts in-flight requests and
> ends the search in ~150 ms.

> **Home area memory (Dec 2026).** `agent/memory.js` stores raw Serper answers
> (shared by all customers; public business data only), geocoding of areas/pins
> and the free website checks, so repeat searches in the same area cost 0
> credits. Look-ups are filed under the business itself, so they are found again
> however the area was typed. Staleness guard: when a lead is built from remembered
> data older than `VERIFY_AFTER_DAYS` (21), one fresh lookup re-checks it just before
> it is shown (a business that got a website since is dropped). The "🔄 Fresh results"
> tick-box bypasses memory; every fresh answer also refreshes what is stored. Customers
> can save a 🏠 home location (text + pin) on their account (`users.home_json`); the
> search form opens filled with it. Owner → AI usage shows memory hits/credits saved.

## 3. CRITICAL: the database (read this before anything else)

The app stores everything — every user, every subscription, every lead — in
one SQLite file, opened at `DATA_DIR/leadhunter.db`.

**The Dockerfile already defaults `DATA_DIR=/data`.** That part is handled.
The part that is *not* automatic: Railway must have an actual **persistent
Volume** created and mounted at `/data` for this service. If that volume
doesn't exist, `/data` is just a folder inside the container that gets wiped
every single time the app redeploys — meaning every push from an AI assistant
would silently delete every user, every subscription, every lead ever found.

**How to verify this is safe (owner or assistant, either can check):**
Railway dashboard → the service → **Volumes** tab. There must be a volume
listed there, mounted at path `/data`. If that tab is empty, stop and fix
this before doing anything else — ask the owner to create one, or if you're
an AI assistant with Railway access, walk them through it.

There's also a **fixed bug** worth knowing about (commit `73bc36b` era): the
database's own migration code used to run in the wrong order and would crash
the server on a truly empty/fresh database (exactly what a first-time volume
mount would produce). That's fixed — `db/index.js` now creates tables before
running migrations before creating indexes. If you ever see a crash-on-boot
again after touching `db/index.js`, check that ordering first.

**Backups:** the Owner Dashboard (in the app, log in as the owner) has a
**"Download backup"** button. It uses SQLite's own consistent-snapshot API
(safe to use while the app is live and being used), not a raw file copy. Use
it before any risky migration, and definitely before switching Railway
projects/accounts. Railway's own volume backups may not exist on the cheap plans,
so a download once a week is the copy that counts.

**Restore:** **"Restore backup"** next to it puts such a file back, also into an
empty app on another Railway account. Nothing has to be restarted. The file is
checked first, then everything is replaced in one go or not at all, and what was in
the app before stays for a week ("Undo"). Logins, reset links and the Claude
connection are never taken from a backup. See the comments in `lib/restore.js`.

---

## 4. Architecture map

```
server.js                 Express app + WebSocket server + all REST routes
                           except auth/billing/owner (those are in routes/)
db/
  index.js                SQLite connection, schema, migrations, all
                           prepared SQL statements (the "q" object)
  tiers.js                Single source of truth for Free/Starter/Pro limits
  session-store.js        Custom express-session store backed by the same
                           SQLite DB (avoids an extra dependency)
middleware/
  auth.js                 requireAuth / optionalAuth / requireOwner,
                           guest account provisioning, isGuestEmail/isOwnerEmail
routes/
  auth.js                 signup / login / logout / guest / claim / me
  billing.js              PayPal confirm / cancel / webhook
  owner.js                Owner-only: stats, users, messages, billing-health,
                           backup download, one-click PayPal plan setup
agent/                    The actual lead-finding machine
  index.js                ⭐ Orchestrator — discovery, then the per-business
                           enrichment pipeline, Stop handling
  places-api.js           Google Places discovery (only if key set) — best
                           quality, exact phone/website from Google Maps
  serper-places.js        Serper.dev: the map views (discovery) and the look-ups
                           of single businesses
  open-places.js          Free business map (Overture). open-places-reader.js is
                           the program of its own that reads it, map-square.js
                           unpacks one square of it. Squares it has read wait in
                           the folder for temporary files (150 MB at most)
  free-check.js           What can be learned about a business without paying
  own-site.js             Finds a business's own website and reads the page
                           before it counts, free
  identity.js             Is this web page about THIS business?
  local-numbers.js        Is a phone number from this town, or another one?
  memory.js / meter.js    Remembered answers / cost, stop and style of a search
  serper-pool.js          Rotates across multiple Serper API keys, tracks
                           which is dead/active, fires a "low-keys" event
  osm.js                  OpenStreetMap discovery (free, keyless fallback)
  free-search.js          Free DuckDuckGo/Bing fallback search
  ai-extract.js           AI searches: one small AI check per business
  ai-enrich.js            AI + Thorough: an AI agent that searches for a phone
                           number that is still missing
  phone-agent.js          Finds a missing direct phone number by rules (no AI)
  instagram.js/tiktok.js  Strictly-verified social handle finders
  locate.js               Resolves pasted Maps links / Plus Codes / addresses
  paypal-client.js        Minimal PayPal REST client (OAuth2, Subscriptions,
                           Plans, Webhooks) — sandbox by default, PAYPAL_MODE=
                           live switches to real money
  util.js                 Phone validation, timeouts, shared helpers
public/index.html          THE ENTIRE FRONTEND — one file (~6,300 lines):
                           landing page, login/signup screens, the main app
                           (New Search / All Leads / History / Analytics /
                           Owner), pricing modal, all CSS and JS. No build
                           step, no framework — it's just HTML/CSS/JS.
lib/restore.js             Puts a downloaded backup back, all or nothing
scripts/paypal-setup.js    CLI version of the one-click PayPal setup now also
                           available as a button in the Owner Dashboard
astoria-test.js, batch-test.js, loctest.js, test-locality.js
                           Legacy manual test scripts from early development
                           (testing discovery against specific real
                           locations). They SPEND REAL CREDITS when a key is
                           set. Not part of the served app; use `npm test`
                           instead. Ask the owner before deleting them.
tests/                     `npm test`, see below. Not in the Docker image
```

**No build step.** There's no webpack/vite/bundler — `public/index.html` is
served as-is by Express's static file middleware. Edit it directly.

**Tests: `npm test`** (since 1 January 2027, about two minutes). 49 files in
`tests/` run the real app against a made-up outside world: PayPal, Google
(Serper), the AI, mail, maps and websites. Nothing is spent and nothing reaches
the internet, and keys or a `.env` on the computer are ignored. Part of them
click through the app in a real browser, phone and laptop; they need Playwright
and are left out without it. `tests/README.md` says what each one proves and
how to write a new one. **Run them before every push to the live branch, and
add one for every mistake you fix.** They cannot tell whether Google, PayPal or
DeepSeek changed something: that needs one real search or test payment.

---

## 5. The account/tier system

- **Nobody sees a login wall.** First visit → a marketing landing page →
  "Try free" silently creates a guest account (`POST /api/auth/guest`, email
  like `guest-<uuid>@leadhunter.local`, empty password) and drops the user
  straight into the app. Returning visitors with a valid session cookie skip
  the landing page entirely.
- **"Save my leads"** (in the sidebar) upgrades the *same* guest account in
  place — same id, same history — into a real email+password login via
  `POST /api/auth/claim`. This is different from `/api/auth/signup`, which
  always creates a brand-new empty account.
- **Owner access** is just: log in (or sign up) with whatever email is in the
  `OWNER_EMAIL` environment variable. No separate flag to set anywhere — the
  check is `middleware/auth.js`'s `isOwnerEmail()`, compared live on every
  request. The 👑 Owner nav item and dashboard appear automatically.
- **Tiers** (defined once in `db/tiers.js`, enforced server-side — never trust
  anything the browser sends):

  | | Free | Starter ($9/mo) | Pro ($19.99/mo) |
  |---|---|---|---|
  | Searches | 5 **lifetime** | 60/month | 150/month |
  | Max radius | 5 km | 20 km | 50 km |
  | Max leads/search | 6 | 20 | 50 |
  | AI Deep Research | — | 5/month | 20/month |
  | Re-search rounds/search | 3 | 5 | 20 |

  The UI shows every option to everyone, but greys out ones above the
  caller's tier with a "🔒 Starter"/"🔒 Pro" tag — clicking one opens the
  pricing modal instead of silently doing nothing.

---

## 6. PayPal: sandbox vs. live

Right now `PAYPAL_MODE` is unset, which defaults to **sandbox** — a full
fake-money test environment. Nothing anyone does today charges a real card.

The plan IDs and webhook currently configured were verified live during this
handoff (via the Owner Dashboard's "Infrastructure health" panel) and are
correctly set up in sandbox: both plans `ACTIVE`, webhook correctly
registered.

**To go live** (only the owner can do this — it needs their real PayPal
Business account):
1. PayPal must be a **Business** account, not Personal, and verified.
2. developer.paypal.com → Apps & Credentials → switch to **Live** → copy the
   live Client ID + Secret.
3. In Railway → Variables: replace `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET`
   with the live values, add `PAYPAL_MODE=live`, confirm `APP_BASE_URL` is the
   real production URL.
4. Log in as owner → Owner Dashboard → **"Generate Product + Plans +
   Webhook"** button. Read the confirmation dialog carefully — **this creates
   brand-new PayPal objects every time it's run**, it does not look up
   existing ones. Only run it once per environment (or when genuinely setting
   up a fresh one). It prints the new `PAYPAL_PLAN_ID_STARTER`,
   `PAYPAL_PLAN_ID_PRO`, and `PAYPAL_WEBHOOK_ID` on screen — paste those into
   Railway Variables, then redeploy.
5. **Refund policy:** the FAQ currently says "contact us within 7 days for a
   full refund, no questions asked." This was written as a reasonable
   default, not something the owner explicitly decided. Confirm or change it
   (`public/index.html`, search for `What if I want a refund`) before relying
   on it.

---

## 7. Environment variables

Set these in **Railway → your service → Variables**, and mirror them in a
local `.env` file for local development (never commit `.env` — it's already
in `.gitignore`). `.env.example` in this repo lists all of these with
comments; keep it in sync if you add a new one.

| Variable | Required? | What it does |
|---|---|---|
| `SESSION_SECRET` | Optional | Signs login cookies. If unset, a strong random secret is generated once and stored in `DATA_DIR/.session-secret` (the old insecure hardcoded default is gone). |
| `OWNER_EMAIL` | Yes | The email that gets 👑 Owner access + unlimited quota. Case/spaces ignored. Public signup cannot register this email. |
| `OWNER_PASSWORD` | **Yes** | 10+ chars. The owner account is created from `OWNER_EMAIL`+this on every boot if missing, and the password is re-applied whenever you CHANGE this value (emergency recovery: change it, redeploy, log in). A password you later set via "Forgot password" is not overwritten on redeploy unless you change this variable. |
| `APP_URL` / `APP_BASE_URL` | Yes for billing + reset emails | Public URL of the app. Used for PayPal webhook registration and links in reset emails. |
| `SUPPORT_EMAIL`, `MAIL_FROM_ADDRESS`, `BUSINESS_NAME`, `LEGAL_JURISDICTION`, `LEGAL_EFFECTIVE_DATE` | Optional | Feed the contact form, the sender address and the Terms/Privacy/Refund pages (`lib/legal.js`). |
| `DATA_DIR` | Recommended `=/data` | Where the SQLite file lives. Dockerfile already defaults this to `/data`; setting it again in Railway Variables is redundant but harmless. **The Volume mount matters far more than this variable — see section 3.** |
| `SERPER_API_KEY` | Recommended | Main discovery/enrichment provider (serper.dev). Without it, the app still works via free OpenStreetMap + DuckDuckGo/Bing fallbacks, lower quality. |
| `SERPER_API_KEY_2`, `SERPER_API_KEY_3`, ... | Optional | Additional Serper accounts. **Exact naming matters**: first one has no number, then `_2`, `_3`, etc. Auto-rotates on quota/auth failure; check which is active anytime in Owner Dashboard → Infrastructure health. |
| `GOOGLE_PLACES_API_KEY` | Not needed | Becomes the primary discovery source. The Serper map views already show the same phone and website. It is a paid Google service whose terms limit keeping its data, so read them first. |
| `GOOGLE_MAPS_API_KEY` | Optional | Enables click-to-drop-pin on the search map. Without it, the map still works via a keyless embed. |
| `DEEPSEEK_API_KEY` or `OPENAI_API_KEY` | One recommended | Powers AI Deep Research mode and lead scoring. DeepSeek is cheaper and preferred automatically if set. |
| `OPENAI_MODEL` | Optional | Default `gpt-4o-mini`. |
| `AI_MODE_MODEL` | Optional | Default `gpt-4o` — used specifically for AI Deep Research's judgment calls. |
| `HUNTER_API_KEY` | Optional | Extra email-finding source (free tier: 25/month). |
| `BREVO_API_KEY` | **Needed for password reset** | Powers ALL outgoing email: password-reset links, contact-form notifications, admin replies, low-Serper-key alerts. Free at brevo.com (300 a day). Verify the sender (`MAIL_FROM_ADDRESS`) there and deactivate the "Authorized IPs" blocking for API keys. Without it nothing is emailed (owner can still make a reset link by hand in Owner → Manage). |
| `GMAIL_APP_PASSWORD` | Alternative to Brevo | Gmail over SMTP. Railway blocks SMTP below its Pro plan, so on the cheaper plans it cannot work. |
| `FREE_SEARCHES_PER_DAY`, `FREE_SEARCHES_PER_IP`, `MAX_RUNNING_SEARCHES` | Optional | Defaults 50, 10 and 12. Free searches a day for all free accounts together and per visitor's network, and searches running at one moment. |
| `FREE_CREDITS_PER_DAY` | Optional | Default 300. Search credits all free visitors together may use in a day. After that their searches use quick checks only (no paid look-ups). |
| `OPEN_PLACES` | Optional | `off` switches the free business map (Overture) off. |
| `MEMORY_MAX_MB` | Optional | How big the shared memory of search answers may get before the oldest are dropped. Default: a quarter of the disk, 200 at most. |
| `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` | Required for billing | See section 6. |
| `PAYPAL_MODE` | Optional | `live` for real money; anything else (or unset) = sandbox. Defaults safe (sandbox). |
| `PAYPAL_PLAN_ID_STARTER`, `PAYPAL_PLAN_ID_PRO`, `PAYPAL_WEBHOOK_ID` | Required for billing | Generated via the Owner Dashboard button or `scripts/paypal-setup.js`. Must belong to the SAME PayPal app as the Client ID/Secret above (sandbox IDs won't work with live credentials or vice versa). |
| `PORT` | No | Railway sets this automatically. Defaults to 3000 locally. |
| `NODE_ENV` | Recommended `=production` on Railway | Controls whether session cookies are marked `secure`. |
| `SCRAPE_DELAY_MS` | Optional | Pacing between businesses during a search (default 300ms). |

---

## 8. What's been built so far (chronological summary)

**Phase 1 — the discovery/enrichment agent** (oldest work, `agent/` directory):
finds businesses via Google Places/Serper/OpenStreetMap with fallback chains,
verifies Instagram/TikTok handles strictly (never a random influencer
account), validates phone numbers per-country, classifies website quality,
filters out chains/franchises and map-label junk, AI-scores each lead and
drafts outreach messages. Multiple rounds of accuracy fixes (locality
locking, chain filtering, hang-prevention via hard timeouts on every network
call).

**Phase 2 — accounts, tiers, billing:** users/subscriptions DB tables,
signup/login/session auth, guest auto-provisioning with no login wall,
server-side tier enforcement (radius/count/AI caps, never trusting the
client), PayPal Subscriptions integration (subscribe, webhook-driven
renewal/cancellation), multi-account Serper failover.

**Phase 3 — full UI overhaul:** a real marketing landing page, dedicated
full-screen login/signup (not a cramped modal), an Owner Dashboard (stats,
users, contact inbox), simplified New Search UX (collapsed advanced location
fields, radius/count as visible chip rows instead of dropdowns), purposeful
animations, mobile-responsive redesign.

**Phase 4 — bug fixes found via real user testing (most recent):**
- Fixed a real **cross-user data leak**: WebSocket broadcasts went to every
  connected browser, not just the owner of that search. Now scoped per-user
  via the session cookie.
- Fixed **Stop** not working during the discovery phase (only worked once
  enrichment had started).
- Fixed a **double-subscription risk**: the pricing modal used to show a live
  "Subscribe" button for a plan the user was already on, or for a lower plan
  while already on a higher one — clicking it would create a *second* PayPal
  subscription instead of switching. Added a real cancel-subscription flow.
- Fixed pricing copy that undersold Starter/Pro (said "no AI search" when
  they get 5/mo and 20/mo) and a false "searches roll over" claim.
- Mobile: sidebar is now a proper off-canvas drawer instead of forcing
  desktop-site mode on a phone.
- Added browser Back-button support between the landing page and the app
  (there was none before — Back just left the site).
- Fixed a scroll-fighting bug (auto-scroll after a search used to override
  wherever the user had manually scrolled to) and a real performance issue
  (log lines were appended one DOM write + one forced reflow at a time
  during bursts — now batched per animation frame).
- Renamed search modes per owner feedback: default = "AI Search", the
  agent-driven mode = "AI Deep Research" (previously "AI deep search" and
  mislabeled as locked-for-everyone on Free when only the *deep research*
  toggle is actually locked there), "Research this area" → "Re-search".
- Owner Dashboard: added an Infrastructure Health panel (live Serper account
  status + live PayPal plan/webhook validation, not just "is the env var
  set"), an email alert when Serper drops to its last working key, a DB
  backup download, and the one-click PayPal setup button.

---

## 9. What's left — action items for the owner

Roughly in priority order:

1. **Verify the Railway Volume is mounted at `/data`.** This is the most
   important one — see section 3. If you already did this, just double-check
   it in Railway's Volumes tab; don't take it on faith. (25 December 2026: a
   visitor's searches and leads on the live site survived an update.)
2. **Set `OWNER_PASSWORD`** (and `OWNER_EMAIL`) in Railway Variables — that is how you get into the owner account. See DEPLOY.md.
3. **Set up more Serper accounts** if you rely on Serper for discovery —
   `SERPER_API_KEY_2`, `_3`, etc. Check which one is currently active anytime
   via Owner Dashboard → Infrastructure health.
4. **Set `BREVO_API_KEY`** in Railway if you want password-reset links, the
   contact form and low-Serper-key alerts to actually send email (messages
   still save to the DB either way, visible in the Owner Dashboard). The
   Setup checklist on the Owner page says whether sending works.
5. **Approve the refund policy** (`/refunds`, text in `lib/legal.js`; FAQ matches it): 7-day money-back on first payment, renewals refundable within 48h if unused, cancel anytime and keep access to period end. Have a lawyer glance over `/terms` and `/privacy` before charging real money — they are a solid SaaS baseline, not legal advice.
6. **When ready to accept real payments:** follow the "PayPal: sandbox vs.
   live" steps above. Do this deliberately, not by accident — it's the one
   part of this app that touches real money.
7. **Take a backup once a week** (Owner Dashboard → Download backup), and before
   any Railway project/account migration or "go live" change. "Restore backup"
   puts it back. Railway's own daily backups need a paid plan.
8. Optional cleanup, not urgent: the legacy `astoria-test.js` /
   `batch-test.js` / `loctest.js` / `test-locality.js` scripts at the repo
   root aren't part of the served app — fine to leave, fine to ask an
   assistant to delete them if they're just clutter to you.

---

## 10. Rules for whoever works on this next

These are working conventions established over the course of this project —
follow them to avoid re-introducing already-fixed problems:

- **Never trust the client for tier limits, quotas, or the AI-mode flag.**
  Always re-check the caller's actual subscription row in the DB
  server-side. This has already bitten this project once.
- **Every external network call needs a hard timeout.** A single slow
  business/website/Instagram lookup must never be able to freeze an entire
  search. See `agent/util.js`'s `withTimeout` and how it's used throughout
  `agent/index.js`.
- **WebSocket broadcasts must stay scoped to the requesting user's session.**
  Do not add a new `broadcast(...)` call without a userId — see the comment
  block above `broadcast()` in `server.js`.
- **Before showing a live "Subscribe" button, check the caller's current
  tier.** Never let a UI path create a second active PayPal subscription for
  someone who already has one. See `renderPricingCards()` /
  `pricingActionHtml()` in `public/index.html`.
- **Test changes against a genuinely fresh database**, not just the
  developer's already-migrated one — the crash-on-fresh-DB bug in section 3
  only ever showed up that way.
- **When editing `public/index.html`,** remember it's one big file with no
  build step — a broken `<script>` tag breaks the entire app silently (check
  with `node -c` after extracting the inline script, and check for duplicate
  element IDs, both of which are cheap and have caught real mistakes here).
- **Run `npm test` before every push to the live branch**, and say so if one fails.
- **Verify claims by actually running the app**, not just by reading the
  code and assuming it works — this project has a working pattern of
  booting the server locally with a throwaway `DATA_DIR`, then driving it
  with headless Playwright (pre-installed at `/opt/pw-browsers` in this
  environment) to click through the real flow before calling anything done.
- **Don't push destructive/expensive real-world actions without confirming
  first** — anything that touches real PayPal objects, sends real email to
  the owner, or could wipe user data deserves a pause and an explicit
  confirmation step, the same way `cancelSubscription()` and
  `runPaypalSetup()` do in the current code.

---

## 11. Where else to look

- `README.md` — shorter, more product-focused overview of features and the
  discovery/enrichment pipeline specifically.
- `.env.example` — every environment variable with inline explanations.
- Git commit history on `claude/inspiring-shannon-crcCD` — commit messages in
  this project have consistently explained *why*, not just *what*; reading
  the last 10-15 commits will give useful context fast.

## Messages page (owner only)
`routes/outreach.js`, `lib/outreach.js`, table `outreach` (one row per phone number). The app queues leads that have no website and a mobile number and writes the message; **Allow** opens the chat with the text filled in and the owner presses send. Nothing is sent by the server. Reply buttons drive the next step: one marketing offer at most, then done.
Editing the message on a card saves it as the template for every business (`PUT /api/outreach/template`; the business name and owner name turn back into `{business}` / `{me}`). Arabic and English versions, and the first message and the marketing offer, are remembered separately.

## Claude connection (owner only, Dec 2026)
The app is now mainly the owner's own tool, run by Claude through a custom connector at `/mcp` on the live site.
- **Login:** `routes/oauth.js` + `lib/oauth-store.js`. OAuth with PKCE; only claude.ai/claude.com and loopback redirect addresses are accepted, only the owner account can allow it, tokens are stored hashed, and a password change disconnects everything. Owner page → "Claude connection" shows the address and disconnects.
- **Tools:** `lib/claude-tools.js` (protocol in `routes/mcp.js`). Details need a source; searches return a cost estimate until the owner agrees.
- **Sending:** `lib/outreach-flow.js` holds every rule. The server never sends. The owner approves exact text on the Messages page (no Claude tool can approve), then Claude types it into the owner's own WhatsApp Web through Claude in Chrome: `start_send` → send → `finish_send`. One at a time, 10, 20 or 30 per rolling 24 h (picked on the Messages page, default `OUTREACH_DAILY_LIMIT` or 10), and any WhatsApp warning pauses everything. This is against WhatsApp's automation rules and the owner knows the risk; keep the limits, and never add anything meant to hide automation.
- **Samples:** `/s/<slug>` (`lib/samples.js`), sandboxed away from the owner's login and labelled as a sample.
- `mcp/leadhunter-mcp.js` / `.mcp.json` is the OLD local connector with its own separate database. It does not see the live leads.
- **Owner's rules:** the first message offers a website and marketing together, with no prices or payment link. Once a business replies, the owner decides every answer; Claude translates, suggests, and sends an answer in WhatsApp Web only when the owner says so for that reply.
- The owner writes the message; Claude does not write its own unless asked. The owner approves the day's list in one tap and Claude works through it alone.
- **Backup sender** (`sender/`, zipped by `lib/sender-zip.js`): a small Chrome add-on for the owner's laptop, no AI and no cost. It uses the owner's existing login, claims one approved message at a time through `/api/outreach/sender/*`, and stops instead of guessing. If WhatsApp changes its page, fix the selectors in `sender/page.js`. It was tested against a stand-in page, not real WhatsApp.
- **Start page** (`#page-start`, owner only, opens first): find, choose who gets a message, sending status, replies. "Send" is the owner's approval (`/api/outreach/approve`). All Leads (tick boxes, "Send WhatsApp") and a lead's own window use the same dialog, `openSend()`. For a single business that dialog also has "Open in WhatsApp now", which needs no add-on and marks it as sent.
- **Sender add-on v1.2 sends by itself**: asks `/api/outreach/sender/ready` every minute and starts between 9:00 and 21:00 laptop time. After Stop it holds 12 hours, after a problem 30 minutes. "Send now" on Start overrides both. Approvals older than `AUTO_SINCE` (lib/outreach-flow.js) never start it; the owner takes them back or presses "Send now".
- **Phone numbers**: `leads.phone_source` is `listing` (its own Google listing), `web` (another page, may be someone else's), `checked` (Claude) or NULL (older leads). Anything not confirmed starts unticked. The chosen radius is exact. A closed business is skipped only if the search result says so, which has not been confirmed with real Serper data.
- **Version tick** at the top (owner only): compares the page with `/api/version` (the deployed commit). To check a deploy, compare that endpoint with the pushed commit.

## Customer version (24 December 2026)

- **New Search** is four questions (kind, where, how far, how many). Everything else is under "More options": closed for customers, open for the owner. No option was removed.
- While "More options" is closed, typing a new place clears the old country, postcode, street and pin.
- **Payments in test mode:** unless `PAYPAL_MODE=live`, only the owner account can turn a PayPal payment into a plan (`mayBuy` in `lib/subscription-state.js`). Customers see "Paid plans open soon". Sandbox money is pretend, so otherwise anyone could take Pro for nothing. `/api/config` reports `paymentsOpen` and `paymentsTest`.
- **Undoing a test purchase:** the owner's own row under Owner → Users gets a **Manage** button while it has a bought plan: stop, refund or remove it. Nothing else can be done to the owner account there.
- **Free search ceiling:** all free accounts together get 50 searches a day (UTC). Change it with `FREE_SEARCHES_PER_DAY`. Paid plans and the owner are not affected.
- Customers never receive search costs or supplier messages (`withCost` and `userBroadcast` in `server.js`).
- New visitors start on the Efficient search style; Thorough is still there.

### Made ready for many customers (25 December 2026)

- **Seen working on the live site:** a visitor's real search (three businesses in five seconds), Excel and PDF, the data after an update, limits per visitor, and PayPal's test checkout for both plans up to its login page.
- **Tested as a new customer in normal Chrome (25 December 2026):** place suggestions, map, live search, reload, sign-up keeping the guest's businesses, log out and in, plans, help message. All worked. What was confusing on screen is fixed, see "Screen rules" below.
- **Payment test passed (26 December 2026, sandbox):** a fake buyer paid for Starter, the plan started, PayPal's notices arrived, the refund and the end of the plan worked. Only PayPal's own "payment refunded" notice was missing. Likely reason: the v2 refund call is reported as `PAYMENT.CAPTURE.REFUNDED`, which the app did not know. It now handles both names. The sandbox webhook registered at PayPal still asks for the old names only; the setup button (run once for Live) registers all of them.
- **Not tried yet:** emails (no `BREVO_API_KEY` yet), a real WhatsApp message to a business.

- **Who is who on the internet:** `clientIp()` in `lib/rate-limit.js` trusts `X-Real-IP` only on Railway, where the edge sets it. Never read `X-Forwarded-For` for a limit: a visitor can write anything in it.
- **Searches:** free accounts run 1 at a time, paid 2, everyone together `MAX_RUNNING_SEARCHES`. A search that finds nothing, or fails because a source is down, is not counted. A search still running when the app restarts is given back.
- **Plans:** `lib/subscription-state.js` is the only place that decides what someone has. PayPal's notices, a visit after the paid period and the owner's buttons all end there. After a failed charge the plan stays on for 7 days, then the status is `lapsed` (free limits, while PayPal may still be trying). It comes back by itself when PayPal gets the money.
- **PayPal notices** are checked against the exact bytes received: the `verify` hook of `express.json` in `server.js` keeps them as `req.rawBody`. Don't remove it. Every notice that was handled is listed in the owner's *Admin activity log* as `paypal`, which also shows that the webhook works.
- **Key checks:** `lib/key-check.js` asks DeepSeek and Serper whether the keys work and what is left on them. Both answer for free. The Owner page shows it under *Infrastructure health*.
- **Passwords** are computed on a second thread (`lib/passwords.js`). On the main thread a rush of sign-ups froze the app for seconds.
- **Places:** suggestions while typing come from Photon. The finished text is looked up in Nominatim by `public/places.js`, shared by the page and the server (`geocode` in `agent/osm.js`). Nominatim alone put 17 of 40 test places wrong, mostly Riyadh districts: "Al Olaya, Riyadh" gave a village 160 km away. The file looks again inside the typed city, by the Arabic name. Its rules: at most one question a second, none while typing. The line under the box shows what was understood. A whole country or province gets no pin and no distance filter.
- **Maps** are Leaflet from `public/vendor/leaflet` (nothing from a CDN) with OpenStreetMap tiles. CARTO's tiles are not free for commercial use.
- **PDF export** uses `assets/fonts/DejaVuSans.ttf` for Arabic, Hebrew, Cyrillic and Greek. Names in scripts it cannot draw (Chinese, Hindi) say "see the Excel file".
- **One screen, many searches:** `state.onScreen` in `public/index.html` is the search being shown. News about any other search only updates the lists. `resumeRunning()` picks up a running search after a reload.
- **Load test on one machine with fake suppliers:** 100 visitors in a few seconds, all finished, nobody saw another person's results, under 300 MB of memory. Real suppliers are slower, so real searches queue longer.

### Screen rules (25 December 2026)

- **Lists of businesses** (`#leads-table`, `#hm-table`): `fitTable()` measures. If the table fits it is a table, if not every business is a card (class `cards`). Call it after filling or showing such a list. Instagram, TikTok, email and LinkedIn share one column (`onlineCell`).
- **Times:** the database keeps UTC without saying so. Show a time only through `fmtDate` or `fmtWhen`, never `new Date(text)` directly: that was 3 hours off in Riyadh. Excel and PDF get the customer's time zone from `?tz=` (`exportUrl`).
- **During a search** the big button says "Searching…" and the progress moves to the top of the screen at once, before the place is looked up. The page stops moving by itself as soon as the person scrolls, taps or types.
- **Barbers and salons:** `isOtherSalon` in `agent/categories.js` keeps beauty salons out of a barber search and barbers out of "Salons", unless Google's label or the name says both. "Hair salon" keeps everything.
- **Colours:** links are amber, and `--text-muted` is the darkest grey that can still be read on the dark background. Do not go darker.
- Promise only what a search really gives: phone numbers, plus e-mail, Instagram, Facebook and TikTok when found.

### What a normal search does and what AI adds (26 December 2026)

A comparison on the live site showed KFC written in Arabic, strangers' phone numbers and wrong Instagrams in searches without AI, and 2 or 3 results when 6 were asked for.

- **Every search (free too):** `agent/identity.js` decides if a web page is about THIS business. A phone or Instagram is only taken from such a page, never a call-centre number from an unknown page. Better none than a stranger's.
- **Big brands:** `GLOBAL_AR` in `agent/chains.js` holds the Arabic names. OpenStreetMap places marked as a brand are dropped.
- **Short lists:** places that already show a website on Google Maps never use up the list (`usable` in `agent/serper-places.js`).
- **AI deep research (paid):** `aiCheckBusiness` in `agent/ai-extract.js` sends one small request per business and removes big brands, wrong numbers and businesses that do have a website, then writes one line about each. If the AI never answers, the customer gets the AI search back.
- **DeepSeek thinking is switched off** in `agent/ai-client.js`. V4 has it on by default, and it used up the short answer limits.

### What a search costs, and what keeps it low (26 December 2026)

Serper is the only real cost: about $1 per 1,000 credits, a map view is 3 credits (20 places), a look-up 1. The AI check is about $0.0004 per business. The order of work in `agent/index.js` is: what is free first, what is paid last, and nothing for a list that is thrown away.

1. **Map views one at a time** (`scanBusinesses` in `agent/serper-places.js`). The next view is only paid for when the waiting list is too short. The views sit on a fixed grid, so two customers in one area share them.
2. **A free business map** (`agent/open-places.js`): Overture Maps, millions of places with phone, website, e-mail, Facebook and Instagram. It adds businesses Google's ranking did not show, and it often knows a website Google Maps does not. The reading happens in a program of its own (`agent/open-places-reader.js`), because one big city needs a lot of memory. It ends itself after 3 quiet minutes and gets none of the app's keys.
3. **Free check before any paid look-up** (`agent/free-check.js`): the free map, then the web addresses the name would have (`guessSite` in `agent/own-site.js`). Found one? Then the business is dropped at no cost. A name written only in Arabic is tried in the Latin spelling the free map knows. After the look-up, a newly found Instagram or TikTok name is tried as an address too (`siteOfHandle`: "@avindar_6" → avindar.net).
4. **One look-up per business** (`enrichBusiness`). Thorough adds one for Instagram and TikTok (`secondLook`), and one for a missing direct number (`agent/phone-agent.js`, which first reads the pages already found, for free).
5. **AI only in AI searches.** One business per request on purpose: with several in one request the AI could give one business the phone number of another, and it would save almost nothing, because the fixed rules at the start of each request are nearly free after the first time.

- **Whose website is it?** (`siteAmong` in `agent/own-site.js`) Google also shows the shop next door. A website from the results only counts when its address or title carries the business's own words ("nail", "salon" and "studio" are everybody's) and its page was read and fits the town and the kind of business. Less than that is a ⚠️ on the lead, never a reason to drop it. A website the AI names is read too. Measured on 267 real businesses: a stranger's website was accepted 29 times before, never now, and more of the real ones are recognised or flagged (172 instead of 154), mostly for names written only in Arabic. Businesses remembered with a website from before this rule (no `v: 2` in `business_cache`) are checked again once.
- **Whose Instagram is it?** (`handleFits` in `agent/identity.js`, behind `verifyHandle`) The account name must carry the business's own words. The town and the trade prove nothing: "Hoboken Barbershop" used to get `@soulcurryhoboken`. An account that names a different trade is refused ("Rose Salon" is not `@rosecafe`). Trade words stand in `TRADES`, one line per trade. Measured on the 942 accounts the free map knows in four towns, plus 80,000 random wrong pairs: a stranger's account passed 170 times before and 6 times now (those are the same brand), and in Riyadh 456 of 593 real ones are recognised instead of 399.
- **The same name in another town** (`agent/local-numbers.js`): "Pretty Kitty" in Hoboken got the Instagram, TikTok and e-mail of a "Pretty Kitty" in Pennsylvania. The phone codes of the listings around show what is local. A result with only numbers from elsewhere counts only when it names the town. No code table to keep up to date. Outside North America only landlines tell.
- **An account counts only on its own network** (`handleIn` in `agent/util.js`): an Instagram result used to fill the TikTok field too, with an account nobody had seen.
- **Hospital groups** (`agent/chains.js`): their emergency rooms and departments are on the map as places of their own, without a website. They are skipped like any other chain.
- **What is not an own website** (Instagram, delivery apps, menu and booking pages, directories) is one list: `NOT_OWN_SITE` in `agent/util.js`. A page on a menu service (`7ribs.redro.menu`) is one of them. Names are matched from the start of a host part, because "x.com" is also the end of medex.com.
- **Businesses without phone or social page** wait until the end: the same look-up rarely makes a lead of them.
- **No search can run away:** from about twice the normal cost on, a search goes on with quick checks only (`ceiling` in `agent/meter.js`).
- **Safety limit per customer** (`costSteps` and `searchStyle` in `db/tiers.js`): a Pro customer costs at most $10 a month, a Starter customer $4.50 (the $10 is the owner's decision of 26 December 2026). `subscriptions.period_cost` goes up with every paid request, not at the end of a search. Pro: the chosen style until $5, Efficient until $6.80, quick checks until $7.60 (map, free sources, remembered look-ups), then one map view per search. AI searches go on looking businesses up until $9.20; the rest is for the AI itself. At $9.90 nothing is paid for any more. The limit is checked before each paid request (`isOverLimit` in `agent/meter.js`), so a long search or two side by side cannot pass it. Searches are never refused. The log tells the customer, the Terms say it, and a new month starts at 0. The owner is not limited. Owner page → Users → "Costs you" shows it.
- **No credit left at Serper:** the free map and the free search engine carry on. If look-ups do not answer at all, a normal search goes on with quick checks and says so on each lead, an AI search ends and is given back.
- **Measured** with a made-up town (the same one for the old and the new version, counting every credit): 20 leads used to cost about 40 credits (Efficient, and only 7 to 10 were found) and 130 to 175 (Thorough). Now it is 33 and 59 (50 leads: 69 and 129). The same search again: 0.

## Free plan, restore, and the Free style (1 January 2027)

- **Small server:** Railway's Free plan gives 0.5 GB of memory, one processor, a 0.5 GB volume and $5 of use a month, and puts the service to sleep after some minutes without outgoing traffic. Measured in a box of that size: 70 MB at rest, 12 big searches at once 259 MB. So: no pings on the WebSocket and no timers that call the internet, or it never sleeps. The shared memory of answers takes a quarter of the disk at most.
- **Free style** (owner only, `mode: 'free'`): no Serper credit and no AI at all. `free` in `agent/meter.js` lets nothing be spent, `alone` in `agent/open-places.js` searches the free map further out, and remembered map views and look-ups are used. Real tests: 11 to 20 leads in 12 to 45 seconds in Riyadh, Jeddah, Dubai, Hoboken, Austin and Chicago. A customer who sends `free` gets Efficient. On Start it is the tick "Free search", in Claude's `find_leads` it is `mode: "free"` (no question about credits).
- **Such leads were not seen on Google.** `phone_source` is `map`, they start unticked for messages ("Not looked up on Google yet"), score 7 at most, and the reason says "Look at Google first". One the map is not sure of (`sure`: confidence under 0.9) gets 6 and "it may have closed".
- **E-mail and Facebook** (`facebook_url`): from the free map, OpenStreetMap and Google's listings, for every lead and style. Many shops put their Instagram, Facebook or WhatsApp where the website belongs; those links are read too. A third to almost all of the businesses without a website have a Facebook page there, one in ten to four in ten an e-mail address.
- **The website behind an e-mail address** (`mailSite` in `agent/own-site.js`): info@shop.com may mean shop.com is theirs. The page is read before it counts. Measured on 104 real businesses: 39 had a website that way, 33 of them nobody would have guessed. Mail providers (`WEBMAIL`, `INTERNET_COMPANIES`) are left out, misspelt ones ("gamil.com") and addresses whose domain gets no mail are dropped, and a hotel group's, ministry's or university's address (`isBigHouse`) drops the business.
- **Ladies' salons:** the free map calls every salon "Barber", so the name decides (`ONLY_WOMEN` in `agent/categories.js`).
- **A pin is enough:** a search with coordinates works also when no map knows a name for the spot.
- **A place no map knows** gives a plain message (`plain: true` on the error) in the app, on Start and for customers; every other failure keeps the general one. The middle of a country is never searched in its place.
- **The AI option** is now one sentence with a tick ("Let an AI check every business too"); without the plan for it, it says "Starter" and a tap opens the plans, like the locked distances do. The old names "AI Search" / "AI Deep Research" made the normal search look as if it used AI.
