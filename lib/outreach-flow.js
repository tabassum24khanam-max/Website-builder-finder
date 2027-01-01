// The path a business takes through the Messages page, shared by the page
// itself and the Claude connection so both obey the same limits.
//
// Claude can only send what the owner approved in the app: approving is a page
// action with no equivalent for Claude, and the approved text is frozen.
const { db, q } = require('../db');
const { leadDigits, DEFAULTS } = require('./outreach');

const SKIP_MS = 7 * 86400000;
const LIMITS = [10, 20, 30]; // what the owner can pick; more than this gets numbers banned
const DAILY_LIMIT = Math.max(1, Math.min(30, parseInt(process.env.OUTREACH_DAILY_LIMIT, 10) || 10));
const LEAD_STATUS = { sent: 'contacted', interested: 'replied', ready_to_pay: 'replied', offer_ready: 'replied', offer_sent: 'replied', won: 'converted', stopped: 'rejected' };
// Which step may follow which. Anything else is refused, so a double tap or a
// stale tab can never message a business a third time.
const FROM = {
  sent: [undefined, 'skipped'],
  skipped: [undefined, 'skipped'],
  interested: ['sent', 'offer_sent', 'no_reply', 'ready_to_pay'],
  ready_to_pay: ['sent', 'offer_sent', 'no_reply', 'interested'],
  offer_ready: ['sent', 'no_reply'],
  offer_sent: ['offer_ready'],
  no_reply: ['sent', 'offer_sent'],
  won: ['interested', 'ready_to_pay'],
  stopped: [undefined, 'skipped', 'approved', 'sending', 'sent', 'interested', 'ready_to_pay', 'offer_ready', 'offer_approved', 'offer_sending', 'offer_sent', 'no_reply', 'unreachable'],
};

const getRow = db.prepare('SELECT * FROM outreach WHERE user_id = ? AND phone = ?');
const allRows = db.prepare('SELECT * FROM outreach WHERE user_id = ? ORDER BY updated_at DESC');
const saveStmt = db.prepare(`INSERT INTO outreach (user_id, phone, lead_id, name, country, state, sent_at, offer_sent_at, replied_at, updated_at, message, approved_at, claimed_at, note)
  VALUES (@user_id, @phone, @lead_id, @name, @country, @state, @sent_at, @offer_sent_at, @replied_at, @updated_at, @message, @approved_at, @claimed_at, @note)
  ON CONFLICT(user_id, phone) DO UPDATE SET lead_id=@lead_id, name=@name, country=@country, state=@state, sent_at=@sent_at,
    offer_sent_at=@offer_sent_at, replied_at=@replied_at, updated_at=@updated_at, message=@message, approved_at=@approved_at, claimed_at=@claimed_at, note=@note`);
const BLANK = { sent_at: null, offer_sent_at: null, replied_at: null, message: null, approved_at: null, claimed_at: null, note: null };
const save = row => saveStmt.run({ ...BLANK, ...row });
const remove = db.prepare('DELETE FROM outreach WHERE user_id = ? AND phone = ?');
// Businesses Claude has checked come first: their score is real judgement.
const candidates = db.prepare(`SELECT leads.*, searches.country FROM leads JOIN searches ON leads.search_id = searches.id
  WHERE searches.user_id = ? AND leads.status = 'new' AND (leads.website IS NULL OR leads.website = '')
    AND (leads.possible_website IS NULL OR leads.possible_website = '')
  ORDER BY leads.claude_checked_at IS NOT NULL DESC, leads.ai_score DESC, leads.review_count DESC, leads.scraped_at DESC`);
const leadFor = db.prepare(`SELECT leads.*, searches.country FROM leads JOIN searches ON leads.search_id = searches.id
  WHERE leads.id = ? AND searches.user_id = ?`);

function settingsOf(user) { try { return JSON.parse(user.outreach_json) || {}; } catch (_) { return {}; } }

function setSetting(cur, k, value) {
  const v = value.trim().slice(0, k === 'name' ? 80 : 1500);
  if (v && v !== DEFAULTS[k]) cur[k] = v; else delete cur[k]; // cleared → back to the default
}
function storeSettings(userId, cur) { db.prepare('UPDATE users SET outreach_json = ? WHERE id = ?').run(JSON.stringify(cur), userId); }

