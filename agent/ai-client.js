// One AI gateway for every model call in the app.
//
// The provider is chosen by which key is configured (DeepSeek wins when both
// are set — it's the cheap option, so setting its key is an explicit choice):
//
//   DEEPSEEK_API_KEY → https://api.deepseek.com  model: deepseek-v4-flash
//                      (DeepSeek's OpenAI-compatible API; supports function
//                      calling, which the agents need.)
//   OPENAI_API_KEY   → api.openai.com  models per OPENAI_MODEL / AI_MODE_MODEL
//
// getAI(kind, opts) → { client, model, fallbackModel, provider } or null when
// no usable key is configured (callers skip their AI step in that case).
//   kind 'fast' — enrichment, query generation, phone agent (cheap model)
//   kind 'deep' — AI deep-search mode (frontier model where the provider has one)

const PLACEHOLDER = /paste-your-key/i;

const _clients = new Map(); // config signature → OpenAI client

function getAI(kind = 'fast', { timeoutMs = 30000, maxRetries = 0, feature = null } = {}) {
  const dsKey = process.env.DEEPSEEK_API_KEY;
  const oaKey = process.env.OPENAI_API_KEY;

  let baseURL, apiKey, model, fallbackModel, provider;
  if (dsKey && !PLACEHOLDER.test(dsKey)) {
    provider = 'deepseek';
    baseURL = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
    apiKey = dsKey;
    model = process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash';
    fallbackModel = model;
  } else if (oaKey && !PLACEHOLDER.test(oaKey)) {
    provider = 'openai';
    baseURL = undefined; // SDK default
    apiKey = oaKey;
    const fast = process.env.OPENAI_MODEL || 'gpt-4o-mini';
    model = kind === 'deep' ? (process.env.AI_MODE_MODEL || 'gpt-4o') : fast;
    fallbackModel = fast;
  } else {
    return null;
  }

  const sig = [provider, baseURL || '', timeoutMs, maxRetries].join('|');
  if (!_clients.has(sig)) {
    const { OpenAI } = require('openai'); // loaded with the first question
    _clients.set(sig, new OpenAI({ apiKey, baseURL, timeout: timeoutMs, maxRetries }));
  }
  return { client: instrument(_clients.get(sig), provider, feature || (kind === 'deep' ? 'deep-research' : 'other')), model, fallbackModel, provider };
}

// Every AI request is recorded (feature, model, tokens) so the owner dashboard
// can show exactly what spends the AI budget — and alert if it suddenly spikes.
function instrument(client, provider, feature) {
  return {
    chat: { completions: { create: async (args, opts) => {
      let resp;
      const meter = require('./meter');
      const ctx = meter.current();
      // A stopped search must not start any new (paid) AI request, and an
      // in-flight one is aborted the moment Stop is pressed.
      if (ctx && ctx.cancelled()) throw new Error('cancelled');
      try {
        // DeepSeek V4 "thinks" unless told not to. The thinking is paid for and used up
        // the short answer limits set here, so the answer itself came back empty.
        if (provider === 'deepseek') args = { ...args, thinking: { type: 'disabled' } };
        resp = await client.chat.completions.create(args, ctx ? { ...(opts || {}), signal: ctx.ac.signal } : opts);
      } catch (e) {
        // Aborted mid-flight (Stop / target reached): it was sent, so it is counted
        // as a request even though its tokens are unknown.
        if (ctx && ctx.cancelled()) { try { meter.addAI(0); } catch (_) {} } else record(feature, provider, args && args.model, null, false);
        throw e;
      }
      record(feature, provider, (resp && resp.model) || (args && args.model), resp && resp.usage, true);
      return resp;
    } } },
  };
}

function record(feature, provider, model, usage, ok) {
  try {
    const { recordAIUsage } = require('../db');
    recordAIUsage({ feature, provider, model, promptTokens: usage ? usage.prompt_tokens : 0, completionTokens: usage ? usage.completion_tokens : 0, ok });
    if (ok) require('./meter').addAI(usage ? (usage.prompt_tokens || 0) + (usage.completion_tokens || 0) : 0);
    require('./ai-alert').check();
  } catch (_) { /* tracking must never break a search */ }
}

const aiConfigured = () => !!getAI();

module.exports = { getAI, aiConfigured };
