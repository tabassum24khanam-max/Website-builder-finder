// Messages page (owner only). The app prepares each message; the owner opens
// it and presses send. Nothing here sends anything on its own.
const express = require('express');
const { db, q } = require('../db');
const { requireOwner } = require('../middleware/auth');
const { leadDigits, fill, toTemplate, language, DEFAULTS } = require('../lib/outreach');

const router = express.Router();
router.use(requireOwner);

const SKIP_MS = 7 * 86400000;
const QUEUE_SIZE = 15;
const LEAD_STATUS = { sent: 'contacted', interested: 'replied', offer_ready: 'replied', offer_sent: 'replied', won: 'converted', stopped: 'rejected' };
// Which step may follow which. Anything else is refused, so a double tap or a
// stale tab can never message a business a third time.
const FROM = {
  sent: [undefined, 'skipped'],
  skipped: [undefined, 'skipped'],
  interested: ['sent', 'offer_sent', 'no_reply'],
  offer_ready: ['sent'],
  offer_sent: ['offer_ready'],
  no_reply: ['sent', 'offer_sent'],
  won: ['interested'],
  stopped: [undefined, 'skipped', 'sent', 'interested', 'offer_ready', 'offer_sent', 'no_reply'],
};

const getRow = db.prepare('SELECT * FROM outreach WHERE user_id = ? AND phone = ?');
const allRows = db.prepare('SELECT * FROM outreach WHERE user_id = ? ORDER BY updated_at DESC');
const save = db.prepare(`INSERT INTO outreach (user_id, phone, lead_id, name, country, state, sent_at, offer_sent_at, replied_at, updated_at)
  VALUES (@user_id, @phone, @lead_id, @name, @country, @state, @sent_at, @offer_sent_at, @replied_at, @updated_at)
  ON CONFLICT(user_id, phone) DO UPDATE SET lead_id=@lead_id, name=@name, country=@country, state=@state, sent_at=@sent_at,
    offer_sent_at=@offer_sent_at, replied_at=@replied_at, updated_at=@updated_at`);
const remove = db.prepare('DELETE FROM outreach WHERE user_id = ? AND phone = ?');
const candidates = db.prepare(`SELECT leads.*, searches.country FROM leads JOIN searches ON leads.search_id = searches.id
  WHERE searches.user_id = ? AND leads.status = 'new' AND (leads.website IS NULL OR leads.website = '')
    AND (leads.possible_website IS NULL OR leads.possible_website = '')
  ORDER BY leads.ai_score DESC, leads.review_count DESC, leads.scraped_at DESC`);
const leadFor = db.prepare(`SELECT leads.*, searches.country FROM leads JOIN searches ON leads.search_id = searches.id
  WHERE leads.id = ? AND searches.user_id = ?`);

function settingsOf(user) { try { return JSON.parse(user.outreach_json) || {}; } catch (_) { return {}; } }

function setSetting(cur, k, value) {
  const v = value.trim().slice(0, k === 'name' ? 80 : 1500);
  if (v && v !== DEFAULTS[k]) cur[k] = v; else delete cur[k]; // cleared → back to the default
}
function storeSettings(userId, cur) { db.prepare('UPDATE users SET outreach_json = ? WHERE id = ?').run(JSON.stringify(cur), userId); }

