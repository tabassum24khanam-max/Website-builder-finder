// A whole visit on a phone, with PayPal live: pay, upgrade, cancel, refund, and the daily limit for new visitors. (slow)
require('./lib/customer-journey')(true).then(() => process.exit(0), e => {
  console.log('FAIL', e);
  process.exit(1);
});
