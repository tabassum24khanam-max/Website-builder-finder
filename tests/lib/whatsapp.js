// A stand-in for web.whatsapp.com and a browser with our sender add-on in it. Numbers ending in 1 are not on WhatsApp,
// 3 never leaves, 5 shows a warning about the account, until the page is told localStorage.ok.
const fs = require('fs'), https = require('https'), { execFileSync } = require('child_process');
const { chromium } = require('./browser'), { leaveOut, has } = require('./clean');
const PAGE = `<!doctype html><meta charset=utf-8><div id=pane-side>chats</div><div id=main><div id=msgs></div></div><footer><div contenteditable=true id=b></div><button id=s><span data-icon="wds-ic-send-filled">></span></button></footer><script>
const q = new URLSearchParams(location.search), p = q.get('phone'), t = q.get('text'), sent = () => JSON.parse(localStorage.m || '{}');
const add = x => { const d = document.createElement('div'); d.className = 'message-out'; d.innerText = x; msgs.append(d); return d; };
const box = x => { const d = document.createElement('div'); d.setAttribute('role', 'dialog'); d.innerText = x; document.body.append(d); return d; };
if (p.endsWith('1')) box('Phone number shared via url is invalid.');
else if (p.endsWith('5') && !localStorage.ok) box('Your account is restricted for spam');
else { const d = box('Starting chat'); setTimeout(() => { d.remove(); b.innerText = t; (sent()[p] || []).forEach(add); }, 400); }
s.onclick = () => {
  if (p.endsWith('3') && !localStorage.ok) return;
  const m = sent(); (m[p] = m[p] || []).push(b.innerText); localStorage.m = JSON.stringify(m);
  const d = add(b.innerText); d.innerHTML += '<i data-icon=msg-time></i>'; b.innerText = ''; setTimeout(() => d.querySelector('i').remove(), 400);
};
</script>`;

// Unpacks the add-on the app gives out and makes its pauses short. change(text) may change background.js too.
function unpack(zip, dir, change) {
  fs.writeFileSync(dir + '/sender.zip', zip); execFileSync('unzip', ['-q', dir + '/sender.zip', '-d', dir + '/sender']);
  const folder = dir + '/sender/leadhunter-sender', edit = (f, how) => fs.writeFileSync(`${folder}/${f}`, how(fs.readFileSync(`${folder}/${f}`, 'utf8')));
  edit('config.js', s => s.replace('90;', '1;').replace('1000;', '200;').replace('FROM_HOUR = 9', 'FROM_HOUR = 0').replace('TO_HOUR = 21', 'TO_HOUR = 24'));
  if (change) edit('background.js', change);
  return folder;
}

// The laptop: a browser with the add-on, where web.whatsapp.com is the page above.
async function laptop(folder, dir) {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=web.whatsapp.com', '-keyout', dir + '/k.pem', '-out', dir + '/c.pem'], { stdio: 'ignore' });
  const server = https.createServer({ key: fs.readFileSync(dir + '/k.pem'), cert: fs.readFileSync(dir + '/c.pem') }, (q, r) => { r.setHeader('content-type', 'text/html'); r.end(PAGE); });
  await new Promise(r => server.listen(0, r));
  const args = ['--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=MAP web.whatsapp.com:443 127.0.0.1:${server.address().port}`, '--disable-extensions-except=' + folder, '--load-extension=' + folder];
  const cx = await chromium.launchPersistentContext('', { channel: 'chromium', args });
  return { cx, close: async () => { await cx.close(); server.close(); } };
}
for (const tool of ['unzip', 'openssl']) if (!has(tool)) leaveOut('needs the program ' + tool);
module.exports = { unpack, laptop };
