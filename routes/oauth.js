// Sign-in for the private Claude connection. Claude opens /oauth/authorize, the
// owner logs in on this app's own page and taps Allow. No key is ever typed or
// pasted anywhere else.
const express = require('express');
const crypto = require('crypto');
const { q } = require('../db');
const { isOwnerEmail, requireOwner } = require('../middleware/auth');
const { rateLimit } = require('../lib/rate-limit');
const { escapeHtml } = require('../lib/mailer');
const store = require('../lib/oauth-store');

const router = express.Router();
const registerLimiter = rateLimit({ windowMs: 60 * 60 * 1000, max: 60 });
const tokenLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 300 });

// The address the request really came in on (not APP_BASE_URL, which may name
// an older domain). It is only ever echoed back to the caller.
const baseUrl = req => `${process.env.NODE_ENV === 'production' ? 'https' : req.protocol}://${req.get('host')}`;

const resourceMeta = (req, res) => res.json({
  resource: baseUrl(req) + '/mcp', authorization_servers: [baseUrl(req)], scopes_supported: ['leads'], bearer_methods_supported: ['header'], resource_name: 'LeadHunter',
});
router.get('/.well-known/oauth-protected-resource', resourceMeta);
router.get('/.well-known/oauth-protected-resource/mcp', resourceMeta);
router.get('/.well-known/oauth-authorization-server', (req, res) => {
  const b = baseUrl(req);
  res.json({
    issuer: b, authorization_endpoint: b + '/oauth/authorize', token_endpoint: b + '/oauth/token', registration_endpoint: b + '/oauth/register',
    response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'], scopes_supported: ['leads'],
  });
});

router.post('/oauth/register', registerLimiter, (req, res) => {
  const uris = req.body && req.body.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(u => typeof u === 'string' && store.allowedRedirect(u))) {
    return res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'Only Claude can connect to this app.' });
  }
  const name = String(req.body.client_name || 'Claude').replace(/[^\p{L}\p{N} ().-]/gu, '').trim().slice(0, 60) || 'Claude';
  const id = store.registerClient({ name, redirectUris: uris });
  res.status(201).json({ client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' });
});

function checkRequest(p) {
  const one = v => (typeof v === 'string' ? v : '');
  const client = store.getClient(one(p.client_id));
  if (!client) return { error: 'This connection request has expired. Go back to Claude and connect again.' };
  const redirectUri = one(p.redirect_uri);
  if (!store.allowedRedirect(redirectUri) || !client.redirectUris.some(u => store.sameRedirect(u, redirectUri))) return { error: 'This request did not come from Claude, so it was blocked.' };
  if (p.response_type !== 'code' || p.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(one(p.code_challenge))) return { error: 'This connection request is not valid. Go back to Claude and connect again.' };
  return { client, redirectUri, challenge: p.code_challenge, state: one(p.state).slice(0, 2000) };
}

