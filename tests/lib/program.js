// The real server as a program of its own, on a free port, with nothing outside reachable (lib/preload.js).
//   const S = await require('./lib/program')('name', { SOME_SETTING: '1' });   S.url, S.port, S.dir, S.child, S.log(), S.stop()
const net = require('net'), path = require('path'), { spawn } = require('child_process'), { APP, withoutSettings, dataFolder } = require('./clean');
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });

module.exports = async (name, env = {}) => {
  const dir = dataFolder(name), port = await freePort(); let log = '';
  const child = spawn(process.execPath, ['-r', path.join(__dirname, 'preload.js'), 'server.js'], {
    cwd: APP, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...withoutSettings(), DATA_DIR: dir, PORT: String(port), OWNER_EMAIL: 'owner@example.com', OWNER_PASSWORD: 'testpassword123', ...env },
  });
  child.stdout.on('data', x => { log += x; }); child.stderr.on('data', x => { log += x; });
  process.on('exit', () => child.kill());
  const url = `http://localhost:${port}`;
  for (let i = 0; ; i++) {
    try { await fetch(url + '/api/health'); break; } catch (e) { if (i > 100 || child.exitCode !== null) throw new Error('the server did not start: ' + log.slice(-600)); await new Promise(r => setTimeout(r, 100)); }
  }
  return { url, port, dir, child, log: () => log, stop: () => child.kill() };
};
module.exports.freePort = freePort;
