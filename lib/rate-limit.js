// Small in-memory rate limiter (no dependency). Fixed window per key. State
// resets on redeploy, which is fine for abuse protection — it isn't a
// billing control. Behind Railway's proxy `trust proxy` is set, so req.ip is
// the real client address.
function rateLimit({ windowMs, max, keyFn, message }) {
  const hits = new Map(); // key -> { count, resetAt }
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, Math.min(windowMs, 10 * 60 * 1000));
  sweep.unref();

  return (req, res, next) => {
    const key = keyFn ? keyFn(req) : req.ip;
    if (!key) return next();
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.resetAt <= now) { h = { count: 0, resetAt: now + windowMs }; hits.set(key, h); }
    h.count++;
    if (h.count > max) {
      const retry = Math.ceil((h.resetAt - now) / 1000);
      res.set('Retry-After', String(retry));
      return res.status(429).json({ error: message || `Too many attempts. Try again in ${Math.ceil(retry / 60)} minute(s).` });
    }
    next();
  };
}

module.exports = { rateLimit };
