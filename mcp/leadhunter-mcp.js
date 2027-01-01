#!/usr/bin/env node
// LeadHunter ⇄ Claude Code connector (MCP server over stdio).
//
// PERSONAL USE: lets Claude Code act as the app's "brain" without an AI API
// key. You talk to Claude Code; Claude Code calls these tools. The app runs
// its normal search pipeline (Serper or the free OpenStreetMap/DuckDuckGo
// fallbacks), and Claude does the judgment work itself — verifying phones,
// finding socials, scoring, writing outreach — then saves it back with
// update_lead. The web app (http://localhost:3000) is started in the same
// process, so you can watch and export leads in your browser.
//
// Registered for Claude Code in /.mcp.json. No extra dependencies: MCP is
// newline-delimited JSON-RPC 2.0 on stdin/stdout, implemented by hand below.

// stdout belongs to the MCP protocol. Anything the app logs goes to stderr,
// otherwise a startup banner would corrupt the stream.
console.log = (...a) => console.error(...a);
console.info = console.log;

const path = require('path');
const net = require('net');
process.chdir(path.join(__dirname, '..'));
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { v4: uuid } = require('uuid');
const { q, db, previouslySeenNames } = require('../db');
const { ownerEmail } = require('../middleware/auth');
const { runSearch, stopSearch } = require('../agent');

const PORT = Number(process.env.PORT || 3000);
let webBroadcast = null;      // forwards live search logs to the browser UI
let webStatus = 'starting';

function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer().once('error', () => resolve(false)).once('listening', () => s.close(() => resolve(true)));
    s.listen(port);
  });
}

async function startWebApp() {
  if (!(await portFree(PORT))) { webStatus = `already running on http://localhost:${PORT} (another window)`; return; }
  try {
    const srv = require('../server');
    webBroadcast = srv.broadcast || null;
    webStatus = `running at http://localhost:${PORT}`;
  } catch (e) { webStatus = 'failed to start: ' + e.message; }
}

// ── who owns the searches ─────────────────────────────────────────────────────
function ownerUser() {
  const email = ownerEmail();
  if (!email) return { error: 'OWNER_EMAIL is not set in the .env file. Add OWNER_EMAIL and OWNER_PASSWORD there and restart.' };
  const u = q.getUserByEmail.get(email);
  if (!u) return { error: `No account for ${email} yet. Set OWNER_PASSWORD (10+ characters) in .env and restart so it is created.` };
  return { user: u };
}

// ── live search tracking ──────────────────────────────────────────────────────
const logs = new Map(); // searchId -> [lines]
function collector(searchId, userId) {
  logs.set(searchId, []);
  return (evt) => {
    if (evt && evt.type === 'agent_log') {
      const arr = logs.get(searchId);
      arr.push(String(evt.message).trim());
      if (arr.length > 200) arr.shift();
    }
    if (webBroadcast) { try { webBroadcast(evt, userId); } catch (_) {} }
  };
}

const LEAD_FIELDS = ['id', 'name', 'category', 'city', 'address', 'phone', 'owner_phone', 'email', 'owner_email', 'website', 'website_status',
  'rating', 'review_count', 'instagram_handle', 'instagram_followers', 'instagram_url', 'tiktok_handle', 'tiktok_url', 'facebook_url',
  'linkedin_company_url', 'linkedin_owner_name', 'maps_url', 'ai_score', 'ai_reasoning', 'outreach_message', 'status', 'notes'];
const compact = (l) => { const o = {}; for (const k of LEAD_FIELDS) if (l[k] !== null && l[k] !== undefined && l[k] !== '') o[k] = l[k]; return o; };

const EDITABLE = {
  phone: 'text', owner_phone: 'text', email: 'text', owner_email: 'text', address: 'text',
  website: 'text', website_status: 'text',
  instagram_handle: 'text', instagram_url: 'text', instagram_followers: 'int', instagram_bio: 'text',
  tiktok_handle: 'text', tiktok_url: 'text', facebook_url: 'text',
  linkedin_company_url: 'text', linkedin_owner_name: 'text', linkedin_owner_url: 'text',
  ai_score: 'int', marketing_score: 'int', ai_reasoning: 'text', outreach_message: 'text',
  status: 'text', notes: 'text',
};

