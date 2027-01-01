// Every test starts from nothing: no keys from this computer, no .env file, its own empty data folder.
const fs = require('fs'), os = require('os'), path = require('path');
const APP = path.join(__dirname, '..', '..');

// The names of all settings the app knows stand in .env.example. A real key must never get into a test.
function withoutSettings(env = process.env) {
  const known = new Set((fs.readFileSync(path.join(APP, '.env.example'), 'utf8').match(/^#?\s*([A-Z][A-Z0-9_]+)(?==)/gm) || []).map(x => x.replace(/^#?\s*/, '')));
  return Object.fromEntries(Object.entries(env).filter(([k]) => !known.has(k) && !/^(SERPER|PAYPAL|DEEPSEEK|OPENAI|BREVO|GOOGLE|OWNER|RAILWAY|SMTP)_|_API_KEY/.test(k)));
}

// A folder of its own in the computer's temp folder. It goes away at the end, unless KEEP=1.
function dataFolder(name) {
  const dir = path.join(os.tmpdir(), 'leadhunter-tests', `${name}-${process.pid}`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  process.on('exit', () => {
    if (process.env.KEEP) return console.log('kept:', dir);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows keeps open files */ }
  });
  return dir;
}

// For tests of single parts: no settings of this computer, an empty DATA_DIR.
function alone(name) {
  const clean = withoutSettings();
  for (const k of Object.keys(process.env)) if (!(k in clean)) delete process.env[k];
  require('dotenv').config = () => ({});
  return (process.env.DATA_DIR = dataFolder(name));
}

// Exit code 77 tells run.js "left out", with the reason as the last line.
function leaveOut(why) { console.log('LEFT OUT: ' + why); process.exit(77); }
const has = tool => { const r = require('child_process').spawnSync(tool, ['-v'], { stdio: 'ignore' }); return !r.error; };

module.exports = { APP, withoutSettings, alone, dataFolder, leaveOut, has };
