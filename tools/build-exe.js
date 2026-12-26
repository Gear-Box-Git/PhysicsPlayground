'use strict';
/* Builds dist/PhysicsPlayground.exe on any system: node tools/build-exe.js
 * It is the official Windows build of this same Node version with the game packed inside. */
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..'), OUT = path.join(ROOT, 'dist');
const VERSION = require('../package.json').version;
const FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

async function download(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(url + ' ' + r.status);
  return Buffer.from(await r.arrayBuffer());
}

/** Packs the game into Node's exe the way Node looks for it: a resource, plus a marker switched on.
 *  Also sets our own name and icon, so Windows doesn't show "Node.js" in its firewall question. This also takes
 *  off Node's signature, which packing the game in would break anyway. */
async function pack(exe, blob) {
  const { NtExecutable, NtExecutableResource, Data, Resource } = await import(pathToFileURL(path.join(OUT, 'tools/node_modules/resedit/dist/index.js')));
  const pe = NtExecutable.from(exe, { ignoreCert: true }), res = NtExecutableResource.from(pe);
  const icon = Data.IconFile.from(fs.readFileSync(path.join(ROOT, 'assets/icon.ico')));
  const group = Resource.IconGroupEntry.fromEntries(res.entries)[0];
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icon.icons.map((i) => i.data));
  const info = Resource.VersionInfo.fromEntries(res.entries)[0];
  const lang = info.getAllLanguagesForStringValues()[0];
  const [a, b, c] = VERSION.split('.').map(Number);
  info.setFileVersion(a, b, c, 0, lang.lang);
  info.setProductVersion(a, b, c, 0, lang.lang);
  info.setStringValues(lang, {
    FileDescription: 'Physics Playground', ProductName: 'Physics Playground', InternalName: 'PhysicsPlayground',
    OriginalFilename: 'PhysicsPlayground.exe', CompanyName: '', LegalCopyright: 'Includes Node.js, copyright Node.js contributors'
  });
  info.outputToResourceEntries(res.entries);
  res.entries.push({ type: 10, id: 'NODE_SEA_BLOB', lang: 0, codepage: 0, bin: new Uint8Array(blob).buffer });
  res.outputResource(pe);
  const out = Buffer.from(pe.generate()), fuse = out.indexOf(FUSE + ':0');
  if (fuse < 0 || out.indexOf(FUSE, fuse + 1) >= 0) throw new Error('This Node build has no single place to pack a game into');
  out[fuse + FUSE.length + 1] = '1'.charCodeAt(0);
  return out;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const at = (f) => path.join(OUT, f);

  const names = ['index.html'].concat(...['js', 'vendor'].map((d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.js')).map((f) => d + '/' + f)));
  fs.writeFileSync(at('files.json'), JSON.stringify(names.map((f) => [f, read(f)])));

  // One script holding the app and the two LAN modules.
  const mods = ['lan-find.js', 'lan-server.js', 'app.js'];
  fs.writeFileSync(at('app.bundle.js'), "'use strict';\nconst mods = {}, load = (n) => (n.startsWith('./') ? mods[n.slice(2)].exports : require(n));\nload.main = null;\n"
    + mods.map((f) => 'mods[' + JSON.stringify(f) + '] = { exports: {} };\n(function (module, exports, require) {\n' + read(f).replace(/^#!.*/, '') + '\n})(mods[' + JSON.stringify(f) + '], mods[' + JSON.stringify(f) + '].exports, load);\n').join(''));
  fs.writeFileSync(at('sea.json'), JSON.stringify({ main: at('app.bundle.js'), output: at('app.blob'), disableExperimentalSEAWarning: true, assets: { 'files.json': at('files.json') } }));
  execFileSync(process.execPath, ['--experimental-sea-config', at('sea.json')], { stdio: 'inherit' });

  // The exe editor stays in dist/, out of the game itself.
  execFileSync('npm', ['install', '--silent', '--no-audit', '--no-fund', '--prefix', at('tools'), 'resedit@2.0.3'], { stdio: 'inherit', shell: process.platform === 'win32' });

  const base = 'https://nodejs.org/dist/' + process.version + '/';
  const cached = at('node-' + process.version + '.exe');
  if (!fs.existsSync(cached)) {
    const [exe, sums] = await Promise.all([download(base + 'win-x64/node.exe'), download(base + 'SHASUMS256.txt')]);
    const want = sums.toString().split('\n').find((l) => l.endsWith(' win-x64/node.exe')).split(' ')[0];
    if (crypto.createHash('sha256').update(exe).digest('hex') !== want) throw new Error('node.exe does not match its published checksum');
    fs.writeFileSync(cached, exe);
  }
  fs.writeFileSync(at('PhysicsPlayground.exe'), await pack(fs.readFileSync(cached), fs.readFileSync(at('app.blob'))));
  console.log('Built ' + at('PhysicsPlayground.exe'));
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