function searchSummary(s) {
  const leads = q.getLeadsBySearch.all(s.id).map(compact);
  return { search_id: s.id, category: s.category, location: s.location, status: s.status, leads_found: leads.length, leads };
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// ── tools ─────────────────────────────────────────────────────────────────────
const TOOLS = [
  {
    name: 'find_leads',
    description: 'Run the LeadHunter search pipeline: discover local businesses of a category near a location, check their websites, and pull phone/Instagram/TikTok/email from public sources. Leads are saved in the app. Waits up to ~50s; if the search is still running it returns what it has so far — then call get_search to follow it.',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Business type, e.g. "plumber", "nail salon", "restaurant"' },
        location: { type: 'string', description: 'City, neighborhood, zip, address, Google Maps link, Plus Code or "lat,lng"' },
        radius_km: { type: 'number', description: 'Search radius in km (1, 2, 5, 10, 20 or 50). Default 5.' },
        count: { type: 'number', description: 'How many leads to save (3–50). Default 10.' },
        no_website_only: { type: 'boolean', description: 'Only keep businesses with no real website (default true).' },
        exclude_names: { type: 'array', items: { type: 'string' }, description: 'Extra business names to skip.' },
        mode: { type: 'string', enum: ['efficient', 'thorough', 'free'], description: "'efficient' = cheaper (fewer lookups, reuses recent results); 'thorough' (default) = everything; 'free' = no search credits at all, free map data only." },
        skip_seen: { type: 'boolean', description: 'Skip businesses already found in earlier searches of this category and place, so repeat scans show NEW ones (default true).' },
      },
      required: ['category', 'location'],
    },
  },
  {
    name: 'get_search',
    description: 'Status, recent pipeline log and all saved leads of one search. Use to follow a running search.',
    inputSchema: { type: 'object', properties: { search_id: { type: 'string' }, wait_seconds: { type: 'number', description: 'Optionally wait up to this many seconds (max 50) for the search to finish first.' } }, required: ['search_id'] },
  },
  {
    name: 'stop_search',
    description: 'Stop a running search (leads already saved are kept).',
    inputSchema: { type: 'object', properties: { search_id: { type: 'string' } }, required: ['search_id'] },
  },
  {
    name: 'list_searches',
    description: 'Recent searches (newest first).',
    inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
  },
  {
    name: 'list_leads',
    description: 'Saved leads across all searches, newest first. Filter by status (new, contacted, replied, converted, rejected) or minimum score.',
    inputSchema: { type: 'object', properties: { status: { type: 'string' }, min_score: { type: 'number' }, limit: { type: 'number', description: 'Default 50' } } },
  },
  {
    name: 'update_lead',
    description: 'Save your research/judgment onto a lead so it shows in the app and exports. Only send fields you verified. ai_score is 0–10 (how good a website-sales prospect it is). status: new | contacted | replied | converted | rejected.',
    inputSchema: {
      type: 'object',
      properties: Object.assign({ lead_id: { type: 'string' } }, Object.fromEntries(Object.entries(EDITABLE).map(([k, t]) => [k, { type: t === 'int' ? 'number' : 'string' }]))),
      required: ['lead_id'],
    },
  },
  {
    name: 'app_status',
    description: 'Where the web app is running, which data sources are configured, and lead totals.',
    inputSchema: { type: 'object', properties: {} },
  },
];

async function waitDone(searchId, seconds) {
  const until = Date.now() + Math.min(50, Math.max(0, seconds)) * 1000;
  while (Date.now() < until) {
    const s = q.getSearch.get(searchId);
    if (!s || s.status !== 'running') return;
    await sleep(1500);
  }
}

