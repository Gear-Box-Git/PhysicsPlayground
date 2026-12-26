'use strict';
/* The Windows app: the LAN server with the game packed inside, opened in its own window.
 * Built by tools/build-exe.js. */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sea = require('node:sea');
const { run, addresses } = require('./lan-server.js');

/** A browser that can show one page as an app window. Every Windows 10 and 11 computer has Edge. */
function findBrowser() {
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  for (const exe of ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe']) {
    for (const r of roots) if (fs.existsSync(path.join(r, exe))) return path.join(r, exe);
  }
  return null;
}

function openWindow(url) {
  const browser = findBrowser(), started = Date.now();
  const anyBrowser = () => spawn('cmd', ['/c', 'start', '""', url], { windowsVerbatimArguments: true, stdio: 'ignore' }).on('error', () => {});
  if (!browser) { anyBrowser(); return; }
  // A profile of its own keeps the window separate, so closing it can also stop the game.
  const profile = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'PhysicsPlayground');
  const win = spawn(browser, ['--app=' + url, '--user-data-dir=' + profile, '--window-size=1280,760', '--no-first-run', '--no-default-browser-check'], { stdio: 'ignore' });
  win.on('error', anyBrowser);
  win.on('exit', () => { if (Date.now() - started > 5000) process.exit(0); }); // sooner means another copy's window took over
}

const files = new Map(JSON.parse(sea.getAsset('files.json', 'utf8')).map(([name, text]) => [name, Buffer.from(text, 'utf8')]));
run(0, files, (port) => {
  console.log('\n  PHYSICS PLAYGROUND\n');
  console.log('  The game opens in its own window. Keep this window open while you play.\n');
  console.log('  LAN play: start the game on both computers and press L on each.');
  console.log('  Or open one of these in a browser on the other computer, then press L on both:\n');
  for (const a of addresses()) console.log('     http://' + a + ':' + port);
  console.log('\n  If Windows asks about the firewall, choose Allow so the other computer can reach you.\n');
  if (!process.argv.includes('--no-window')) openWindow('http://localhost:' + port + '/');
});