function page(res, body, script = '', status = 200) {
  const nonce = crypto.randomBytes(16).toString('base64');
  res.status(status).set({
    'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'`,
    'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
  }).type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect Claude to LeadHunter</title>
<style nonce="${nonce}">body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0e14;color:#e8ecf3;font:16px/1.55 system-ui,sans-serif}main{width:min(420px,calc(100% - 32px));box-sizing:border-box;background:#141923;border:1px solid #2a3140;border-radius:16px;padding:24px}h1{font-size:21px;margin:0 0 10px}p,li{color:#a9b3c4}ul{padding-left:20px}input,button{width:100%;box-sizing:border-box;font:inherit;border-radius:10px;padding:12px;margin-top:6px}input{background:#0b0e14;color:inherit;border:1px solid #2a3140}label{display:block;margin-top:14px}button{border:0;font-weight:700;margin-top:18px;background:#22c55e;color:#06210f;cursor:pointer}button.no{background:#232b3a;color:#e8ecf3;margin-top:10px}#err{color:#ff8a8a;min-height:1.5em;margin:12px 0 0}</style></head><body><main>${body}</main>${script ? `<script nonce="${nonce}">${script}</script>` : ''}</body></html>`);
}

router.get('/oauth/authorize', (req, res) => {
  const r = checkRequest(req.query);
  if (r.error) return page(res, `<h1>Could not connect</h1><p>${escapeHtml(r.error)}</p>`, '', 400);
  const user = req.session.userId && q.getUserById.get(req.session.userId);
  if (!user || !isOwnerEmail(user.email)) {
    return page(res, `<h1>Log in to LeadHunter</h1><p>Use your owner email and password. Claude never sees them.</p>
      <form id="f"><label>Email<input name="email" type="email" autocomplete="username" required></label><label>Password<input name="password" type="password" autocomplete="current-password" required></label><p id="err" role="alert"></p><button>Log in</button></form>`,
    `document.getElementById('f').addEventListener('submit',async e=>{e.preventDefault();const b=e.target.querySelector('button'),m=document.getElementById('err');b.disabled=true;m.textContent='';try{const r=await fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});const d=await r.json();if(r.ok&&d.user.isOwner)return location.reload();m.textContent=r.ok?'Only the owner account can connect Claude.':d.error}catch(_){m.textContent='Could not reach the app. Try again.'}b.disabled=false})`);
  }
  const csrf = crypto.randomBytes(24).toString('hex');
  req.session.oauthCsrf = csrf;
  const hidden = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state'].map(k => `<input type="hidden" name="${k}" value="${escapeHtml(String(req.query[k] ?? ''))}">`).join('');
  const where = /^https:/.test(r.redirectUri) ? 'your Claude account' : 'Claude Code on this computer';
  page(res, `<h1>Connect ${escapeHtml(where)}?</h1><p>Claude will be able to:</p><ul><li>run searches and read your leads</li><li>fix lead details and write messages</li><li>send only the messages you approve in the app</li><li>publish sample websites</li></ul><p>It can't change your password, billing or customers. You can disconnect it any time on the Owner page.</p>
    <form method="post" action="/oauth/authorize">${hidden}<input type="hidden" name="csrf" value="${csrf}"><button name="decision" value="allow">Allow</button><button class="no" name="decision" value="deny">Cancel</button></form>`);
});

router.post('/oauth/authorize', express.urlencoded({ extended: false, limit: '20kb' }), requireOwner, (req, res) => {
  const b = req.body || {};
  const expected = req.session.oauthCsrf;
  delete req.session.oauthCsrf;
  if (!expected || b.csrf !== expected) return page(res, '<h1>Please try again</h1><p>This page was open too long. Go back to Claude and connect again.</p>', '', 403);
  const r = checkRequest(b);
  if (r.error) return page(res, `<h1>Could not connect</h1><p>${escapeHtml(r.error)}</p>`, '', 400);
  const to = new URL(r.redirectUri);
  if (b.decision === 'allow') to.searchParams.set('code', store.createCode({ clientId: r.client.id, userId: req.user.id, redirectUri: r.redirectUri, challenge: r.challenge }));
  else to.searchParams.set('error', 'access_denied');
  if (r.state) to.searchParams.set('state', r.state);
  res.redirect(303, to.toString());
});

router.post('/oauth/token', tokenLimiter, express.urlencoded({ extended: false, limit: '20kb' }), (req, res) => {
  res.set('Cache-Control', 'no-store');
  const b = req.body || {}, s = k => (typeof b[k] === 'string' ? b[k] : '');
  let out = null;
  if (b.grant_type === 'authorization_code') out = store.exchangeCode({ code: s('code'), clientId: s('client_id'), redirectUri: s('redirect_uri'), verifier: s('code_verifier') });
  else if (b.grant_type === 'refresh_token') out = store.refreshTokens({ refresh: s('refresh_token'), clientId: s('client_id') });
  else return res.status(400).json({ error: 'unsupported_grant_type' });
  if (!out) return res.status(400).json({ error: 'invalid_grant' });
  res.json(out);
});

// Owner page: what is connected, and a way to cut it off.
router.get('/api/claude/connections', requireOwner, (req, res) => res.json({ url: baseUrl(req) + '/mcp', connections: store.listGrants(req.user.id) }));
router.delete('/api/claude/connections/:id', requireOwner, (req, res) => (store.dropGrant(req.params.id, req.user.id) ? res.json({ success: true }) : res.status(404).json({ error: 'Not found' })));

module.exports = { router, baseUrl };