const handlers = {
  async find_leads(a) {
    const o = ownerUser(); if (o.error) throw new Error(o.error);
    const category = String(a.category || '').trim();
    const location = String(a.location || '').trim();
    if (!category || !location) throw new Error('category and location are required');
    const radius = [1, 2, 5, 10, 20, 50].includes(Number(a.radius_km)) ? Number(a.radius_km) : 5;
    const count = Math.min(50, Math.max(1, parseInt(a.count, 10) || 10));

    // A pasted Maps link / Plus Code / lat,lng gets resolved to coordinates first.
    let lat = null, lng = null, city = location;
    if (/maps|goo\.gl|\+|^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(location)) {
      try {
        const r = await require('../agent/locate').resolveLocation({ q: location });
        if (r && r.lat) {
          lat = r.lat; lng = r.lng;
          try {
            const rev = await require('../agent/osm').reverseGeocode(lat, lng);
            if (rev && rev.city) city = rev.city;
          } catch (_) {}
        }
      } catch (_) {}
    }

    const id = uuid();
    q.insertSearch.run({ id, category, location: city, country: '', radius_km: radius, limit_count: count, user_id: o.user.id, lat, lng, zip: null, street: null });
    const search = q.getSearch.get(id);
    const excl = new Map();
    for (const n of (Array.isArray(a.exclude_names) ? a.exclude_names : [])) excl.set(String(n).toLowerCase(), n);
    if (a.skip_seen !== false) for (const n of previouslySeenNames(o.user.id, category, city, { noWebsiteOnly: a.no_website_only !== false })) excl.set(String(n).toLowerCase(), n);
    Object.assign(search, {
      lat, lng, no_website_only: a.no_website_only !== false, aiMode: false, mode: ['efficient', 'free'].includes(a.mode) ? a.mode : 'thorough',
      excludeNames: [...excl.values()].slice(0, 1000),
      neighborhood: null, city, zip: /^\d{4,6}$/.test(location) ? location : null,
    });
    const bc = collector(id, o.user.id);
    bc({ type: 'search_started', search });
    runSearch(search, bc).catch(e => bc({ type: 'agent_log', message: 'Fatal: ' + e.message }));

    await waitDone(id, 50);
    const s = q.getSearch.get(id);
    const out = searchSummary(s);
    out.log_tail = (logs.get(id) || []).slice(-15);
    if (s.status === 'running') out.note = 'Still running — call get_search with this search_id (wait_seconds: 45) to keep following it.';
    return out;
  },

  async get_search(a) {
    const s = q.getSearch.get(String(a.search_id || ''));
    if (!s) throw new Error('No search with that id.');
    if (a.wait_seconds) await waitDone(s.id, Number(a.wait_seconds));
    const fresh = q.getSearch.get(s.id);
    const out = searchSummary(fresh);
    out.log_tail = (logs.get(s.id) || []).slice(-15);
    return out;
  },

  async stop_search(a) { stopSearch(String(a.search_id || '')); return { stopped: true }; },

  async list_searches(a) {
    const o = ownerUser(); if (o.error) throw new Error(o.error);
    return q.listSearchesByUser.all(o.user.id).slice(0, Math.min(100, a.limit || 20))
      .map(s => ({ search_id: s.id, category: s.category, location: s.location, status: s.status, leads_found: s.leads_found, created_at: s.created_at }));
  },

  async list_leads(a) {
    const o = ownerUser(); if (o.error) throw new Error(o.error);
    let rows = q.listLeadsByUser.all(o.user.id);
    if (a.status) rows = rows.filter(l => l.status === a.status);
    if (a.min_score != null) rows = rows.filter(l => (l.ai_score || 0) >= a.min_score);
    return rows.slice(0, Math.min(500, a.limit || 50)).map(compact);
  },

  async update_lead(a) {
    const lead = q.getLead.get(String(a.lead_id || ''));
    if (!lead) throw new Error('No lead with that id.');
    const sets = [], vals = {};
    for (const [k, type] of Object.entries(EDITABLE)) {
      if (a[k] === undefined) continue;
      let v = a[k];
      if (type === 'int') { v = v === null || v === '' ? null : Math.round(Number(v)); if (Number.isNaN(v)) throw new Error(`${k} must be a number`); }
      else v = v === null ? null : String(v).slice(0, 5000);
      if (k === 'ai_score' && v != null) v = Math.max(0, Math.min(10, v));
      sets.push(`${k} = @${k}`); vals[k] = v;
    }
    if (!sets.length) throw new Error('Nothing to update — pass at least one field.');
    db.prepare(`UPDATE leads SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = @id`).run({ ...vals, id: lead.id });
    return compact(q.getLead.get(lead.id));
  },

  async app_status() {
    const o = ownerUser();
    const serper = Object.keys(process.env).filter(k => /^SERPER_API_KEY(_\d+)?$/.test(k) && process.env[k]).length;
    return {
      web_app: webStatus,
      login: o.error ? o.error : `log in at the web app with ${o.user.email}`,
      discovery: process.env.GOOGLE_PLACES_API_KEY ? 'Google Places' : serper ? `Serper (${serper} key${serper > 1 ? 's' : ''})` : 'free OpenStreetMap + DuckDuckGo/Bing (add a free SERPER_API_KEY for better results)',
      app_ai: (process.env.DEEPSEEK_API_KEY || process.env.OPENAI_API_KEY) ? 'API key set' : 'none — you (Claude) are the brain',
      total_leads: o.user ? q.listLeadsByUser.all(o.user.id).length : 0,
    };
  },
};

const INSTRUCTIONS = `You are the brain of LeadHunter, the user's personal lead-finding app. The user sells websites to local businesses that don't have one.
Workflow:
1. Run find_leads (follow with get_search until status is done).
2. For each lead, do the judgment the paid AI used to do, using your own web search / page fetching: confirm the business is real and local, confirm it really has no proper website (Facebook/Instagram/linktree/menu-only pages don't count), find or verify a direct phone number, Instagram/TikTok and email. Never invent data — leave a field empty if you can't verify it.
3. Save results with update_lead: verified contact fields, ai_score 0–10 (10 = active business, reachable, clearly needs a website), a one-or-two sentence ai_reasoning, and a short friendly outreach_message the user can send.
4. Summarize the best leads for the user in plain, simple language (the user is not technical). Remind them they can view and export everything at http://localhost:${PORT}.`;

// ── MCP plumbing ─────────────────────────────────────────────────────────────
function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }

async function handle(msg) {
  const { id, method, params } = msg;
  const reply = (result) => id !== undefined && send({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => id !== undefined && send({ jsonrpc: '2.0', id, error: { code, message } });
  try {
    if (method === 'initialize') {
      return reply({
        protocolVersion: (params && params.protocolVersion) || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'leadhunter', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      });
    }
    if (method === 'ping') return reply({});
    if (method === 'tools/list') return reply({ tools: TOOLS });
    if (method === 'tools/call') {
      const h = handlers[params && params.name];
      if (!h) return fail(-32602, 'Unknown tool');
      try {
        const out = await h((params && params.arguments) || {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true });
      }
    }
    if (method && method.startsWith('notifications/')) return;
    return fail(-32601, 'Method not found: ' + method);
  } catch (e) { fail(-32603, e.message); }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (!line) continue;
    let msg; try { msg = JSON.parse(line); } catch { continue; }
    handle(msg);
  }
});
process.stdin.on('end', () => process.exit(0));

startWebApp();