router.get('/', (req, res) => {
  const settings = settingsOf(req.user);
  const rows = allRows.all(req.user.id);
  const byPhone = new Map(rows.map(r => [r.phone, r]));
  const since = Number(req.query.since) || new Date().setHours(0, 0, 0, 0);
  const now = Date.now();

  const queue = []; const used = new Set(); let waiting = 0; let landline = 0;
  for (const lead of candidates.all(req.user.id)) {
    const phone = leadDigits(lead);
    if (!phone) { if (lead.phone || lead.owner_phone) landline++; continue; }
    if (used.has(phone)) continue;
    used.add(phone);
    const row = byPhone.get(phone);
    if (row && !(row.state === 'skipped' && now - row.updated_at > SKIP_MS)) continue;
    waiting++;
    if (queue.length < QUEUE_SIZE) queue.push({ lead_id: lead.id, phone, name: lead.name, category: lead.category, city: lead.city, score: lead.ai_score, message: fill('pitch', lead, settings) });
  }
  const pick = (...states) => rows.filter(r => states.includes(r.state));
  res.json({
    settings: { name: settings.name || '', ...Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, settings[k] || DEFAULTS[k]])) },
    queue,
    queueTotal: waiting,
    landline,
    offers: pick('offer_ready').map(r => ({ ...r, message: fill('offer', r, settings) })),
    awaiting: pick('sent', 'offer_sent'),
    interested: pick('interested'),
    counts: {
      today: rows.reduce((n, r) => n + (r.sent_at >= since) + (r.offer_sent_at >= since), 0),
      replied: rows.filter(r => r.replied_at).length,
      interested: pick('interested', 'won').length,
      won: pick('won').length,
    },
  });
});

router.put('/settings', (req, res) => {
  const cur = settingsOf(req.user);
  for (const k of ['name', ...Object.keys(DEFAULTS)]) {
    if (typeof req.body[k] === 'string') setSetting(cur, k, req.body[k]);
  }
  storeSettings(req.user.id, cur);
  res.json({ success: true });
});

// The message was edited on one business's card: remember it for all of them.
router.put('/template', (req, res) => {
  const { kind, text, lead_id, phone } = req.body;
  if (!['pitch', 'offer'].includes(kind) || typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'The message is empty.' });
  const biz = (lead_id && leadFor.get(String(lead_id), req.user.id)) || getRow.get(req.user.id, String(phone || ''));
  if (!biz) return res.status(404).json({ error: 'Not found' });
  const cur = settingsOf(req.user);
  const key = `${kind}_${language(biz)}`;
  setSetting(cur, key, toTemplate(text, biz, cur));
  storeSettings(req.user.id, cur);
  const template = cur[key] || DEFAULTS[key];
  res.json({ success: true, key, template, hasBusiness: template.includes('{business}') });
});

router.post('/mark', (req, res) => {
  const { state, lead_id } = req.body;
  const lead = lead_id ? leadFor.get(String(lead_id), req.user.id) : null;
  const phone = lead ? leadDigits(lead) : String(req.body.phone || '');
  const row = phone ? getRow.get(req.user.id, phone) : undefined;
  if (!phone || (!lead && !row)) return res.status(404).json({ error: 'Not found' });

  const setLead = (id, status) => {
    const l = id && leadFor.get(id, req.user.id);
    if (l && status) q.updateLead.run({ id: l.id, status, notes: l.notes, outreach_message: l.outreach_message });
  };

  if (state === 'undo') { // "I didn't press send"
    if (row && row.state === 'sent') { remove.run(req.user.id, phone); setLead(row.lead_id, 'new'); return res.json({ success: true }); }
    if (row && row.state === 'offer_sent') { save.run({ ...row, state: 'offer_ready', offer_sent_at: null, updated_at: Date.now() }); return res.json({ success: true }); }
    return res.status(409).json({ error: 'Nothing to undo.' });
  }
  if (!Object.hasOwn(FROM, state)) return res.status(400).json({ error: 'Unknown step.' });
  if (!FROM[state].includes(row && row.state)) return res.status(409).json({ error: 'This business was already handled. Refresh the page.' });

  const now = Date.now();
  const next = row ? { ...row } : { user_id: req.user.id, phone, lead_id: lead.id, name: lead.name, country: lead.country, sent_at: null, offer_sent_at: null, replied_at: null };
  next.state = state; next.updated_at = now;
  if (state === 'sent') next.sent_at = now;
  if (state === 'offer_sent') next.offer_sent_at = now;
  if (state === 'interested' || state === 'offer_ready' || (state === 'stopped' && next.sent_at)) next.replied_at = next.replied_at || now;
  save.run(next);
  setLead(next.lead_id, LEAD_STATUS[state]);
  res.json({ success: true });
});

module.exports = router;
