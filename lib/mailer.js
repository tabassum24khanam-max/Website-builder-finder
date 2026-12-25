// One place for outgoing email. Used by the contact form, password reset,
// admin replies and the Serper low-key alert, so there's exactly one sender
// config and every message goes through the same escaping rules.
//
// Two ways to send:
//  • BREVO_API_KEY: Brevo over HTTPS. Railway blocks the ordinary mail ports
//    below its Pro plan, so this is the one that works there.
//  • GMAIL_APP_PASSWORD: Gmail over SMTP, for hosts that allow it.
const nodemailer = require('nodemailer');

const MAIL_USER = process.env.MAIL_FROM_ADDRESS || process.env.GMAIL_USER || 'azk40772@gmail.com';
const FROM_NAME = 'LeadHunter AI';
const brevoKey = () => (process.env.BREVO_API_KEY || '').trim();

let transporter = null;
function gmail() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: MAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
    });
  }
  return transporter;
}

async function brevo(path, body) {
  const res = await fetch('https://api.brevo.com/v3' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'api-key': brevoKey(), accept: 'application/json', ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (res.ok) return;
  const reply = await res.json().catch(() => ({}));
  throw Object.assign(new Error(`Brevo: ${reply.message || 'HTTP ' + res.status}`), { status: res.status });
}

function mailConfigured() { return !!(brevoKey() || process.env.GMAIL_APP_PASSWORD); }

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

// What the last attempt told us: null until the first one. A customer is only
// told "check your inbox" while mail is known, or still assumed, to work.
let state = { ok: null, error: null, at: 0 };
function note(error) {
  const blocked = error && !brevoKey() && /timeout|timed out|ECONN|ENETUNREACH|EHOSTUNREACH|ESOCKET/i.test(`${error.code} ${error.message}`);
  state = { ok: !error, at: Date.now(), error: !error ? null : blocked
    ? 'This server cannot reach Gmail. Railway blocks it below the Pro plan. Use BREVO_API_KEY instead (see HANDOFF.md).' : error.message };
  return state;
}
const mailWorks = () => mailConfigured() && state.ok !== false;

// Signs in to the mail service without sending anything. Remembered for 10
// minutes so opening the Owner page doesn't repeat it.
async function checkMail() {
  if (!mailConfigured()) return { ok: false, error: 'Not set up yet.' };
  if (state.ok !== null && Date.now() - state.at < 10 * 60 * 1000) return state;
  try { await (brevoKey() ? brevo('/account') : gmail().verify()); return note(null); }
  catch (e) { return note(e); }
}

// Resolves { ok, error }. Never throws — callers decide what a failed send
// means (a password reset must tell the owner; a contact-form notification
// must not fail the user's request).
async function sendMail({ to, subject, text, html, replyTo }) {
  if (!mailConfigured()) return { ok: false, error: 'Email is not set up (add BREVO_API_KEY in Railway).' };
  try {
    if (brevoKey()) {
      await brevo('/smtp/email', {
        sender: { name: FROM_NAME, email: MAIL_USER }, to: [{ email: to }], subject,
        textContent: text, ...(html && { htmlContent: html }), ...(replyTo && { replyTo: { email: replyTo } }),
      });
    } else await gmail().sendMail({ from: `"${FROM_NAME}" <${MAIL_USER}>`, to, subject, text, html, replyTo });
    note(null);
    return { ok: true };
  } catch (e) {
    console.error('Email send failed:', e.message);
    // A bad address on their side says nothing about our mail service.
    const theirs = e.code === 'EENVELOPE' || (e.status === 400 && !/sender/i.test(e.message));
    return { ok: false, error: theirs ? e.message : note(e).error };
  }
}

module.exports = { sendMail, mailConfigured, mailWorks, checkMail, escapeHtml, MAIL_USER };
