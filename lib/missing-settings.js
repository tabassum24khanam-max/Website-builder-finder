// Which settings are missing, and what does not work without them. Said at every start, names only, never a value.
const has = (env, name) => !!String(env[name] || '').trim();
const any = (...names) => env => names.some(n => has(env, n));

function missingSettings(env = process.env) {
  const required = [], optional = [];
  const need = (list, name, why, set = e => has(e, name)) => { if (!set(env)) list.push({ name, why }); };
  need(required, 'OWNER_EMAIL', 'nobody can open the Owner page');
  need(required, 'OWNER_PASSWORD', 'the owner account is not created');
  need(required, 'APP_BASE_URL', 'PayPal and links in e-mails do not know the address of the app', any('APP_BASE_URL', 'APP_URL', 'RAILWAY_PUBLIC_DOMAIN'));
  need(required, 'SERPER_API_KEY', 'searches only use the free map, with fewer results', e => Object.keys(e).some(k => /^SERPER_API_KEY(_\d+)?$/.test(k) && has(e, k)));
  need(optional, 'DEEPSEEK_API_KEY', 'AI deep research is off', any('DEEPSEEK_API_KEY', 'OPENAI_API_KEY'));
  need(optional, 'BREVO_API_KEY', 'no e-mails go out, also none for a forgotten password', any('BREVO_API_KEY', 'GMAIL_APP_PASSWORD'));
  for (const n of ['PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_PLAN_ID_STARTER', 'PAYPAL_PLAN_ID_PRO', 'PAYPAL_WEBHOOK_ID']) need(optional, n, 'payments do not work');
  return { required, optional };
}

function report(env) {
  const { required, optional } = missingSettings(env), line = m => `     ${m.name}: ${m.why}`;
  const out = [];
  if (required.length) out.push('  ❌ MISSING SETTINGS. Add them in Railway → Variables:', ...required.map(line), '');
  if (optional.length) out.push('  ℹ️  Not set (the app runs without them):', ...optional.map(line), '');
  return out.join('\n');
}

module.exports = { missingSettings, report };
