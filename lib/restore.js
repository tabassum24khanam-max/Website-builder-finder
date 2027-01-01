// Puts a downloaded backup back (Owner page, "Restore backup").
//
// The rows are copied into the running database in one go: either everything is there
// afterwards or nothing has changed, and nobody has to restart anything. What was in the
// app before is kept next to the database for a week, so a wrong file can be undone.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const { db, q, dataDir, sweepStaleSearches, logAdminAction } = require('../db');
const { ownerEmail } = require('../middleware/auth');

const REPLACED = ['users', 'subscriptions', 'searches', 'leads', 'seen_businesses', 'contacts', 'outreach', 'samples', 'ai_usage', 'admin_actions'];
// Answers that were paid for: both are kept, the newer one wins.
const ADDED = ['serper_cache', 'area_cache', 'business_cache'];
// Everything else (logins, reset links, the Claude connection) stays as it is now: an old
// copy must never let somebody back in who was locked out since.

const MAX_BYTES = 400e6;
const KEEP_MS = 7 * 864e5;
const KEPT = path.join(dataDir, 'before-restore.db');
const NOT_OURS = 'That is not a LeadHunter backup. Choose the file called "leadhunter-backup-" and a date.';

class Refused extends Error { constructor(message, status = 400) { super(message); this.status = status; } }

const remove = file => { for (const end of ['', '-wal', '-shm', '-journal']) fs.rmSync(file + end, { force: true }); };
const count = (d, table) => d.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const contents = d => ({
  accounts: d.prepare("SELECT COUNT(*) AS n FROM users WHERE email NOT LIKE '%@leadhunter.local'").get().n,
  searches: count(d, 'searches'), leads: count(d, 'leads'),
});
const inWords = c => `${c.accounts} account(s), ${c.searches} search(es), ${c.leads} lead(s)`;

