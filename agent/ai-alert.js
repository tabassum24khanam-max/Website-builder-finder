// Warns the owner when AI usage spikes — the "something is burning my DeepSeek
// credit" alarm. Checked after every AI request (one cheap indexed query),
// alerts at most once per hour. Thresholds are Railway variables:
//   AI_ALERT_TOKENS_PER_HOUR    default 3,000,000 tokens in the last hour
//   AI_ALERT_REQUESTS_PER_HOUR  default 300 requests in the last hour
// The alert goes to the server log (Railway Logs) and, if email is set up, to
// OWNER_EMAIL. It never blocks or slows a search.
let lastAlertAt = 0;
let lastCheckAt = 0;

function num(name, def) {
  const v = parseInt(process.env[name], 10);
  return Number.isFinite(v) && v > 0 ? v : def;
}

function check() {
  const now = Date.now();
  if (now - lastCheckAt < 15000) return; // at most every 15s
  lastCheckAt = now;
  if (now - lastAlertAt < 3600 * 1000) return;
  const { aiTokensSince, aiUsageSince } = require('../db');
  const hour = aiTokensSince(now - 3600 * 1000);
  const tokLimit = num('AI_ALERT_TOKENS_PER_HOUR', 3000000);
  const reqLimit = num('AI_ALERT_REQUESTS_PER_HOUR', 300);
  if (hour.tokens < tokLimit && hour.requests < reqLimit) return;
  lastAlertAt = now;
  const byFeature = aiUsageSince(now - 3600 * 1000).map(f => `${f.feature}: ${f.requests} requests, ${((f.prompt_tokens || 0) + (f.completion_tokens || 0)).toLocaleString()} tokens`).join('\n');
  const msg = `LeadHunter AI usage spike: ${hour.requests} AI requests and ${hour.tokens.toLocaleString()} tokens in the last hour (alert limits: ${reqLimit} requests / ${tokLimit.toLocaleString()} tokens).\n\n${byFeature}\n\nSee Owner → AI usage for the hourly breakdown.`;
  console.warn('🚨 ' + msg.replace(/\n+/g, ' | '));
  const { ownerEmail } = require('../middleware/auth');
  const { sendMail, mailConfigured } = require('../lib/mailer');
  if (ownerEmail() && mailConfigured()) {
    sendMail({ to: ownerEmail(), subject: '🚨 LeadHunter: AI usage spike', text: msg }).catch(() => {});
  }
}

module.exports = { check, _reset: () => { lastAlertAt = 0; lastCheckAt = 0; } };
