// Custom express-session store backed by the same better-sqlite3 connection
// the rest of the app already uses. Avoids pulling in connect-sqlite3's
// `sqlite3` (node-gyp/tar) dependency chain just to persist session cookies.

const session = require('express-session');
const { db } = require('./index');

const DAY_MS = 24 * 60 * 60 * 1000;

class SqliteSessionStore extends session.Store {
  constructor() {
    super();
    this._get = db.prepare('SELECT data, expires FROM sessions WHERE sid = ?');
    this._upsert = db.prepare(`
      INSERT INTO sessions (sid, data, expires) VALUES (@sid, @data, @expires)
      ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires = excluded.expires
    `);
    // Every visit pushes the end date forward (see `rolling` in server.js), but
    // writing that once a day is enough.
    this._extend = db.prepare(`UPDATE sessions SET expires = @expires WHERE sid = @sid AND expires < @expires - ${DAY_MS}`);
    this._destroy = db.prepare('DELETE FROM sessions WHERE sid = ?');
    this._prune = db.prepare('DELETE FROM sessions WHERE expires < ?');
    this._pruneTimer = setInterval(() => {
      try { this._prune.run(Date.now()); } catch (_) {}
    }, 60 * 60 * 1000);
    this._pruneTimer.unref();
  }

  get(sid, cb) {
    try {
      const row = this._get.get(sid);
      if (!row) return cb(null, null);
      if (row.expires < Date.now()) { this._destroy.run(sid); return cb(null, null); }
      cb(null, JSON.parse(row.data));
    } catch (e) { cb(e); }
  }

  _expires(sessionData) {
    const maxAge = sessionData.cookie && sessionData.cookie.originalMaxAge;
    return Date.now() + (typeof maxAge === 'number' ? maxAge : DAY_MS);
  }

  set(sid, sessionData, cb) {
    try {
      this._upsert.run({ sid, data: JSON.stringify(sessionData), expires: this._expires(sessionData) });
      cb(null);
    } catch (e) { cb(e); }
  }

  destroy(sid, cb) {
    try { this._destroy.run(sid); cb(null); } catch (e) { cb(e); }
  }

  touch(sid, sessionData, cb) {
    try { this._extend.run({ sid, expires: this._expires(sessionData) }); cb(null); } catch (e) { cb(e); }
  }
}

module.exports = SqliteSessionStore;
