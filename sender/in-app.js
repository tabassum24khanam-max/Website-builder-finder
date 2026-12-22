// Lets the "Start sending" button inside LeadHunter open the sender. Only a
// real click counts, never one made by a script.
document.documentElement.dataset.sender = '1';
addEventListener('click', (e) => {
  if (e.isTrusted && e.target.closest && e.target.closest('[data-sender-start]')) chrome.runtime.sendMessage('start');
}, true);
