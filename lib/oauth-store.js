// Storage for the private Claude connection (OAuth 2.1). Codes and tokens are
// random and only their SHA-256 is stored, so a database backup never contains
// anything that could be used to log in.
const crypto = require('crypto');
const { db, q } = require('../db');
const { isOwnerEmail } = require('../middleware/auth');

db.exec(`
  CREATE TABLE IF NOT EXISTS oauth_clients (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_codes (
    hash TEXT PRIMARY KEY, client_id TEXT NOT NULL, user_id TEXT NOT NULL, redirect_uri TEXT NOT NULL,
    challenge TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_grants (
    id TEXT PRIMARY KEY, client_id TEXT NOT NULL, client_name TEXT NOT NULL, user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL, last_used_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS oauth_tokens (
    hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES oauth_grants(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
`);

const ACCESS_MS = 60 * 60 * 1000;
const REFRESH_MS = 90 * 864e5;
const CODE_MS = 5 * 60 * 1000;
const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex');
const secret = () => crypto.randomBytes(32).toString('base64url');

// Only Claude itself may receive a login code: the hosted apps, or Claude Code
// on the owner's own computer.
function allowedRedirect(uri) {
  let u; try { u = new URL(uri); } catch (_) { return false; }
  if (u.username || u.password || u.hash) return false;
  if (u.protocol === 'https:') return ['claude.ai', 'claude.com'].includes(u.host) && u.pathname === '/api/mcp/auth_callback';
  return u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname) && u.pathname === '/callback';
}
// Registered and presented addresses must match; a loopback port may differ.
function sameRedirect(a, b) {
  if (a === b) return true;
  try {
    const x = new URL(a), y = new URL(b);
    return x.protocol === 'http:' && y.protocol === 'http:' && x.hostname === y.hostname && x.pathname === y.pathname && x.search === y.search;
  } catch (_) { return false; }
}

function registerClient({ name, redirectUris }) {
  // Anyone can call registration, so forget registrations nobody ever used.
  db.prepare('DELETE FROM oauth_clients WHERE created_at < ? AND id NOT IN (SELECT client_id FROM oauth_grants)').run(Date.now() - 864e5);
  const id = 'lh_' + crypto.randomBytes(16).toString('hex');
  db.prepare('INSERT INTO oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)').run(id, name, JSON.stringify(redirectUris), Date.now());
  return id;
}
function getClient(id) {
  const c = db.prepare('SELECT * FROM oauth_clients WHERE id = ?').get(String(id || ''));
  return c ? { ...c, redirectUris: JSON.parse(c.redirect_uris) } : null;
}

function createCode({ clientId, userId, redirectUri, challenge }) {
  db.prepare('DELETE FROM oauth_codes WHERE expires_at < ?').run(Date.now());
  const code = secret();
  db.prepare('INSERT INTO oauth_codes VALUES (?, ?, ?, ?, ?, ?)').run(sha(code), clientId, userId, redirectUri, challenge, Date.now() + CODE_MS);
  return code;
}

function issue(grantId) {
  const access = secret(), refresh = secret(), now = Date.now();
  const add = db.prepare('INSERT INTO oauth_tokens (hash, grant_id, kind, expires_at) VALUES (?, ?, ?, ?)');
  add.run(sha(access), grantId, 'access', now + ACCESS_MS);
  add.run(sha(refresh), grantId, 'refresh', now + REFRESH_MS);
  db.prepare('DELETE FROM oauth_tokens WHERE expires_at < ?').run(now);
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: 'leads' };
}

const exchangeCode = db.transaction(({ code, clientId, redirectUri, verifier }) => {
  const h = sha(code);
  const row = db.prepare('SELECT * FROM oauth_codes WHERE hash = ?').get(h);
  db.prepare('DELETE FROM oauth_codes WHERE hash = ?').run(h); // one try only, right or wrong
  if (!row || row.expires_at < Date.now() || row.client_id !== clientId || row.redirect_uri !== redirectUri) return null;
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier || '')) return null;
  if (crypto.createHash('sha256').update(verifier).digest('base64url') !== row.challenge) return null;
  const client = getClient(clientId);
  const user = q.getUserById.get(row.user_id);
  if (!client || !user || !isOwnerEmail(user.email)) return null;
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO oauth_grants (id, client_id, client_name, user_id, created_at) VALUES (?, ?, ?, ?, ?)').run(id, clientId, client.name, row.user_id, Date.now());
  return issue(id);
});

const refreshTokens = db.transaction(({ refresh, clientId }) => {
  const h = sha(refresh), now = Date.now();
  const row = db.prepare("SELECT t.*, g.client_id FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id WHERE t.hash = ? AND t.kind = 'refresh'").get(h);
  if (!row || row.expires_at < now || row.client_id !== clientId) return null;
  // The old one works for one more minute, in case the reply got lost or two
  // requests refreshed at the same moment.
  db.prepare('UPDATE oauth_tokens SET expires_at = MIN(expires_at, ?) WHERE hash = ?').run(now + 60000, h);
  return issue(row.grant_id);
});

// The owner behind an access token, or null.
function userForToken(token) {
  if (!token) return null;
  const row = db.prepare("SELECT t.expires_at, g.id AS grant_id, g.user_id FROM oauth_tokens t JOIN oauth_grants g ON g.id = t.grant_id WHERE t.hash = ? AND t.kind = 'access'").get(sha(token));
  if (!row || row.expires_at < Date.now()) return null;
  const user = q.getUserById.get(row.user_id);
  if (!user || !isOwnerEmail(user.email)) return null;
  db.prepare('UPDATE oauth_grants SET last_used_at = ? WHERE id = ?').run(Date.now(), row.grant_id);
  return user;
}

const dropGrant = db.transaction((id, userId) => {
  const hit = db.prepare('DELETE FROM oauth_grants WHERE id = ? AND user_id = ?').run(id, userId).changes;
  if (hit) db.prepare('DELETE FROM oauth_tokens WHERE grant_id = ?').run(id);
  return hit > 0;
});
const listGrants = userId => db.prepare('SELECT id, client_name, created_at, last_used_at FROM oauth_grants WHERE user_id = ? ORDER BY created_at DESC').all(userId);
// After a password change nothing that was logged in before may stay logged in.
function dropAllGrants(userId) { for (const g of listGrants(userId)) dropGrant(g.id, userId); db.prepare('DELETE FROM oauth_codes WHERE user_id = ?').run(userId); }

module.exports = { allowedRedirect, sameRedirect, registerClient, getClient, createCode, exchangeCode, refreshTokens, userForToken, listGrants, dropGrant, dropAllGrants };
