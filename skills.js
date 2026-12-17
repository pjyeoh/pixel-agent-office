'use strict';
// Skill collection: finds Claude skills on this PC, counts their use, and saves, collects or removes personal ones.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/, MAX_TEXT = 2e5, MAX_COPY = 30e6;
const BUILTIN = { 'claude-api': 'Helps write and update apps that use the Claude API.', dataviz: 'Makes clear, readable charts and dashboards.', 'code-review': 'Checks code changes for bugs.', simplify: 'Tidies changed code without changing what it does.', 'security-review': 'Checks code changes for security problems.',
  init: 'Writes a CLAUDE.md file so Claude understands a project.', run: 'Starts a project\'s app to see a change working.', loop: 'Repeats a request on a timer.', schedule: 'Sets up tasks that run in the cloud on a schedule.', 'update-config': 'Changes Claude Code settings.', 'fewer-permission-prompts': 'Reduces how often Claude asks for permission.',
  'keybindings-help': 'Changes keyboard shortcuts.', 'plugin-authoring': 'Makes changes to Claude Code\'s own look and behaviour.' };
const isDir = p => { try { return fs.statSync(p).isDirectory(); } catch { return false; } }; // a skill folder is often a shortcut to another folder
const dirs = d => { try { return fs.readdirSync(d, { withFileTypes: true }).filter(e => !e.name.startsWith('.') && (e.isDirectory() || (e.isSymbolicLink() && isDir(path.join(d, e.name))))).map(e => path.join(d, e.name)); } catch { return []; } };
const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

function meta(text) { // the few header forms skills use: plain, quoted, folded or wrapped values
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(text), o = {}; if (!m) return null; let k = null;
  for (const l of m[1].split(/\r?\n/)) { const x = /^([A-Za-z][\w-]*):[ \t]*(.*)$/.exec(l); if (x) { k = x[1]; o[k] = /^[>|][+-]?\d?$/.test(x[2].trim()) ? '' : x[2].trim(); } else if (k && /^\s/.test(l)) o[k] = (o[k] + ' ' + l.trim()).trim(); }
  for (const i in o) { const v = o[i]; if (/^".*"$/.test(v)) { try { o[i] = JSON.parse(v); } catch { o[i] = v.slice(1, -1); } } else if (/^'.*'$/.test(v)) o[i] = v.slice(1, -1).replace(/''/g, "'"); }
  return o;
}
function split(text) { // turns an uploaded file into the New skill form; other header settings are kept and shown to the user
  text = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); if (text.length > MAX_TEXT) throw new Error('That file is too large'); if (!text.trim() || text.includes('\0')) throw new Error('That file has no readable text');
  const m = meta(text); if (!m) return { name: '', desc: '', body: text.trim(), extra: '', keys: [] };
  const h = /^---\n([\s\S]*?)\n---[ \t]*(\n|$)/.exec(text), keep = [], keys = []; let on = false;
  for (const l of h[1].split('\n')) { const x = /^([A-Za-z][\w-]*):/.exec(l); if (x) { on = !/^(name|description)$/.test(x[1]); if (on) keys.push(x[1]); } if (on && l.trim()) keep.push(l); }
  return { name: m.name || '', desc: m.description || '', body: text.slice(h[0].length).trim(), extra: keep.join('\n'), keys };
}
function tree(dir) { // links are never followed
  const out = []; let size = 0, links = false;
  (function go(d, rel) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (out.length > 2000) return; const p = path.join(d, e.name), r = rel + e.name; if (e.isSymbolicLink()) links = true; else if (e.isDirectory()) go(p, r + '/'); else if (e.isFile()) { out.push(r); size += fs.statSync(p).size; } } })(dir, '');
  return { files: out, size, links };
}

