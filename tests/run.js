// npm test                 everything, several side by side
// npm test -- restore      only the tests with "restore" in their name (several words: any of them)
// JOBS=1 npm test          one after the other      KEEP=1 npm test -- name   keeps what the test wrote, and says where
const fs = require('fs'), os = require('os'), path = require('path'), { spawn } = require('child_process');
const words = process.argv.slice(2), LIMIT = 240000;
const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js') && (!words.length || words.some(w => f.includes(w))));
// the ones that wait for time-outs say "(slow)" in their first line and start first; the others by length
const weight = f => { const s = fs.readFileSync(path.join(__dirname, f), 'utf8'); return s.length + (/\(slow\)/.test(s.split('\n')[0]) ? 1e9 : 0); };
const queue = [...files].sort((a, b) => weight(b) - weight(a));
const jobs = Math.max(1, Math.min(files.length, +process.env.JOBS || Math.min(4, os.cpus().length)));
if (!files.length) { console.log('No test has that name.'); process.exit(1); }

const run = file => new Promise(done => {
  const t = Date.now(), child = spawn(process.execPath, [path.join(__dirname, file)], { cwd: __dirname, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', late = false;
  child.stdout.on('data', x => { out += x; }); child.stderr.on('data', x => { out += x; });
  const clock = setTimeout(() => { late = true; child.kill('SIGKILL'); }, LIMIT);
  child.on('close', code => {
    clearTimeout(clock);
    const wrong = code !== 0 || /^\s*(FAIL|WRONG)\b/m.test(out), left = code === 77;
    const result = left ? 'left out' : late ? 'TOO SLOW' : wrong ? 'FAILED' : 'ok';
    console.log(`${result.padEnd(9)} ${file.replace('.test.js', '').padEnd(28)} ${((Date.now() - t) / 1000).toFixed(1).padStart(5)} s${left ? '   ' + out.trim().split('\n').pop().replace('LEFT OUT: ', '') : ''}`);
    if (!left && result !== 'ok' || process.env.KEEP || words.length && files.length === 1) console.log(out.trim().split('\n').slice(-60).map(l => '    ' + l.slice(0, 400)).join('\n'));
    done(result);
  });
});

(async () => {
  const t = Date.now(), results = [];
  console.log(`${files.length} tests, ${jobs} at a time. Nothing here reaches the internet or costs anything.`);
  await Promise.all(Array.from({ length: jobs }, async () => { while (queue.length) results.push(await run(queue.shift())); }));
  const n = r => results.filter(x => x === r).length, bad = n('FAILED') + n('TOO SLOW');
  console.log(`\n${n('ok')} ok, ${bad} failed${n('left out') ? `, ${n('left out')} left out` : ''} (${Math.round((Date.now() - t) / 1000)} s)`);
  process.exit(bad ? 1 : 0);
})();
