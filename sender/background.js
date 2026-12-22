const page = chrome.runtime.getURL('sender.html');
chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: page }));
chrome.runtime.onMessage.addListener(async (msg, from) => {
  if (msg !== 'start' || !from.tab) return;
  // One sender at a time: go to the open one instead of starting a second.
  const [open] = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  if (open) chrome.tabs.update(open.tabId, { active: true });
  else chrome.tabs.create({ url: page + '#start' });
});
