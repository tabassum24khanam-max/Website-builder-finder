// The Restore backup button in a browser, laptop and phone: a wrong file, a look at the backup, restore, undo.
const fs = require('fs'),
  path = require('path'),
  { dataFolder } = require('./lib/clean');
(async () => {
  const S = dataFolder('restore-files');
  require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'lib/make-backup.js'), S]);
  const H = await require('./lib/harness')('screens-restore'),
    { W, db, owner, sleep } = H,
    P = await require('./lib/browser')(H.port);
  const { ok, end } = require('./lib/check');
  for (const [k, o] of [
    ['laptop', { w: 1366, h: 768 }],
    ['phone', { w: 390, h: 800 }],
  ]) {
    const p = await P.open(o);
    await p.login('owner@example.com');
    await p.waitForSelector('#page-start', { state: 'visible' });
    await p.evaluate(() => navigateTo('owner'));
    await p.waitForFunction(() => /Last backup/.test(document.getElementById('owner-last-backup').textContent));
    await p.screenshot({ path: `${H.D}/${k}-1.png` });
    const box = () => p.evaluate(() => document.getElementById('owner-backup-box').innerText);
    await p.setInputFiles('#owner-restore-file', { name: 'holiday.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('no') });
    await p.waitForFunction(() => /not a LeadHunter/.test(document.getElementById('owner-backup-box').innerText));
    await p.screenshot({ path: `${H.D}/${k}-2.png` });
    await p.click('#owner-backup-box button');
    await p.setInputFiles('#owner-restore-file', S + '/backup.db');
    await p.waitForFunction(() => /In this backup/.test(document.getElementById('owner-backup-box').innerText));
    await p.screenshot({ path: `${H.D}/${k}-3.png` });
    console.log(await box());
    await p.click('#owner-backup-box >> text=Cancel');
    ok(k + ' cancel hides it', await p.evaluate(() => document.getElementById('owner-backup-box').style.display === 'none'));
    await p.setInputFiles('#owner-restore-file', S + '/backup.db');
    await p.waitForSelector('#owner-backup-box >> text=Yes, restore this backup');
    await Promise.all([p.waitForNavigation(), p.click('#owner-backup-box >> text=Yes, restore this backup')]);
    await p.waitForFunction(() => /Done/.test(document.getElementById('owner-backup-box').innerText));
    await sleep(700);
    await p.screenshot({ path: `${H.D}/${k}-4.png` });
    console.log(await box());
    ok(k + ' leads are in the page', (await p.evaluate(n => state.allLeads.length, 0)) > 5, await p.evaluate(() => state.allLeads.length));
    await p.click('#owner-backup-box button');
    await p.waitForSelector('#owner-backup-box >> text=Undo the restore');
    await sleep(300);
    await p.screenshot({ path: `${H.D}/${k}-5.png` });
    console.log(await box());
    await p.click('#owner-backup-box >> text=Undo the restore');
    await p.waitForSelector('#owner-backup-box >> text=Yes, undo the restore');
    console.log(await box());
    await Promise.all([p.waitForNavigation(), p.click('#owner-backup-box >> text=Yes, undo the restore')]);
    await p.waitForFunction(() => /back as it was/.test(document.getElementById('owner-backup-box').innerText));
    ok(k + ' undone', (await p.evaluate(() => state.currentUser.isOwner && state.allLeads.length)) === 0);
    await p.close?.();
    for (const f of ['before-restore.db']) fs.rmSync(H.D + '/' + f, { force: true });
  }
  console.log('page errors', P.errs.slice(0, 4), 'server errors', H.errs.slice(0, 3));
  await P.close();
  ok('no errors in the page', !P.errs.length, P.errs);
  end();
})().catch(e => {
  console.log('FAIL', e.stack.slice(0, 900));
  process.exit(1);
});
