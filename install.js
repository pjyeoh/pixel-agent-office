'use strict';
// Sets up the office on this PC. Safe to run again. Existing settings and layouts are backed up, never deleted.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), { spawnSync } = require('child_process');
const PA = path.join(os.homedir(), '.pixel-agents'), SRV = path.join(PA, 'office-server'), stamp = Date.now(), here = (...p) => path.join(__dirname, ...p);
const stop = m => { console.error('\n' + m); process.exit(1); };
if (Number(process.versions.node.split('.')[0]) < 20) stop('Please install Node.js 20 or newer from https://nodejs.org, then run this again.');
fs.mkdirSync(SRV, { recursive: true });

const pkg = path.join(SRV, 'node_modules', 'pixel-agents', 'package.json'), want = require('./office-server/package.json').dependencies['pixel-agents'];
let have = ''; try { have = JSON.parse(fs.readFileSync(pkg, 'utf8')).version; } catch { }
if (have === want) console.log('Live office: already installed');
else {
  console.log('Live office: downloading (about 42 MB)...');
  for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(here('office-server', f), path.join(SRV, f));
  const r = spawnSync('npm ci --ignore-scripts --no-audit --no-fund', { cwd: SRV, stdio: 'inherit', shell: true }); if (r.status) stop('The download failed. Check your internet connection, then run this again.');
}

if (fs.existsSync(here('office', 'layout.json'))) { // only branches with a custom office have this folder
  const pack = path.join(PA, 'luxury-office-pack'), lay = path.join(PA, 'layout.json'), cfg = path.join(PA, 'config.json');
  let c = {}; if (fs.existsSync(cfg)) { try { c = JSON.parse(fs.readFileSync(cfg, 'utf8')); } catch { stop('config.json in ' + PA + ' could not be read, so nothing was changed.'); } fs.copyFileSync(cfg, cfg + '.backup-' + stamp); }
  fs.cpSync(here('office', 'luxury-office-pack'), pack, { recursive: true });
  c.externalAssets = Array.isArray(c.externalAssets) ? c.externalAssets : [];
  if (!c.externalAssets.some(a => a && a.path && path.resolve(a.path).toLowerCase() === pack.toLowerCase())) { c.externalAssets.push({ id: 'asset-' + crypto.randomBytes(6).toString('hex'), kind: 'pack', origin: 'linked', path: pack }); fs.writeFileSync(cfg, JSON.stringify(c, null, 2)); }
  const next = fs.readFileSync(here('office', 'layout.json'));
  if (!fs.existsSync(lay) || !fs.readFileSync(lay).equals(next)) { if (fs.existsSync(lay)) fs.copyFileSync(lay, lay + '.backup-' + stamp); fs.writeFileSync(lay, next); }
  console.log('Luxury office: installed. Your old layout, if you had one, is saved as layout.json.backup-' + stamp);
} else console.log('Office layout: left as it is');
console.log('\nDone. Double-click "Start Control Center.cmd" to open it.');
