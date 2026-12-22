// These run inside the WhatsApp Web tab. They only look at the chat that was
// just opened. When something is unexpected they report it; they never guess.
globalThis.look = function (message) {
  const letters = s => String(s || '').replace(/[^\p{L}\p{N}]/gu, '');
  const want = letters(message).slice(0, 200);
  const seen = el => el && el.getClientRects().length > 0;
  const box = [...document.querySelectorAll('footer [contenteditable="true"]')].find(seen);
  const dialog = [...document.querySelectorAll('[role="dialog"], [data-animate-modal-popup]')].find(seen);
  const mine = [...document.querySelectorAll('#main .message-out, #main [data-id^="true_"]')].filter(el => want && letters(el.innerText).includes(want));
  const last = mine[mine.length - 1];
  return {
    login: !box && !document.querySelector('#pane-side') && !!document.querySelector('canvas, [data-ref]'),
    dialog: dialog ? dialog.innerText.trim().slice(0, 300) : '',
    box: !!box, typed: box ? letters(box.innerText) === letters(message) : false, empty: box ? !letters(box.innerText) : false,
    inChat: !!last, waiting: !!(last && last.querySelector('[data-icon="msg-time"]')),
  };
};
globalThis.press = function () {
  const icon = document.querySelector('footer [data-icon="send"], footer [data-icon="wds-ic-send-filled"], footer button[aria-label="Send"], footer button[aria-label="إرسال"]');
  if (!icon) return false;
  (icon.closest('button, [role="button"]') || icon).click();
  return true;
};
