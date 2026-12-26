// Terms / Privacy / Refund pages, rendered server-side so the business name,
// support address and effective date come from environment variables instead
// of being hardcoded in HTML. Wording is a sensible SaaS baseline, not legal
// advice — see HANDOFF.md ("before you launch").
const { escapeHtml: e } = require('./mailer');
const { TIERS } = require('../db/tiers');

const EFFECTIVE = process.env.LEGAL_EFFECTIVE_DATE || '26 December 2026';

function cfg() {
  return {
    name: process.env.BUSINESS_NAME || 'LeadHunter AI',
    email: process.env.SUPPORT_EMAIL || 'azk40772@gmail.com',
    law: process.env.LEGAL_JURISDICTION || '', // e.g. "the State of New York, USA"
  };
}

const usd = (n) => '$' + (Number.isInteger(n) ? n : n.toFixed(2));

function refunds(c) {
  return `
<h1>Refund &amp; Cancellation Policy</h1>
<p class="meta">Effective ${e(EFFECTIVE)}</p>

<p>We want you to feel safe trying ${e(c.name)}. Here is exactly how cancellations and refunds work — in plain language.</p>

<h2>1. 7-day money-back guarantee</h2>
<p>If you are not happy with a paid plan, email <a href="mailto:${e(c.email)}">${e(c.email)}</a> within <strong>7 days of your first payment</strong> and we will refund that payment in full — no questions asked, and no need to justify it.</p>

<h2>2. Renewals</h2>
<p>Plans renew monthly until you cancel. If a renewal charge surprised you, email us within <strong>48 hours of that charge</strong> and, as long as you have not used the new month's searches, we will refund it. After that, renewals are non-refundable — but you can cancel at any time so you are never charged again.</p>

<h2>3. Cancelling</h2>
<p>You can cancel any time from the pricing screen inside the app (or directly in your PayPal account under Automatic Payments). When you cancel, <strong>you keep your plan until the end of the period you already paid for</strong>, then your account returns to the Free plan. Cancelling stops future charges; it does not by itself refund the current period (see sections 1 and 2).</p>

<h2>4. Plans and prices</h2>
<ul>
  <li><strong>Starter</strong> — ${usd(TIERS.starter.price)}/month</li>
  <li><strong>Pro</strong> — ${usd(TIERS.pro.price)}/month</li>
</ul>
<p>Prices are in US dollars and billed through PayPal. We will give you notice before any price change, and a change never applies to a billing period you have already paid.</p>

<h2>5. How refunds are paid</h2>
<p>Refunds go back to the original PayPal payment method. PayPal typically shows them within 5–10 business days. When a refund is issued, the paid plan ends and the subscription stops renewing, so you are not billed again.</p>

<h2>6. Limits</h2>
<ul>
  <li>One no-questions-asked refund per customer. We may decline repeat refund requests on the same person or business.</li>
  <li>We may decline refunds where there is evidence of abuse, such as extracting a large number of leads or exports and then requesting a refund, or breaching our <a href="/terms">Terms</a>.</li>
  <li>Searches already completed cannot be "returned", but you are free to keep any leads you exported.</li>
</ul>

<h2>7. Your legal rights</h2>
<p>Nothing in this policy limits any rights you have under the consumer-protection laws where you live (for example statutory cooling-off periods in the EU or UK). Where those laws give you a stronger right than this policy, the stronger right applies.</p>

<h2>8. Please talk to us first</h2>
<p>If something is wrong with a charge, email <a href="mailto:${e(c.email)}">${e(c.email)}</a> before opening a PayPal dispute. We reply fast and can usually fix it quicker than a dispute can. If a payment is disputed or reversed, the related plan ends immediately.</p>
`;
}

