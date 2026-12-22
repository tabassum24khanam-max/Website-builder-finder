// Public pages for the free samples. They share this app's domain, so the
// sandbox keeps their scripts away from the owner's login and data.
const express = require('express');
const { render } = require('../lib/samples');
const router = express.Router();
router.get('/:slug', (req, res) => {
  const html = render(req.params.slug);
  if (!html) return res.status(404).type('html').send('<!doctype html><meta name="viewport" content="width=device-width"><p style="font:16px system-ui;padding:24px">This sample is no longer available.</p>');
  res.set({
    'Content-Security-Policy': 'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation',
    'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache',
  }).type('html').send(html);
});
module.exports = router;