const refuse = (status, error) => ({ status, error });
const setLead = (userId, id, status) => {
  const l = id && leadFor.get(id, userId);
  if (l && status) q.updateLead.run({ id: l.id, status, notes: l.notes, outreach_message: l.outreach_message });
};
const newRow = (userId, phone, lead) => ({ ...BLANK, user_id: userId, phone, lead_id: lead.id, name: lead.name, country: lead.country });

const mark = db.transaction((userId, { state, lead_id, phone: rawPhone, note }) => {
  const lead = lead_id ? leadFor.get(String(lead_id), userId) : null;
  const phone = lead ? leadDigits(lead) : String(rawPhone || '');
  const row = phone ? getRow.get(userId, phone) : undefined;
  if (!phone || (!lead && !row)) return refuse(404, 'Not found');
  const now = Date.now();

  if (state === 'undo') { // "I didn't press send"
    if (row && row.state === 'sent') { remove.run(userId, phone); setLead(userId, row.lead_id, 'new'); return { ok: true }; }
    if (row && row.state === 'offer_sent') { save({ ...row, state: 'offer_ready', offer_sent_at: null, updated_at: now }); return { ok: true }; }
    return refuse(409, 'Nothing to undo.');
  }
  if (state === 'unapprove') {
    if (row && row.state === 'approved') { remove.run(userId, phone); return { ok: true }; }
    if (row && row.state === 'offer_approved') { save({ ...row, state: 'offer_ready', message: null, approved_at: null, updated_at: now }); return { ok: true }; }
    return refuse(409, 'Claude already started on this one. Refresh the page.');
  }
  if (!Object.hasOwn(FROM, state)) return refuse(400, 'Unknown step.');
  if (!FROM[state].includes(row && row.state)) return refuse(409, 'This business was already handled. Refresh the page.');

  const next = row ? { ...row } : newRow(userId, phone, lead);
  next.state = state; next.updated_at = now;
  if (typeof note === 'string' && note.trim()) next.note = note.trim().slice(0, 500);
  if (state === 'sent') next.sent_at = now;
  if (state === 'offer_sent') next.offer_sent_at = now;
  if (['interested', 'ready_to_pay', 'offer_ready'].includes(state) || (state === 'stopped' && next.sent_at)) next.replied_at = next.replied_at || now;
  save(next);
  setLead(userId, next.lead_id, LEAD_STATUS[state]);
  return { ok: true, row: next };
});

// ── Claude sending ───────────────────────────────────────────────────────────
const approve = db.transaction((userId, { lead_id, phone: rawPhone, message }) => {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text || text.length > 1500) return refuse(400, 'The message is empty or too long.');
  if (text.includes('\uFFFD')) return refuse(400, 'The business name has broken letters in it. Fix the message first.');
  if (/\{(me|business)\}/.test(text)) return refuse(400, 'The message still has a {name} placeholder in it.');
  const lead = lead_id ? leadFor.get(String(lead_id), userId) : null;
  const phone = lead ? leadDigits(lead) : String(rawPhone || '');
  const row = phone ? getRow.get(userId, phone) : undefined;
  const now = Date.now();
  if (row && row.state === 'offer_ready') { save({ ...row, state: 'offer_approved', message: text, approved_at: now, updated_at: now }); return { ok: true }; }
  if (!lead || !phone) return refuse(404, 'Not found');
  if (row && row.state !== 'skipped') return refuse(409, 'This business was already handled. Refresh the page.');
  save({ ...(row || newRow(userId, phone, lead)), lead_id: lead.id, name: lead.name, country: lead.country, state: 'approved', message: text, approved_at: now, updated_at: now });
  return { ok: true };
});

// Everything sent in the last 24 hours counts, whoever pressed send.
function sendStatus(userId) {
  const rows = allRows.all(userId), since = Date.now() - 864e5;
  const sent = rows.reduce((n, r) => n + (r.sent_at >= since) + (r.offer_sent_at >= since), 0);
  const u = q.getUserById.get(userId), paused = settingsOf(u).paused || null;
  const limit = LIMITS.includes(settingsOf(u).limit) ? settingsOf(u).limit : DAILY_LIMIT;
  return { limit, sentLast24h: sent, left: Math.max(0, limit - sent), paused, approved: rows.filter(r => /^(offer_)?approved$/.test(r.state)).length };
}
function setLimit(userId, n) {
  if (!LIMITS.includes(n)) return refuse(400, 'Pick 10, 20 or 30.');
  const cur = settingsOf(q.getUserById.get(userId));
  cur.limit = n; storeSettings(userId, cur);
  return { ok: true };
}
function setPaused(userId, reason) {
  const cur = settingsOf(q.getUserById.get(userId));
  if (reason) cur.paused = String(reason).slice(0, 300); else delete cur.paused;
  storeSettings(userId, cur);
}

