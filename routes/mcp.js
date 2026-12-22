// The private Claude connection: MCP over HTTP at /mcp. Every request needs an
// access token that only the owner's own login can create (routes/oauth.js).
const express = require('express');
const { userForToken } = require('../lib/oauth-store');
const { TOOLS, INSTRUCTIONS } = require('../lib/claude-tools');
const { baseUrl } = require('./oauth');

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const LIST = Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations }));

async function handle(msg, ctx) {
  const bad = !msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string';
  if (bad) return msg && msg.id !== undefined && ('result' in msg || 'error' in msg) ? null : { jsonrpc: '2.0', id: (msg && msg.id) ?? null, error: { code: -32600, message: 'Invalid request' } };
  if (msg.id === undefined || msg.id === null) return null; // a notification: nothing to answer
  const ok = result => ({ jsonrpc: '2.0', id: msg.id, result });
  const params = msg.params || {};
  switch (msg.method) {
    case 'initialize': return ok({ protocolVersion: VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : VERSIONS[1], capabilities: { tools: {} }, serverInfo: { name: 'leadhunter', title: 'LeadHunter', version: '2.0.0' }, instructions: INSTRUCTIONS });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: LIST });
    case 'tools/call': {
      if (!Object.hasOwn(TOOLS, String(params.name))) return { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Unknown tool' } };
      const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
      try { return ok({ content: [{ type: 'text', text: JSON.stringify(await TOOLS[params.name].run(args, ctx)) }] }); }
      catch (e) { return ok({ content: [{ type: 'text', text: e.message }], isError: true }); }
    }
    default: return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } };
  }
}

module.exports = (broadcast) => {
  const router = express.Router();
  router.use((req, res, next) => {
    const m = /^Bearer (\S+)$/i.exec(req.get('authorization') || '');
    const user = m && userForToken(m[1]);
    if (user) { req.owner = user; return next(); }
    res.set('WWW-Authenticate', `Bearer resource_metadata="${baseUrl(req)}/.well-known/oauth-protected-resource/mcp"${m ? ', error="invalid_token"' : ''}`);
    res.status(401).json({ error: 'Connect with your owner login.' });
  });
  router.post('/', express.json({ limit: '2mb' }), async (req, res) => {
    const ctx = { user: req.owner, base: baseUrl(req), broadcast };
    try {
      const batch = Array.isArray(req.body);
      const out = (await Promise.all((batch ? req.body.slice(0, 20) : [req.body]).map(m => handle(m, ctx)))).filter(Boolean);
      if (!out.length) return res.status(202).end();
      res.json(batch ? out : out[0]);
    } catch (e) { console.error('MCP request failed:', e.message); res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Something went wrong in the app.' } }); }
  });
  router.all('/', (req, res) => res.set('Allow', 'POST').status(405).end());
  return router;
};