function terms(c) {
  return `
<h1>Terms of Service</h1>
<p class="meta">Effective ${e(EFFECTIVE)}</p>

<p>These terms are an agreement between you and ${e(c.name)} ("we", "us") about your use of our website and lead-finding service (the "Service"). By creating an account or using the Service you agree to them.</p>

<h2>1. What the Service does</h2>
<p>${e(c.name)} searches public sources (such as business directories, maps and websites) to help you find local businesses — in particular businesses that appear to have no website — and shows contact details found publicly. Results are generated automatically.</p>

<h2>2. No guarantee of accuracy</h2>
<p>Business information changes constantly and comes from third parties. We try hard to be accurate, but leads may be incomplete, outdated or wrong, and we do not guarantee that any lead will respond, convert or generate revenue. You are responsible for verifying information before relying on it.</p>

<h2>3. Accounts</h2>
<ul>
  <li>You must provide a valid email and keep your password secure. You are responsible for activity on your account.</li>
  <li>Guest use is limited; some features and saved history require a full account.</li>
  <li>You must be at least 18, or the age of majority where you live, to buy a paid plan.</li>
</ul>

<h2>4. Plans, billing and cancellation</h2>
<p>Paid plans are monthly subscriptions billed through PayPal and renew automatically until cancelled. Each plan includes a monthly allowance of searches and features as shown on the pricing screen; unused allowance does not roll over. Every search costs us money, so after very heavy use in one month the rest of that month's searches run in the faster Efficient style, and after that with quick checks only. They are never refused, the search log tells you when this happens, and the next month starts fresh. You can cancel at any time and keep access until the end of the paid period. Refunds are governed by our <a href="/refunds">Refund &amp; Cancellation Policy</a>.</p>

<h2>5. Acceptable use</h2>
<p>You agree not to:</p>
<ul>
  <li>break the law, or use leads to harass, deceive or defraud anyone;</li>
  <li>send spam or unsolicited messages in violation of applicable anti-spam, telemarketing or privacy rules (for example CAN-SPAM, TCPA, GDPR/PECR) — <strong>you alone are responsible for how you contact the businesses you find</strong>;</li>
  <li>scrape, resell or redistribute the Service itself, share one account among many people, or try to bypass plan limits;</li>
  <li>attempt to break, overload or probe the Service's security.</li>
</ul>
<p>We may suspend or end accounts that break these rules, and may refuse refunds in cases of abuse.</p>

<h2>6. Your content and our content</h2>
<p>You keep ownership of anything you enter. We own the Service, its software and design. Lead data comes from third-party public sources and remains subject to their rights; you may use leads for your own business outreach. Part of it is map data © OpenStreetMap contributors and Overture Maps Foundation.</p>

<h2>7. Third-party services</h2>
<p>The Service depends on third parties (for example PayPal for payments, search and map providers, and AI providers). We are not responsible for their outages or changes.</p>

<h2>8. Availability</h2>
<p>We aim for a reliable service but provide it "as is" and "as available". We may change or discontinue features, and will try to give notice of changes that materially affect paid plans.</p>

<h2>9. Limitation of liability</h2>
<p>To the maximum extent permitted by law, we are not liable for indirect or consequential losses (such as lost profits or lost business), and our total liability for any claim is limited to the amount you paid us in the 3 months before the claim arose. Nothing here excludes liability that cannot be excluded by law.</p>

<h2>10. Termination</h2>
<p>You may stop using the Service and cancel at any time. We may suspend or terminate access for breach of these terms or to protect the Service or others.</p>

<h2>11. Changes to these terms</h2>
<p>We may update these terms. If a change is significant we will notify you in the app or by email. Continuing to use the Service after a change means you accept it.</p>
${c.law ? `\n<h2>12. Governing law</h2>\n<p>These terms are governed by the laws of ${e(c.law)}, without regard to conflict-of-law rules.</p>\n` : ''}
<h2>${c.law ? '13' : '12'}. Contact</h2>
<p>Questions about these terms: <a href="mailto:${e(c.email)}">${e(c.email)}</a>.</p>
`;
}

