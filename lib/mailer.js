// One place for outgoing email. Used by the contact form, password reset,
// admin replies and the Serper low-key alert, so there's exactly one sender
// config and every message goes through the same escaping rules.
const nodemailer = require('nodemailer');

const MAIL_USER = process.env.MAIL_FROM_ADDRESS || process.env.GMAIL_USER || 'azk40772@gmail.com';

let transporter = null;
function getTransporter() {
  if (!process.env.GMAIL_APP_PASSWORD) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      service: 'gmail',
      auth: { user: MAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
    });
  }
  return transporter;
}

function mailConfigured() { return !!process.env.GMAIL_APP_PASSWORD; }

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

// Resolves { ok, error }. Never throws — callers decide what a failed send
// means (a password reset must tell the owner in the log; a contact-form
// notification must not fail the user's request).
async function sendMail({ to, subject, text, html, replyTo }) {
  const t = getTransporter();
  if (!t) return { ok: false, error: 'Email is not configured (GMAIL_APP_PASSWORD not set).' };
  try {
    await t.sendMail({ from: `"LeadHunter AI" <${MAIL_USER}>`, to, subject, text, html, replyTo });
    return { ok: true };
  } catch (e) {
    console.error('Email send failed:', e.message);
    return { ok: false, error: e.message };
  }
}

module.exports = { sendMail, mailConfigured, escapeHtml, MAIL_USER };
