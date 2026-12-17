'use strict';
// Runs in its own terminal window: starts Claude Code for one task.
const fs = require('fs'), { spawnSync } = require('child_process');
const f = process.argv[2], j = JSON.parse(fs.readFileSync(f, 'utf8')); fs.unlinkSync(f);
const args = j.resume ? ['--resume', j.resume] : ['--session-id', j.session, '--', j.prompt];
const r = spawnSync(j.exe, args, { cwd: j.cwd, stdio: 'inherit' });
if (r.error || r.status) { console.log('\nClaude Code stopped' + (r.error ? ': ' + r.error.message : ` (code ${r.status})`) + '. Press Enter to close.'); try { fs.readSync(0, Buffer.alloc(1)); } catch { } }