module.exports = function ({ home, data, projects, uses }) {
  const MINE = path.join(home, '.claude', 'skills'), MARKET = path.join(home, '.claude', 'plugins', 'marketplaces'), GONE = path.join(data, 'removed-skills'), cache = new Map();
  function load(dir, kind, extra) {
    const f = path.join(dir, 'SKILL.md'); let st; try { st = fs.statSync(f); } catch { return null; }
    let c = cache.get(f); if (!c || c.at !== st.mtimeMs) {
      const text = fs.readFileSync(f, 'utf8'), m = meta(text) || {}, t = tree(dir);
      cache.set(f, c = { at: st.mtimeMs, desc: m.description || '', files: t.files.length, code: t.files.some(x => /\.(py|js|mjs|cjs|ts|sh|ps1|bat|cmd|exe|rb)$/i.test(x)), plugin: /CLAUDE_PLUGIN_ROOT/.test(text), typedOnly: m['disable-model-invocation'] === 'true' });
    }
    const name = path.basename(dir); // Claude Code names a skill after its folder
    return { id: crypto.createHash('sha1').update(dir.toLowerCase()).digest('hex').slice(0, 16), name, cmd: '/' + name, kind, dir, ...c, ...extra };
  }
  function items() {
    const out = [], add = (d, k, x) => { const i = load(d, k, x); if (i) out.push(i); }, seen = new Set();
    for (const d of dirs(MINE)) if (path.basename(d) !== 'synced') add(d, 'mine');
    for (const p of projects()) { const k = path.resolve(p.cwd).toLowerCase(); if (seen.has(k) || same(p.cwd, home)) continue; seen.add(k); for (const d of dirs(path.join(p.cwd, '.claude', 'skills'))) add(d, 'project', { project: p.key }); }
    for (const a of dirs(path.join(MINE, 'synced'))) for (const d of dirs(a)) add(d, 'account', { cmd: '/anthropic-skills:' + path.basename(d) });
    for (const m of dirs(MARKET)) for (const g of ['plugins', 'external_plugins']) for (const p of dirs(path.join(m, g))) for (const d of dirs(path.join(p, 'skills'))) add(d, 'catalog', { pack: path.basename(p) });
    for (const d of dirs(GONE)) add(d, 'removed', { name: path.basename(d).replace(/\.\d+$/, '') });
    return out;
  }
  function list() {
    const all = items(), U = uses(), took = new Set(), mine = new Set(all.filter(i => i.kind === 'mine').map(i => i.name));
    const tally = f => { let n = 0, last = 0; const by = {}; for (const u of U) if (!took.has(u) && f(u)) { took.add(u); n += u.n; last = Math.max(last, u.last); by[u.project] = (by[u.project] || 0) + u.n; } return { used: n, last, by }; };
    const bare = u => u.name.replace(/^\//, '');
    for (const k of ['project', 'mine', 'account']) for (const i of all) if (i.kind === k) Object.assign(i, tally(u => k === 'account' ? bare(u) === 'anthropic-skills:' + i.name : bare(u) === i.name && (k === 'mine' || u.project === i.project)));
    const names = new Set([...Object.keys(BUILTIN), ...U.filter(u => !took.has(u) && u.name[0] !== '/').map(u => u.name)]);
    for (const n of names) all.push({ id: 'b-' + n, name: n, cmd: '/' + n, kind: 'builtin', desc: BUILTIN[n] || 'Your agents used this before, but it was not found on this PC now.', missing: !BUILTIN[n], ...tally(u => bare(u) === n) });
    for (const i of all) if (i.kind === 'catalog') i.have = mine.has(i.name);
    return all.map(({ dir, at, ...i }) => i);
  }
  const find = (id, kinds) => { const i = items().find(x => x.id === id); if (!i || !kinds.includes(i.kind)) throw new Error('That skill was not found. Reload the page.'); return i; };
  const free = (root, name) => { const d = path.join(root, name); if (name === 'synced' || fs.existsSync(d)) throw new Error(`You already have a skill called "${name}"`); return d; };
  function copy(from, to) {
    from = fs.realpathSync(from);
    const t = tree(from); if (t.links) throw new Error('This skill contains links to other files, so it was not copied'); if (t.size > MAX_COPY || t.files.length > 2000) throw new Error('This skill is too large to copy');
    const tmp = path.join(path.dirname(to), '.new-' + crypto.randomUUID()); fs.mkdirSync(path.dirname(to), { recursive: true });
    try { fs.cpSync(from, tmp, { recursive: true }); fs.renameSync(tmp, to); } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
  }
  function read(id) { const i = find(id, ['mine', 'project', 'account', 'catalog', 'removed']), f = path.join(i.dir, 'SKILL.md'), t = fs.readFileSync(f, 'utf8'); return { id, text: t.slice(0, MAX_TEXT), cut: t.length > MAX_TEXT, files: tree(i.dir).files.slice(0, 200), folder: i.dir }; }
  function act(op, b) {
    if (op === 'add') {
      const name = String(b.name || '').trim().toLowerCase().replace(/[\s_]+/g, '-'), desc = String(b.desc || '').replace(/\s+/g, ' ').trim(), body = String(b.body || '').trim();
      if (name.length > 64 || !NAME.test(name)) throw new Error('Use letters, numbers and spaces in the name'); if (!desc || desc.length > 1024) throw new Error('Say when agents should use it, in up to 1024 characters'); if (!body) throw new Error('Write the instructions'); if (body.length > MAX_TEXT) throw new Error('The instructions are too long');
      const extra = String(b.extra || '').trim(); if (extra && (extra.length > 2e4 || /^(---|name:|description:)/m.test(extra))) throw new Error('The settings in that file could not be read');
      let root = MINE; if (b.project) { const p = projects().find(x => x.key === b.project); if (!p || !fs.existsSync(p.cwd)) throw new Error('That project folder was not found'); root = path.join(p.cwd, '.claude', 'skills'); }
      const d = free(root, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'SKILL.md'), `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(desc)}\n${extra ? extra + '\n' : ''}---\n\n${body}\n`);
    } else if (op === 'edit') {
      const i = find(b.id, ['mine']), f = path.join(i.dir, 'SKILL.md'), t = String(b.text || ''), m = meta(t); if (!m || !m.description) throw new Error('Keep the part between the two --- lines at the top, including "description:"'); if (t.length > MAX_TEXT) throw new Error('That is too long');
      if (fs.readFileSync(f, 'utf8') !== b.was) throw new Error('This skill was changed somewhere else. Close it and open it again.');
      fs.writeFileSync(f + '.tmp', t); fs.renameSync(f + '.tmp', f);
    } else if (op === 'collect') {
      const i = find(b.id, ['catalog', 'project']); if (i.plugin) throw new Error('This skill only works as part of its full plugin'); copy(i.dir, free(MINE, i.name));
    } else if (op === 'remove') { const i = find(b.id, ['mine']), to = path.join(GONE, i.name + '.' + Date.now()); copy(i.dir, to); if (fs.lstatSync(i.dir).isSymbolicLink()) fs.unlinkSync(i.dir); else fs.rmSync(i.dir, { recursive: true }); } // copied first, so nothing is lost if this fails
    else if (op === 'restore') { const i = find(b.id, ['removed']); copy(i.dir, free(MINE, i.name)); fs.rmSync(i.dir, { recursive: true }); }
    else return false;
  }
  return { list, read, act, split, mineCount: () => dirs(MINE).filter(d => path.basename(d) !== 'synced' && fs.existsSync(path.join(d, 'SKILL.md'))).length };
};
