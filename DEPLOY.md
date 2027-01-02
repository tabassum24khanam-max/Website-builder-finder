# Deploying LeadHunter AI on Railway (fresh start)

**You have an old account whose trial ended?** Do this first: Plans page →
**Downgrade to Free** ($0) → open the service, press `Ctrl+K` and choose
**Deploy Latest Commit** (the **Redeploy** button repeats the old version) → log in
as owner → Owner → **Download backup**. Volumes of an ended trial are deleted
after 30 days. If the app runs there on Free, it can simply stay there.

Everything below is a clean setup, for a new account. About 20 minutes. Order
matters — the **Volume** step protects your customers' data. The app fits the
**Free** plan: 0.5 GB of memory, one volume of 0.5 GB, $5 of use a month. It sleeps
when nobody uses it and wakes up with the first visit.

## 1. Create the project
1. railway.app → **New Project → Deploy from GitHub repo** → pick `website-builder-finder`, branch `claude/inspiring-shannon-crcCD`.
2. Railway builds from the `Dockerfile` automatically. Health check is `/api/health`.

## 2. Add a Volume (do this before real users sign up)
Service → **Volumes → New Volume → mount path `/data`**. Without it, every redeploy wipes all users, subscriptions and leads.
On a paid plan, open the service's **Backups** tab too and switch on the **Daily** schedule. On the Free plan, press Owner → **Download backup** once a week instead.

## 3. Public domain
Service → **Settings → Networking → Generate Domain**. Copy the URL (e.g. `https://xxx.up.railway.app`).

## 4. Variables (Service → Variables)
The first part of `.env.example` has all names, with everything filled in that is not secret. Railway suggests them, or paste that part into the **RAW Editor**. Then type the secret ones there. What is still missing stands in the deploy log under **MISSING SETTINGS**.

Required:
| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `OWNER_EMAIL` | your email (the one you want as admin) |
| `OWNER_PASSWORD` | a long unique password (10+ chars) — this is your admin login |
| `APP_BASE_URL` | the domain from step 3 |

Strongly recommended:
| Name | Value |
|---|---|
| `BREVO_API_KEY` | free key from brevo.com (300 emails a day) — enables password-reset, contact and reply emails. In Brevo: verify the sender address (the same one as `MAIL_FROM_ADDRESS`), then Security → Authorized IPs → API keys → **Deactivate blocking**, because Railway's address changes |
| `GMAIL_APP_PASSWORD` | the other way to send mail. Only works on Railway's Pro plan: the cheaper plans block Gmail's ports |
| `SERPER_API_KEY` (+ `_2`, `_3`) | lead discovery quality |
| `DEEPSEEK_API_KEY` or `OPENAI_API_KEY` | AI deep research |
| `GOOGLE_PLACES_API_KEY` | best phone/website accuracy |
| `SUPPORT_EMAIL`, `BUSINESS_NAME` | shown on legal pages |

Billing (start in sandbox — leave `PAYPAL_MODE` unset): `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` from developer.paypal.com (Sandbox tab).

## 5. Log in as owner
Open the site → **Log in** → your `OWNER_EMAIL` + `OWNER_PASSWORD` → **Owner** in the sidebar. The *Setup checklist* there shows what is still missing.
Coming from another account? Owner → **Restore backup** → choose the file you downloaded there. Everything is back: accounts, searches, leads, messages.
Lost access? Change `OWNER_PASSWORD` in Railway, let it redeploy, log in with the new one.

## 6. Set up PayPal (sandbox first)
Owner → **Generate Product + Plans + Webhook** (needs `APP_BASE_URL` set). Copy the three IDs it prints into Railway as `PAYPAL_PLAN_ID_STARTER`, `PAYPAL_PLAN_ID_PRO`, `PAYPAL_WEBHOOK_ID`. Run it **once** per environment. Test it from the owner account (menu → **Upgrade**) and pay with a PayPal sandbox buyer account. Then open Owner → Users → **Manage** on your own row and press **Refund last payment**. The *Admin activity log* should list `paypal` lines (payment received, payment refunded): that proves PayPal's messages arrive.

## 7. Going live with real money
1. developer.paypal.com → switch to **Live** → create/copy live Client ID + Secret.
2. In Railway set `PAYPAL_MODE=live`, replace the two credentials, delete the three sandbox IDs.
3. Redeploy, log in as owner, run **Generate Product + Plans + Webhook** again (live objects are separate), paste the new IDs, redeploy.
4. Make one real $9 purchase yourself, confirm the plan switches, then refund it from Owner → Manage. Only then announce.

## 8. Before you launch
- Read `/terms`, `/privacy`, `/refunds` on your live site; have a lawyer skim them.
- Owner → **Download backup** once a week (and before any migration). Keep the file somewhere safe: it holds your customers' e-mail addresses.
- Owner page: every row of the *Setup checklist* should be green, including email and space for data.
