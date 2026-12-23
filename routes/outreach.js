// Messages page (owner only). The app prepares each message; the owner sends it,
// or approves it for Claude to send from the owner's own WhatsApp Web. The
// server itself never sends anything.
const express = require('express');
const { q } = require('../db');
const { requireOwner } = require('../middleware/auth');
const { leadDigits, fill, toTemplate, language, DEFAULTS } = require('../lib/outreach');
const flow = require('../lib/outreach-flow');
const { chatWebLink, SKIP_MS, getRow, allRows, candidates, leadFor, settingsOf, setSetting, storeSettings } = flow;
const { sampleFor } = require('../lib/samples');

const QUEUE_SIZE = 30;
const senderSeen = new Map(); // user → when their laptop's sender last asked for work
const card = (lead, settings) => ({ lead_id: lead.id, name: lead.name, concern: flow.concern(lead), maps_url: lead.maps_url, message: (lead.outreach_message || '').trim() || fill('pitch', lead, settings) });

const router = express.Router();
router.use(requireOwner);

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
    if (queue.length < QUEUE_SIZE) queue.push({ ...card(lead, settings), phone, category: lead.category, city: lead.city, score: lead.ai_score,
      checked: !!lead.claude_checked_at, why: lead.claude_checked_at ? lead.ai_reasoning : null, personal: !!(lead.outreach_message || '').trim() });
  }
  const withSample = r => ({ ...r, sample: (sampleFor(req.user.id, r.lead_id) || {}).slug || null });
  const pick = (...states) => rows.filter(r => states.includes(r.state));
  res.json({
    settings: { name: settings.name || '', facts: settings.facts || '', ...Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, settings[k] || DEFAULTS[k]])) },
    queue,
    queueTotal: waiting,
    landline,
    offers: pick('offer_ready').map(r => ({ ...r, message: fill('offer', r, settings) })),
    awaiting: pick('sent', 'offer_sent'),
    interested: pick('interested').map(withSample),
    readyToPay: pick('ready_to_pay').map(withSample),
    approved: pick('approved', 'offer_approved'),
    unfinished: pick('sending', 'offer_sending'),
    sending: flow.sendStatus(req.user.id),
    held: flow.heldBack(rows),
    senderOn: now - (senderSeen.get(req.user.id) || 0) < 3 * 60000,
    counts: {
      today: rows.reduce((n, r) => n + (r.sent_at >= since) + (r.offer_sent_at >= since), 0),
      replied: rows.filter(r => r.replied_at).length,
      interested: pick('interested', 'ready_to_pay', 'won').length,
      won: pick('won').length,
    },
  });
});

router.put('/settings', (req, res) => {
  const cur = settingsOf(req.user);
  for (const k of ['name', 'facts', ...Object.keys(DEFAULTS)]) {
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

const answer = (res, r) => (r.ok ? res.json({ success: true }) : res.status(r.status).json({ error: r.error }));

router.post('/mark', (req, res) => answer(res, flow.mark(req.user.id, req.body || {})));

// A message Claude wrote for one business: an edit stays with that business.
router.put('/message', (req, res) => {
  const { lead_id, text } = req.body || {};
  const lead = lead_id && leadFor.get(String(lead_id), req.user.id);
  if (!lead) return res.status(404).json({ error: 'Not found' });
  if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'The message is empty.' });
  q.updateLead.run({ id: lead.id, status: lead.status, notes: lead.notes, outreach_message: text.trim().slice(0, 1500) });
  res.json({ success: true });
});

// Businesses picked by hand in All Leads: what each would get, or why it can't.
router.post('/preview', (req, res) => {
  const ids = (Array.isArray(req.body && req.body.lead_ids) ? req.body.lead_ids : []).slice(0, 500);
  const settings = settingsOf(req.user), items = [], blocked = [], used = new Set();
  for (const id of ids) {
    const lead = leadFor.get(String(id), req.user.id);
    if (!lead) continue;
    const phone = leadDigits(lead), row = phone && getRow.get(req.user.id, phone);
    const why = !phone ? 'No mobile number' : lead.website ? 'Has a website' : used.has(phone) ? 'Same number as another one'
      : row && row.state !== 'skipped' ? (/^approved$|sending$/.test(row.state) ? 'Already waiting to send' : 'Already messaged') : null;
    if (phone) used.add(phone);
    if (why) blocked.push({ name: lead.name, why }); else items.push({ ...card(lead, settings), phone });
  }
  res.json({ name: settings.name || '', items: items.slice(0, QUEUE_SIZE), more: Math.max(0, items.length - QUEUE_SIZE), blocked });
});

// "Claude may send this." The page posts the exact text the owner was shown.
router.post('/approve', (req, res) => {
  const items = Array.isArray(req.body && req.body.items) ? req.body.items.slice(0, QUEUE_SIZE) : [];
  if (!items.length) return res.status(400).json({ error: 'Nothing to approve.' });
  const results = items.map(i => flow.approve(req.user.id, i || {}));
  const approved = results.filter(r => r.ok).length;
  if (!approved) return res.status(results[0].status).json({ error: results[0].error });
  res.json({ success: true, approved, failed: results.length - approved });
});

router.post('/take-back-all', (req, res) => res.json({ success: true, count: flow.takeBackAll(req.user.id) }));

// Claude stopped half way; the owner looked in the chat and says what happened.
router.post('/settle', (req, res) => {
  const { phone, sent } = req.body || {};
  answer(res, flow.finishSend(req.user.id, { phone, result: sent === true ? 'sent' : 'not_sent' }));
});
router.post('/limit', (req, res) => answer(res, flow.setLimit(req.user.id, req.body && req.body.limit)));
router.post('/pause', (req, res) => { const b = req.body || {}; flow.setPaused(req.user.id, b.paused ? (typeof b.reason === 'string' && b.reason) || 'You paused it.' : null); res.json({ success: true }); });

// The free backup sender (sender/): a small add-on in the owner's own Chrome
// that uses their login here and follows the same limits as Claude.
router.get('/sender/download', (req, res) => {
  res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="leadhunter-sender.zip"' }).send(require('../lib/sender-zip').senderZip(require('./oauth').baseUrl(req)));
});
// The sender asks this every minute, so what the owner approves on their phone
// goes out from the laptop without anyone touching it.
router.get('/sender/ready', (req, res) => { senderSeen.set(req.user.id, Date.now()); res.json({ ready: flow.sendReady(req.user.id) }); });
router.post('/sender/next', (req, res) => {
  if (allRows.all(req.user.id).some(r => /sending$/.test(r.state))) return res.status(409).json({ error: 'One message was started but not confirmed. Answer "Did this one send?" in LeadHunter first.' });
  const r = flow.startSend(req.user.id);
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  res.json({ name: r.row.name, phone: r.row.phone, message: r.row.message, link: chatWebLink(r.row) });
});
router.post('/sender/done', (req, res) => answer(res, flow.finishSend(req.user.id, req.body || {})));

module.exports = router;
