const $ = id => document.getElementById(id);
const wait = ms => new Promise(r => setTimeout(r, ms));
const say = t => { $('now').textContent = t; };
const note = t => { const li = document.createElement('li'); li.textContent = t; $('log').append(li); };
$('app').href = APP;
let stopping = false, running = false, tabId = null;

// Uses the login you already have in this Chrome. No password or key is stored here.
async function api(path, body) {
  let r;
  try { r = await fetch(APP + '/api/outreach' + path, { method: body ? 'POST' : 'GET', credentials: 'include', headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); }
  catch (_) { throw new Error('Could not reach your app. Check the internet connection.'); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw new Error('Log in to LeadHunter in this Chrome with your owner account, then reload this page.');
  if (!r.ok) throw Object.assign(new Error(d.error || 'Your app had a problem. Try again.'), { status: r.status });
  return d;
}
const done = (phone, result, detail) => api('/sender/done', { phone, result, detail });
async function inTab(func, ...args) {
  try { return (await chrome.scripting.executeScript({ target: { tabId }, func, args }))[0].result; } catch (_) { return null; }
}
async function open(url) {
  if (tabId !== null) { try { await chrome.tabs.update(tabId, { url, active: true }); return; } catch (_) { tabId = null; } }
  tabId = (await chrome.tabs.create({ url, active: true })).id;
}

const INVALID = /invalid|isn.t on whatsapp|not on whatsapp|غير صالح|غير صحيح|ليس على واتساب/i;
const WARNING = /restrict|banned|spam|suspend|violat|unusual|terms of service|not allowed|تقييد|حظر|محظور|مخالف|شروط الخدمة/i;

// Returns 'sent', 'skipped' (no WhatsApp), or throws to stop the whole run.
async function sendOne(m) {
  await open(m.link);
  let s, dialogSince = 0;
  const until = Date.now() + 90 * SECOND;
  for (;;) { // wait for the chat to open with the text in it
    await wait(SECOND);
    s = await inTab(look, m.message);
    if (s && s.dialog && WARNING.test(s.dialog)) { await done(m.phone, 'warning', s.dialog); throw new Error('WhatsApp showed a warning, so everything is paused: ' + s.dialog); }
    if (s && s.dialog && INVALID.test(s.dialog)) { await done(m.phone, 'not_on_whatsapp'); return 'skipped'; }
    if (s && s.login) { await done(m.phone, 'not_sent'); throw new Error('WhatsApp Web is not linked. Scan the code with your phone, then press Start.'); }
    if (s && s.box && s.typed && !s.dialog) break;
    dialogSince = s && s.dialog ? dialogSince || Date.now() : 0;
    if (dialogSince && Date.now() - dialogSince > 20 * SECOND) { await done(m.phone, 'not_sent'); throw new Error('WhatsApp is showing a message. Deal with it, then press Start: ' + s.dialog); }
    if (Date.now() > until) { await done(m.phone, 'not_sent'); throw new Error('The chat did not open, so nothing was sent. Check that WhatsApp Web is linked to your phone and the internet works, then press Start.'); }
  }
  await wait(3 * SECOND); // let the earlier messages load
  s = await inTab(look, m.message);
  if (s && s.inChat) { await done(m.phone, 'sent'); return 'sent'; } // it went out before; never send it twice
  if (stopping || !s || !s.typed || s.dialog) { await done(m.phone, 'not_sent'); if (stopping) return 'stopped'; throw new Error('The chat changed before sending, so nothing was sent. Press Start to try again.'); }
  const pressed = await inTab(press);
  if (pressed === false) { await done(m.phone, 'not_sent'); throw new Error("The send button was not found, so nothing was sent. WhatsApp may have changed its page. Tell Claude."); }
  for (let i = 0; i < 60; i++) {
    await wait(SECOND);
    s = await inTab(look, m.message);
    if (s && s.dialog && WARNING.test(s.dialog)) { await done(m.phone, s.inChat ? 'sent' : 'not_sent').catch(() => {}); await api('/pause', { paused: true, reason: `WhatsApp showed a warning ("${s.dialog.slice(0, 200)}").` }); throw new Error('WhatsApp showed a warning, so everything is paused: ' + s.dialog); }
    if (s && s.inChat && s.empty && !s.waiting) { await done(m.phone, 'sent'); return 'sent'; }
  }
  // Pressed but not confirmed. Leave it open so the app asks you, instead of guessing.
  throw new Error(`Not sure whether the message to ${m.name} was sent. Look at the chat, then answer "Did this one send?" in LeadHunter.`);
}

// After a stop or a problem it waits before starting by itself again.
const hold = minutes => chrome.storage.session.set({ hold: minutes ? Date.now() + minutes * 60000 : 0 });

async function run() {
  hold(12 * 60); // stays if this tab is closed half way
  running = true; stopping = false; $('start').disabled = true; $('stop').disabled = false;
  chrome.power.requestKeepAwake('display');
  let sent = 0;
  try {
    for (;;) {
      if (stopping) { say(`Stopped. ${sent} sent. Press Start when you want it to continue.`); break; }
      let m;
      try { m = await api('/sender/next', {}); }
      catch (e) { if (sent && [404, 429].includes(e.status)) { say(`Finished. ${sent} sent. ${e.status === 429 ? "That's today's limit." : 'Your list is done.'}`); hold(0); break; } throw e; }
      say(`Sending to ${m.name}…`);
      const r = await sendOne(m);
      if (r === 'stopped') continue;
      if (r === 'sent') sent++;
      note(r === 'sent' ? `Sent to ${m.name}` : `${m.name} is not on WhatsApp`);
      for (let i = GAP_SECONDS; i > 0 && !stopping; i--) { say(`${sent} sent. Next one in ${i} seconds.`); await wait(SECOND); }
    }
  } catch (e) { hold(30); say(e.message); note(`Stopped: ${e.message}`); }
  chrome.power.releaseKeepAwake();
  running = false; $('start').disabled = false; $('stop').disabled = true;
}
$('start').onclick = run;
$('stop').onclick = () => { stopping = true; $('stop').disabled = true; say('Stopping…'); };
chrome.runtime.onMessage.addListener(m => { if (m === 'go' && !running) run(); });
addEventListener('beforeunload', e => { if (running) e.preventDefault(); });

api('').then(d => {
  const n = d.sending.approved;
  say(d.sending.paused ? `Sending is paused: ${d.sending.paused}` : n ? `${n} approved. ${d.sending.left} can go out in the next 24 hours.` : 'Nothing is approved yet. Approve messages in LeadHunter, then press Start.');
  $('start').disabled = false;
  if (location.hash === '#start') { history.replaceState(null, '', location.pathname); if (n && !d.sending.paused) run(); }
}).catch(e => say(e.message));
