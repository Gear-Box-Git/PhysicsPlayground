'use strict';
/* Runs the built exe on Windows: node test/exe.smoke.js. Two copies must serve the game, find each other
 * and pass messages; then one is opened the way a player opens it and must show its window and stop with it. */
const { spawn, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const path = require('node:path');
const EXE = path.join(__dirname, '../dist/PhysicsPlayground.exe');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(f, what, ms) {
  const end = Date.now() + (ms || 20000);
  for (;;) {
    const v = await Promise.resolve().then(f).catch(() => null);
    if (v) return v;
    if (Date.now() > end) throw new Error('Timed out: ' + what);
    await sleep(100);
  }
}
const text = (port, p) => fetch('http://127.0.0.1:' + port + p).then((r) => (r.ok ? r.text() : null));
function join(port) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/play', { headers: { origin: 'http://127.0.0.1:' + port } });
  ws.got = [];
  ws.onmessage = (e) => ws.got.push(e.data);
  ws.onerror = () => {};
  return ws;
}
const ps = (cmd) => execFileSync('powershell', ['-NoProfile', '-Command', cmd + '; exit 0'], { encoding: 'utf8' }).trim();

(async () => {
  const run = (...args) => { const p = spawn(EXE, args, { stdio: 'inherit' }); p.on('exit', (code) => { p.done = true; p.code = code; }); return p; };
  const one = run('--no-window');
  await until(() => text(8080, '/lan'), 'first copy answers');
  const two = run('--no-window');
  await until(() => text(8081, '/lan'), 'second copy answers');
  assert.match(await text(8080, '/'), /<canvas/);
  assert.match(await text(8080, '/js/sim.js'), /createSim/);
  assert.match(await text(8080, '/vendor/planck.min.js'), /planck/i);

  const a = join(8080), b = join(8081);
  await until(() => a.got.includes('!open') && b.got.includes('!open'), 'copies find each other');
  a.send('{"k":"hello"}');
  await until(() => b.got.includes('{"k":"hello"}'), 'message passed on');
  a.close(); b.close(); one.kill(); two.kill();
  console.log('LAN between two copies: ok');
  await until(() => one.done && two.done, 'copies stopped');

  // The title comes from the page itself, so seeing it means the game was served and loaded.
  const win = "Get-Process msedge,chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -eq 'Physics Playground' }";
  const app = run();
  await until(() => ps(win + ' | ForEach-Object { $_.Id }'), 'game window', 60000);
  await sleep(5500);
  assert.ok(!app.done, 'the game keeps running while its window is open');
  ps(win + ' | ForEach-Object { [void]$_.CloseMainWindow() }');
  await until(() => app.done, 'closing the window stops the game', 30000);
  assert.equal(app.code, 0);
  console.log('Window opens, and closing it stops the game: ok');
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
