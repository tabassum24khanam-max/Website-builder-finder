// Do the paid keys still work, and what is left on them? Both services answer
// this for free, so the owner page asks every time it opens.
const { loadKeyEntries } = require('../agent/serper-pool');

async function ask(url, headers) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
  if (r.status === 401 || r.status === 403) return { refused: true };
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// Search credits per key: { SERPER_API_KEY: { credits, refused } }. No credits
// in the answer means Serper could not be asked right now.
async function serperCredits() {
  return Object.fromEntries(await Promise.all(loadKeyEntries().map(async ({ name, key }) => {
    const a = await ask('https://google.serper.dev/account', { 'X-API-KEY': key }).catch(() => ({}));
    return [name, { credits: Number.isFinite(a.balance) ? a.balance : null, refused: !!a.refused }];
  })));
}

async function aiKey() {
  const ai = require('../agent/ai-client').getAI();
  if (!ai) return { ok: false, note: 'OFF. No key is set, so AI deep research does not work.' };
  if (ai.provider !== 'deepseek') return { ok: true, note: `set (${ai.provider})` };
  const base = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
  const a = await ask(base + '/user/balance', { Authorization: 'Bearer ' + process.env.DEEPSEEK_API_KEY }).catch(() => null);
  if (!a) return { ok: true, note: 'set, DeepSeek did not answer the check' };
  if (a.refused) return { ok: false, note: 'NOT accepted by DeepSeek. Put a new key in DEEPSEEK_API_KEY in Railway.' };
  const left = (a.balance_infos || []).map(b => `${b.total_balance} ${b.currency}`).join(' + ');
  return a.is_available ? { ok: true, note: `works, ${left} left` } : { ok: false, note: `the key is right, but there is not enough money on it (${left || '0'} left)` };
}

module.exports = { serperCredits, aiKey };
