// Small in-memory limits (no dependency). State resets on redeploy, which is
// fine for abuse protection. It isn't a billing control.
const net = require('net');

// Who is calling? Railway's edge puts the visitor's own address in X-Real-IP
// (docs.railway.com/networking/public-networking/specs-and-limits). Counting
// hops in X-Forwarded-For can land on one of Railway's machines instead, and
// then all customers share one limit. One IPv6 visitor owns a whole /64.
const onRailway = () => !!(process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_PUBLIC_DOMAIN || process.env.RAILWAY_GIT_COMMIT_SHA);
function clientIp(req) {
  const real = onRailway() ? String(req.headers['x-real-ip'] || '').trim() : '';
  const ip = String((net.isIP(real) ? real : req.ip) || '').replace(/^::ffff:(?=\d+\.)/i, '');
  if (net.isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split('%')[0].split('::').map(p => (p ? p.split(':') : []));
  const all = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return all.slice(0, 4).map(h => parseInt(h, 16).toString(16)).join(':') + '::/64';
}

// Counts per key inside a fixed window that starts at the key's first hit.
function windowCounter(windowMs) {
  const hits = new Map(); // key -> { count, resetAt }
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, Math.min(windowMs, 10 * 60 * 1000)).unref();
  const live = (key) => { const h = hits.get(key); return h && h.resetAt > Date.now() ? h : null; };
  return {
    count: (key) => (live(key) || { count: 0 }).count,
    add(key) {
      let h = live(key);
      if (!h) { h = { count: 0, resetAt: Date.now() + windowMs }; hits.set(key, h); }
      h.count++;
      return h;
    },
  };
}

function rateLimit({ windowMs, max, keyFn = clientIp, message }) {
  const counter = windowCounter(windowMs);
  return (req, res, next) => {
    const key = keyFn(req);
    if (!key) return next();
    const h = counter.add(key);
    if (h.count > max) {
      const retry = Math.ceil((h.resetAt - Date.now()) / 1000);
      res.set('Retry-After', String(retry));
      return res.status(429).json({ error: message || `Too many attempts. Try again in ${Math.ceil(retry / 60)} minute(s).` });
    }
    next();
  };
}

module.exports = { rateLimit, windowCounter, clientIp };
