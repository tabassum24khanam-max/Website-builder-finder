// A whole visit on a phone, while PayPal is in test mode: nobody can pay, the owner can try it. (slow)
require('./lib/customer-journey')(false).then(() => process.exit(0), e => {
  console.log('FAIL', e);
  process.exit(1);
});