function privacy(c) {
  return `
<h1>Privacy Policy</h1>
<p class="meta">Effective ${e(EFFECTIVE)}</p>

<p>This explains what ${e(c.name)} collects, why, and the choices you have. We keep it simple: we collect what is needed to run the Service and we do not sell your personal data.</p>

<h2>1. What we collect</h2>
<ul>
  <li><strong>Account data:</strong> your email address and a password (stored only as a one-way hash — we cannot read it).</li>
  <li><strong>Usage data:</strong> the searches you run (category, location, radius), the leads returned, and your plan and usage counts.</li>
  <li><strong>Messages:</strong> anything you send us through the contact form, plus the email address you give.</li>
  <li><strong>Guest sessions:</strong> if you try the app without signing up, we create an anonymous temporary account tied to a cookie so your searches can be saved.</li>
  <li><strong>Payment data:</strong> payments are handled by PayPal. We never see or store your card or bank details; we only receive a subscription ID, plan and billing dates.</li>
  <li><strong>Technical data:</strong> basic request data such as IP address, used for security and rate limiting.</li>
</ul>

<h2>2. Cookies</h2>
<p>We use one essential cookie (<code>lh_sid</code>) to keep you logged in. It is not used for advertising or tracking. PayPal and Google Maps may set their own cookies when their buttons or maps load on a page.</p>

<h2>3. How we use it</h2>
<ul>
  <li>to provide the Service, enforce plan limits and process subscriptions;</li>
  <li>to reply to your messages and send essential emails (such as password resets);</li>
  <li>to keep the Service secure and prevent abuse;</li>
  <li>to fix bugs and improve results.</li>
</ul>

<h2>4. Who we share it with (our service providers)</h2>
<p>We share only what is needed, only with providers that help us run the Service:</p>
<ul>
  <li><strong>PayPal</strong> — payment processing.</li>
  <li><strong>Search, maps and data providers</strong> — your search terms and location are sent to providers such as Serper, Google Maps, OpenStreetMap, Overture Maps and Photon (komoot) to find places and businesses and to show maps.</li>
  <li><strong>AI providers</strong> — business information (not your account details) may be sent to AI providers such as OpenAI or DeepSeek to analyse and summarise leads.</li>
  <li><strong>Hosting and email</strong> — our hosting platform and email provider process data on our behalf.</li>
</ul>
<p>We do not sell your personal data. We may disclose information if required by law.</p>

<h2>5. The business information we show you</h2>
<p>Leads are compiled from publicly available sources about businesses. If you are a business owner and want your listing removed from our results, email <a href="mailto:${e(c.email)}">${e(c.email)}</a> and we will act on it.</p>

<h2>6. Retention</h2>
<p>We keep account and search data while your account exists. Unused guest accounts may be removed after a period of inactivity. When you ask us to delete your account, we delete your account, searches and saved leads. We may keep limited billing records for as long as tax and accounting law requires.</p>

<h2>7. Your rights</h2>
<p>Depending on where you live (for example under GDPR or CCPA), you may have the right to access, correct, export or delete your personal data, or object to certain processing. Email <a href="mailto:${e(c.email)}">${e(c.email)}</a> and we will respond within a reasonable time (and within the period required by law).</p>

<h2>8. Security</h2>
<p>Passwords are hashed, connections use HTTPS, and sessions use secure cookies. No system is perfectly secure, so please use a strong, unique password.</p>

<h2>9. Children</h2>
<p>The Service is for businesses and is not directed at anyone under 16. We do not knowingly collect data from children.</p>

<h2>10. International transfers</h2>
<p>Our providers may process data in countries other than your own. We rely on appropriate safeguards where the law requires them.</p>

<h2>11. Changes</h2>
<p>If we change this policy in a significant way, we will tell you in the app or by email.</p>

<h2>12. Contact</h2>
<p>${e(c.name)} — <a href="mailto:${e(c.email)}">${e(c.email)}</a></p>
`;
}

const PAGES = {
  terms:    { title: 'Terms of Service', body: terms },
  privacy:  { title: 'Privacy Policy', body: privacy },
  refunds:  { title: 'Refund & Cancellation Policy', body: refunds },
  missing:  { title: 'Page not found', body: () => '<h1>Page not found</h1>\n<p>This page does not exist, or it has moved. <a href="/">Go to the home page</a>.</p>' },
};

function renderPage(key) {
  const page = PAGES[key];
  if (!page) return null;
  const c = cfg();
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(page.title)} — ${e(c.name)}</title>
<style>
  :root{--bg:#ffffff;--fg:#1c1c24;--dim:#5b5b6b;--accent:#b06a00;--line:#e6e6ee}
  @media(prefers-color-scheme:dark){:root{--bg:#0f0f14;--fg:#ecece6;--dim:#9a9aa8;--accent:#f5a623;--line:#2a2a36}}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.65 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
  .wrap{max-width:760px;margin:0 auto;padding:28px 18px 80px}
  nav{display:flex;flex-wrap:wrap;gap:6px 18px;padding-bottom:18px;border-bottom:1px solid var(--line);margin-bottom:26px;font-size:14px}
  nav a{color:var(--dim);text-decoration:none} nav a:hover,nav a.on{color:var(--accent)}
  h1{font-size:28px;margin:0 0 4px} h2{font-size:18px;margin:28px 0 6px}
  .meta{color:var(--dim);font-size:13px;margin:0 0 22px}
  a{color:var(--accent)} ul{padding-left:22px} li{margin:4px 0}
  code{background:var(--line);padding:1px 5px;border-radius:4px;font-size:14px}
</style></head><body><div class="wrap">
<nav><a href="/">← ${e(c.name)}</a>
<a href="/terms"${key==='terms'?' class="on"':''}>Terms</a>
<a href="/privacy"${key==='privacy'?' class="on"':''}>Privacy</a>
<a href="/refunds"${key==='refunds'?' class="on"':''}>Refunds</a></nav>
${page.body(c)}
</div></body></html>`;
}

module.exports = { renderPage };
