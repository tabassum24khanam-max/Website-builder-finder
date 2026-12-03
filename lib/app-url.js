// Public base URL used in emailed links (password reset). Never derived from
// the request Host header in production: an attacker could send a forged Host
// and get a reset link to THEIR domain emailed to a victim.
function appBaseUrl(req) {
  const configured = process.env.APP_URL || process.env.APP_BASE_URL;
  if (configured) return configured.replace(/\/+$/, '');
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN;
  if (process.env.NODE_ENV !== 'production' && req) return `${req.protocol}://${req.get('host')}`;
  return null;
}
module.exports = { appBaseUrl };
