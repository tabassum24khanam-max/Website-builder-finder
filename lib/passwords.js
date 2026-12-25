// Checking a password is a third of a second of pure computing. It runs on a
// second thread, so a rush of sign-ups can't freeze the app for everyone else.
const { Worker, isMainThread, parentPort } = require('worker_threads');
const bcrypt = require('bcryptjs');

const work = ({ password, hash }) => (hash === undefined ? bcrypt.hashSync(password, 12) : bcrypt.compareSync(password, String(hash)));

if (!isMainThread) {
  parentPort.on('message', job => parentPort.postMessage({ id: job.id, result: work(job) }));
} else {
  const waiting = new Map();
  let worker = null, lastId = 0;
  const start = () => {
    worker = new Worker(__filename);
    worker.unref();
    worker.on('message', ({ id, result }) => { const w = waiting.get(id); waiting.delete(id); if (w) w.done(result); });
    worker.on('error', e => console.error('Password thread stopped:', e.message));
    worker.on('exit', () => { // nobody is left waiting: finish their turn right here
      worker = null;
      const left = [...waiting.values()];
      waiting.clear();
      for (const w of left) w.done(work(w.job));
    });
  };
  const run = job => new Promise(done => {
    if (!worker) start();
    job.id = ++lastId;
    waiting.set(job.id, { job, done });
    worker.postMessage(job);
  });
  module.exports = { hash: password => run({ password }), check: (password, hash) => run({ password, hash: String(hash) }) };
}
