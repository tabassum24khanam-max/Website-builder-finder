importScripts('config.js');
const page = chrome.runtime.getURL('sender.html');
async function openSender() {
  // One sender at a time: use the open one instead of starting a second.
  const [open] = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  if (open) { chrome.runtime.sendMessage('go').catch(() => {}); return open.tabId; }
  await chrome.tabs.create({ url: page + '#start' });
}
chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: page }));
chrome.runtime.onMessage.addListener(async (msg, from) => {
  if (msg !== 'start' || !from.tab) return;
  const tab = await openSender();
  if (tab) chrome.tabs.update(tab, { active: true });
});

// Sends by itself: once a minute it asks your app whether you approved anything.
// Only in the daytime, and not after you stopped it or something went wrong.
async function check() {
  try {
    const r = await fetch(APP + '/api/outreach/sender/ready', { credentials: 'include' });
    if (!r.ok) return;
    const { ready } = await r.json(), hour = new Date().getHours(), { hold = 0 } = await chrome.storage.session.get('hold');
    if (ready && hour >= FROM_HOUR && hour < TO_HOUR && Date.now() > hold) await openSender();
  } catch (_) {} // offline: try again in a minute
}
chrome.alarms.onAlarm.addListener(check);
chrome.alarms.get('check').then(a => { if (!a) chrome.alarms.create('check', { delayInMinutes: 0.5, periodInMinutes: 1 }); });
