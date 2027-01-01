// ok('what should be so', condition, what was there instead)   prints a line for each; end() closes the program, with an error if one failed.
let bad = 0;
const ok = (name, good, extra = '') => { if (!good) bad++; console.log((good ? '  ok   ' : '  FAIL ') + name, good ? '' : JSON.stringify(extra)); };
const end = () => process.exit(bad ? 1 : 0);
module.exports = { ok, end };