// Claim one approved message. Only one can be out at a time: if Claude stops
// half way, that one must be settled (by looking in the chat) before another.
const startSend = db.transaction((userId, wantedPhone) => {
  const st = sendStatus(userId);
  if (st.paused) return refuse(409, `Sending is paused: ${st.paused} The owner can resume it on the Messages page.`);
  const rows = allRows.all(userId);
  const open = rows.find(r => /sending$/.test(r.state));
  if (open) return refuse(409, `${open.name} (+${open.phone}) was started but never finished. Open that chat, look whether the message is there, then call finish_send with sent or not_sent.`);
  if (!st.left) return refuse(429, `The limit of ${st.limit} new messages in 24 hours is reached. Stop here and continue tomorrow.`);
  const ready = rows.filter(r => /^(offer_)?approved$/.test(r.state) && (!wantedPhone || r.phone === wantedPhone)).sort((a, b) => a.approved_at - b.approved_at);
  if (!ready.length) return refuse(404, 'Nothing is approved. The owner approves messages on the Messages page.');
  const row = ready[0];
  save({ ...row, state: row.state === 'approved' ? 'sending' : 'offer_sending', claimed_at: Date.now(), updated_at: Date.now() });
  return { ok: true, row, left: st.left };
});

const finishSend = db.transaction((userId, { phone, result, detail }) => {
  const row = getRow.get(userId, String(phone || ''));
  if (!row || !/sending$/.test(row.state)) return refuse(409, 'That message was not started, or is already finished.');
  const offer = row.state === 'offer_sending', now = Date.now();
  const next = { ...row, claimed_at: null, updated_at: now };
  if (result === 'sent') {
    next.state = offer ? 'offer_sent' : 'sent'; next[offer ? 'offer_sent_at' : 'sent_at'] = now;
    save(next); setLead(userId, row.lead_id, LEAD_STATUS[next.state]);
  } else if (result === 'not_on_whatsapp') {
    save({ ...next, state: 'unreachable' });
  } else if (result === 'not_sent' || result === 'warning') {
    save({ ...next, state: offer ? 'offer_approved' : 'approved' });
    if (result === 'warning') setPaused(userId, `WhatsApp showed a warning${detail ? ` ("${String(detail).slice(0, 200)}")` : ''}.`);
  } else return refuse(400, 'Unknown result.');
  return { ok: true };
});

// Why the owner should look at a business before messaging it, or null.
function concern(lead) {
  if (/\uFFFD/.test(lead.name || '')) return 'The name has broken letters';
  if (lead.phone_source === 'map' && !lead.claude_checked_at) return 'Not looked up on Google yet';
  if (lead.phone_source !== 'listing' && lead.phone_source !== 'checked' && !lead.claude_checked_at) return 'Number not confirmed';
  return null;
}
// Approvals from before the sender could start by itself were given for sending
// by hand, so they never start it. "Send now" still sends them.
const AUTO_SINCE = Date.parse(process.env.AUTO_SEND_SINCE || '2026-12-22T23:49:00Z');
const takeBackAll = db.transaction(userId => allRows.all(userId).filter(r => /^(offer_)?approved$/.test(r.state) && mark(userId, { phone: r.phone, state: 'unapprove' }).ok).length);
// How many messages the laptop's sender may start on right now.
const heldBack = rows => rows.some(r => /^(offer_)?approved$/.test(r.state) && r.approved_at < AUTO_SINCE);
function sendReady(userId) {
  const st = sendStatus(userId), rows = allRows.all(userId);
  if (st.paused || rows.some(r => /sending$/.test(r.state))) return 0;
  const waiting = rows.filter(r => /^(offer_)?approved$/.test(r.state));
  return heldBack(rows) ? 0 : Math.min(waiting.length, st.left);
}

const chatWebLink = row => `https://web.whatsapp.com/send?phone=${row.phone}&text=${encodeURIComponent(row.message)}`;

module.exports = { takeBackAll, heldBack, concern, sendReady, chatWebLink, SKIP_MS, DAILY_LIMIT, getRow, allRows, candidates, leadFor, settingsOf, setSetting, storeSettings, mark, approve, sendStatus, setLimit, setPaused, startSend, finishSend };