// Is this really a backup of this app, and is it whole? Returns what is in it.
function look(file) {
  const head = Buffer.alloc(16), fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
  if (head.toString('latin1') !== 'SQLite format 3\0') throw new Refused(NOT_OURS);
  let d;
  try {
    d = new Database(file, { readonly: true });
    if (d.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('damaged');
    const tables = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all();
    if (!['users', 'subscriptions', 'searches', 'leads'].every(t => tables.includes(t))) throw new Refused(NOT_OURS);
    const newest = d.prepare('SELECT MAX(at) AS at FROM (SELECT MAX(created_at) AS at FROM users UNION ALL SELECT MAX(created_at) FROM searches)').get().at;
    return { ...contents(d), newest };
  } catch (e) {
    throw e instanceof Refused ? e : new Refused('This file is damaged, so it cannot be used. Download the backup again and try that one.');
  } finally { if (d) d.close(); }
}

// ── The uploaded file waits here until the owner has seen what is in it ──────
let waiting = null; // { id, file, timer }
function forget() { if (waiting) { clearTimeout(waiting.timer); remove(waiting.file); waiting = null; } }
process.once('exit', forget); // it holds everybody's data, so it does not stay behind

// Takes the file from the request bit by bit: it can be far bigger than what fits in memory.
async function receive(req) {
  const size = Number(req.headers['content-length']) || 0;
  const tooBig = () => new Refused(`This file is too big (more than ${MAX_BYTES / 1e6} MB).`, 413);
  if (size > MAX_BYTES) throw tooBig();
  const id = crypto.randomBytes(16).toString('hex'), file = path.join(os.tmpdir(), `leadhunter-restore-${id}.db`);
  try {
    let got = 0;
    const limit = new (require('stream').Transform)({ transform(part, _, next) { got += part.length; next(got > MAX_BYTES ? tooBig() : null, part); } });
    await require('stream/promises').pipeline(req, limit, fs.createWriteStream(file, { mode: 0o600 }));
    const backup = look(file);
    forget();
    waiting = { id, file, timer: setTimeout(forget, 30 * 60000) };
    waiting.timer.unref();
    return { id, backup, now: contents(db) };
  } catch (e) { remove(file); throw e; }
}

function copyIn(file) {
  const planOf = db.prepare('SELECT * FROM subscriptions WHERE user_id = ?');
  const owner = q.getUserByEmail.get(ownerEmail()), plan = owner && planOf.get(owner.id);
  const columns = (schema, table) => db.prepare('SELECT name FROM pragma_table_info(?, ?)').pluck().all(table, schema);
  const add = (table, row) => db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(c => '@' + c).join(', ')})`).run(row);
  db.prepare('ATTACH ? AS backup').run(file);
  db.pragma('foreign_keys = OFF'); // the order of the tables does not matter then; checked at the end
  try {
    return db.transaction(() => {
      for (const table of [...REPLACED, ...ADDED]) {
        if (REPLACED.includes(table)) db.exec(`DELETE FROM main.${table}`);
        const theirs = columns('backup', table); // an older backup can have fewer tables and columns
        const same = columns('main', table).filter(c => theirs.includes(c)).map(c => `"${c}"`).join(', ');
        if (!same) continue;
        db.exec(ADDED.includes(table)
          ? `INSERT OR REPLACE INTO main.${table} (${same}) SELECT ${same} FROM backup.${table} b WHERE NOT EXISTS (SELECT 1 FROM main.${table} m WHERE m.cache_key = b.cache_key AND m.fetched_at >= b.fetched_at)`
          : `INSERT INTO main.${table} (${same}) SELECT ${same} FROM backup.${table}`);
      }
      // The owner who is pressing the button stays logged in, with the password they use now.
      const back = owner && q.getUserByEmail.get(owner.email);
      if (owner) {
        const id = back ? back.id : q.getUserById.get(owner.id) ? crypto.randomUUID() : owner.id;
        if (back) q.updateUserPassword.run(owner.password_hash, id); else add('users', { ...owner, id });
        if (plan && !planOf.get(id)) {
          const taken = db.prepare('SELECT 1 FROM subscriptions WHERE paypal_subscription_id = ?').get(plan.paypal_subscription_id);
          add('subscriptions', { ...plan, id: crypto.randomUUID(), user_id: id, paypal_subscription_id: taken ? null : plan.paypal_subscription_id });
        }
        db.prepare('UPDATE sessions SET data = replace(data, ?, ?) WHERE data LIKE ?').run(`"userId":"${owner.id}"`, `"userId":"${id}"`, `%"userId":"${owner.id}"%`);
        for (const table of ['oauth_grants', 'oauth_codes']) db.prepare(`UPDATE ${table} SET user_id = ? WHERE user_id = ?`).run(id, owner.id);
      }
      for (const bad of db.pragma('main.foreign_key_check')) db.prepare(`DELETE FROM main.${bad.table} WHERE rowid = ?`).run(bad.rowid);
      return { ...contents(db), ownerWasThere: !!back };
    })();
  } finally {
    db.pragma('foreign_keys = ON');
    db.exec('DETACH backup');
  }
}

let busy = false;
const sizeOf = file => { try { return fs.statSync(file).size; } catch (_) { return 0; } };
async function putBack(file, what) {
  if (busy) throw new Refused('Already working on it. Give it a moment.', 409);
  busy = true;
  try { return await swap(file, what); } finally { busy = false; }
}
async function swap(file, what) {
  if (q.countRunning.get().n) throw new Refused('A search is running right now. Wait until it has finished, or stop it, then try again.', 409);
  // Needed for a moment: the copy of what is there now, and the new rows twice.
  const here = fs.statfsSync(dataDir), free = here.bavail * here.bsize, need = sizeOf(path.join(dataDir, 'leadhunter.db')) + 2 * sizeOf(file) + 20e6;
  if (free < need) throw new Refused(`There is not enough room on the app's disk: this needs ${Math.ceil(need / 1e6)} MB and ${Math.floor(free / 1e6)} MB is free. Nothing was changed.`, 507);
  const next = KEPT + '.new';
  let result;
  try {
    remove(next);
    await db.backup(next);
    if (q.countRunning.get().n) throw new Refused('A search has just started. Wait until it has finished, then try again.', 409);
    result = copyIn(file);
  } catch (e) {
    remove(next);
    if (e instanceof Refused) throw e;
    console.error('Restore failed:', e);
    throw new Refused(`This did not work, and nothing was changed (${e.message}).`, 500);
  }
  remove(KEPT); fs.renameSync(next, KEPT);
  sweepStaleSearches(); // one that was running while the backup was made
  logAdminAction(what, null, inWords(result));
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (_) {}
  return result;
}

async function restore(id) {
  if (!waiting || waiting.id !== id) throw new Refused('The file is no longer here. Please choose it again.', 404);
  const result = await putBack(waiting.file, 'restore');
  forget();
  return result;
}

// What was in the app before the last restore, for a week.
function undoable() {
  const at = fs.existsSync(KEPT) ? fs.statSync(KEPT).mtimeMs : 0;
  if (!at) return null;
  if (Date.now() - at > KEEP_MS) { remove(KEPT); return null; }
  return { at, until: at + KEEP_MS };
}
async function undo() {
  if (!undoable()) throw new Refused('There is nothing to undo.', 404);
  return putBack(KEPT, 'undo-restore');
}
setInterval(undoable, 3600 * 1000).unref();

module.exports = { receive, restore, undo, undoable, Refused };
