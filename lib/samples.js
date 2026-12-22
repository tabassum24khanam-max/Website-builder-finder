// Free sample websites Claude builds for interested businesses.
const crypto = require('crypto');
const { db } = require('../db');
const { escapeHtml } = require('./mailer');

const MAX_HTML = 800 * 1024;
const sampleFor = (userId, leadId) => db.prepare('SELECT slug, name, updated_at FROM samples WHERE user_id = ? AND lead_id = ?').get(userId, leadId || '');

// Same business, same link: a changed design replaces the old one in place.
function saveSample(userId, lead, html) {
  const old = sampleFor(userId, lead.id), now = Date.now();
  const word = String(lead.name).normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  const slug = old ? old.slug : `${word || 'sample'}-${crypto.randomBytes(5).toString('hex')}`;
  db.prepare(`INSERT INTO samples (slug, user_id, lead_id, name, html, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, lead_id) DO UPDATE SET html = excluded.html, name = excluded.name, updated_at = excluded.updated_at`).run(slug, userId, lead.id, lead.name, html, now, now);
  return slug;
}
const deleteSample = (userId, leadId) => db.prepare('DELETE FROM samples WHERE user_id = ? AND lead_id = ?').run(userId, leadId).changes > 0;

// Every sample says what it is, so nobody mistakes it for the real business.
function render(slug) {
  const s = db.prepare('SELECT name, html FROM samples WHERE slug = ?').get(String(slug));
  if (!s) return null;
  const bar = `<div dir="auto" style="all:initial;display:block;padding:10px 14px;background:#111;color:#fff;font:14px/1.4 system-ui,sans-serif;text-align:center">Sample design made for ${escapeHtml(s.name)}. Not their official website.</div>`;
  const at = s.html.toLowerCase().lastIndexOf('</body>');
  return at < 0 ? s.html + bar : s.html.slice(0, at) + bar + s.html.slice(at);
}
module.exports = { MAX_HTML, sampleFor, saveSample, deleteSample, render };
