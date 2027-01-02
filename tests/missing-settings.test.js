// A missing setting is named when the app starts, and .env.example never holds a secret.
(async () => {
  const fs = require('fs'), path = require('path'), { APP } = require('./lib/clean'), { ok, end } = require('./lib/check');
  const program = require('./lib/program'), { missingSettings } = require('../lib/missing-settings');
  const S = await program('missing-settings', { OWNER_PASSWORD: '', SERPER_API_KEY: '', APP_BASE_URL: 'http://localhost' });
  await new Promise(r => setTimeout(r, 400));
  const must = S.log().split('MISSING SETTINGS')[1] || '', block = must.split('Not set')[0];
  ok('the missing ones are named', /OWNER_PASSWORD:/.test(block) && /SERPER_API_KEY:/.test(block), S.log());
  ok('not the ones that are there', !/OWNER_EMAIL:|APP_BASE_URL:/.test(block), block);
  ok('the app runs all the same', (await fetch(S.url + '/api/health')).ok);
  S.stop();
  const file = fs.readFileSync(path.join(APP, '.env.example'), 'utf8'), env = require('dotenv').parse(file);
  ok('no value is ever said', !/azk|P-7D/.test(require('../lib/missing-settings').report(env)));
  const secret = Object.keys(env).filter(k => /KEY|PASSWORD|SECRET|CLIENT_ID/.test(k));
  ok('every secret in .env.example is empty', secret.length >= 7 && secret.every(k => !env[k]), secret.filter(k => env[k]));
  ok('data goes to the volume', env.DATA_DIR === '/data' && env.NODE_ENV === 'production' && !('PORT' in env), env);
  const full = { ...env, ...Object.fromEntries(secret.map(k => [k, 'x'])) }, left = missingSettings(full);
  ok('with the secret ones filled in, nothing is missing', !left.required.length && !left.optional.length, left);
  end();
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
