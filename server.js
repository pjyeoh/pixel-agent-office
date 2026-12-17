'use strict';
// Agent Control Center: local-only dashboard for Claude Code sessions. No dependencies.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { spawn } = require('child_process');
const HOME = process.env.ACC_HOME || os.homedir(), PORT = Number(process.env.ACC_PORT || 4777), DIR = process.env.ACC_DATA || __dirname;
const PROJECTS = path.join(HOME, '.claude', 'projects'), LIVE = path.join(HOME, '.claude', 'sessions');
const STORE = path.join(DIR, 'data.json'), HIST = path.join(DIR, 'history.json'), TOKEN = crypto.randomBytes(24).toString('hex');
const STUCK_MS = 10 * 60e3, OLD_IDLE_MS = 12 * 3600e3;

// US$ per million tokens: input, output, cache read. Cache writes are 1.25x (5 min) or 2x (1 hour) input.
const PRICES = [['fable-5-2', 8, 40, .2], ['mythos-5-2', 8, 40, .2], ['fable-5-1', 10, 50, .25], ['mythos-5-1', 10, 50, .25], ['fable-5', 10, 50, 1], ['mythos-5', 10, 50, 1],
  ['opus-5-5', 4, 20, .2], ['opus-5', 5, 25, .5], ['opus-4-8', 5, 25, .5], ['opus-4-7', 5, 25, .5], ['opus-4-6', 5, 25, .5], ['opus-4-5', 5, 25, .5],
  ['sonnet-5-5', 2, 10, .1], ['sonnet-5', 2, 10, .2], ['sonnet-4-6', 3, 15, .3], ['sonnet-4-5', 3, 15, .3], ['haiku-5-5', .1, .5, .01], ['haiku-4-5', 1, 5, .1]];
function costOf(model, u) {
  const p = PRICES.find(x => model.startsWith('claude-' + x[0])); if (!p) return null;
  const inp = u.input_tokens || 0, cr = u.cache_read_input_tokens || 0, cw = u.cache_creation_input_tokens || 0;
  const h1 = (u.cache_creation && u.cache_creation.ephemeral_1h_input_tokens) || 0, m5 = Math.max(0, cw - h1);
  let k = u.speed === 'fast' ? 2 : 1; if (p[0] === 'haiku-5-5' && inp + cr + cw > 1e5) k *= 5;
  return k * (inp * p[1] + (u.output_tokens || 0) * p[2] + cr * p[3] + m5 * p[1] * 1.25 + h1 * p[1] * 2) / 1e6;
}
const limitOf = m => /haiku-4|opus-4-5|sonnet-4-5/.test(m || '') ? 2e5 : 1e6;
const pad = n => String(n).padStart(2, '0');
const dayOf = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// ---------- transcripts ----------
const files = new Map(), sessions = new Map(), seen = new Set(), archive = new Map(), projects = new Map(), unpriced = new Set();
let ready = false, scanning = false, dirty = false;
function project(key) { key = key.toLowerCase(); if (!projects.has(key)) projects.set(key, { key, name: null, cwd: null }); return projects.get(key); }
function session(id, key) {
  if (!sessions.has(id)) sessions.set(id, { id, project: project(key).key, title: '', prompt: '', model: '', ctx: 0, cost: 0, out: 0, tokens: 0, replies: 0, prompts: 0, tools: {}, errors: 0, apiErrors: 0, files: new Set(), first: 0, last: 0, act: '', subs: new Map(), usage: new Map(), days: {}, ids: [], recent: [], pending: new Map(), skills: {}, file: '' });
  return sessions.get(id);
}
function dayStat(s, t, j, k, v) { // a resumed session can repeat old lines, so each line counts once
  if (!t) return; const u = k + (j.uuid || '') + (v || ''); if (j.uuid && seen.has(u)) return; seen.add(u);
  const d = s.days[dayOf(t)] || (s.days[dayOf(t)] = { prompts: 0, errors: 0, files: [] }); if (k === 'files') { if (!d.files.includes(v)) d.files.push(v); } else d[k]++;
}
function useSkill(s, name, t, key) { // key stops a resumed session counting an old use again
  if (!name || name.length > 120 || seen.has(key)) return; seen.add(key); s.ids.push(key); dirty = true;
  const k = s.skills[name] || (s.skills[name] = { n: 0, last: 0 }); k.n++; k.last = Math.max(k.last, t);
}
function describe(b) {
  const i = b.input || {}, f = i.file_path || i.notebook_path || i.path;
  if (f && /Read|Edit|Write/.test(b.name)) return `${{ Read: 'Reading', Edit: 'Editing', Write: 'Writing' }[b.name] || b.name} ${path.basename(String(f))}`;
  return clip(`${b.name}${i.description ? ': ' + i.description : i.pattern ? ': ' + i.pattern : i.query ? ': ' + i.query : ''}`, 110);
}
function line(s, l, meta) {
  const isA = l.includes('"type":"assistant"'), isU = !isA && l.includes('"type":"user"');
  if (!isA && !isU && !/"type":"(ai-title|custom-title|last-prompt)"|"subtype":"api_error"/.test(l)) return;
  let j; try { j = JSON.parse(l); } catch { return; }
  const p = projects.get(s.project);
  if (j.cwd && !p.cwd && !meta.sub) { p.cwd = j.cwd; p.name = path.basename(j.cwd); if (j.cwd.toLowerCase() === HOME.toLowerCase()) p.name = 'Home folder'; }
  const t = Date.parse(j.timestamp) || 0; if (t) { s.last = Math.max(s.last, t); if (!s.first || t < s.first) s.first = t; if (meta.sub) meta.sub.last = Math.max(meta.sub.last, t); if (isA && t > Date.now() - 36e5) s.recent.push(t); }
  if (j.type === 'ai-title') s.title = s.custom || clip(j.aiTitle || j.title, 90);
  else if (j.type === 'custom-title') s.title = s.custom = clip(j.customTitle || j.title, 90);
  else if (j.type === 'last-prompt') s.prompt = clip(j.lastPrompt || j.prompt, 160) || s.prompt;
  else if (j.type === 'system') s.apiErrors++;
  else if (j.type === 'user') {
    const c = j.message && j.message.content;
    const cmd = !meta.sub && typeof c === 'string' && /^\s*<command-/.test(c) && /<command-name>(\/[\w:.-]+)<\/command-name>/.exec(c); if (cmd && j.uuid) useSkill(s, cmd[1], t, 'c' + j.uuid);
    if (Array.isArray(c) && c.some(b => b.type === 'tool_result')) { for (const b of c) if (b.type === 'tool_result') { s.pending.delete(b.tool_use_id); if (b.is_error) { s.errors++; dayStat(s, t, j, 'errors', b.tool_use_id); } } }
    else if (!meta.sub && !j.isMeta && !j.isSidechain && !(j.origin && j.origin.kind && j.origin.kind !== 'human')) {
      const txt = typeof c === 'string' ? c : (c || []).filter(b => b.type === 'text').map(b => b.text).join(' ');
      if (txt && !/^\s*<(command-|local-command|system-reminder|task-notification)/.test(txt)) { s.prompts++; dayStat(s, t, j, 'prompts'); s.pending.clear(); s.act = 'Starting on your request'; }
    }
  } else if (j.type === 'assistant') {
    const m = j.message, model = m.model || ''; if (model === '<synthetic>') return;
    for (const b of m.content || []) {
      if (b.type === 'tool_use') { s.tools[b.name] = (s.tools[b.name] || 0) + 1; if (b.name === 'Skill' && b.input) useSkill(s, String(b.input.skill || '').replace(/^\//, ''), t, 'k' + b.id); if (!meta.sub) { s.act = describe(b); s.pending.set(b.id, b.name); } if (/^(Edit|Write|NotebookEdit)$/.test(b.name) && b.input) { const f = String(b.input.file_path || b.input.notebook_path || ''); s.files.add(f); dayStat(s, t, j, 'files', f); } }
      else if (b.type === 'text' && !meta.sub) s.act = 'Replying';
    }
    const u = m.usage; if (!u) return;
    if (!meta.sub) { s.model = model; s.ctx = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); }
    if (m.id && seen.has(m.id)) return; if (m.id) { seen.add(m.id); s.ids.push(m.id); } // one reply spans several lines, and resumed sessions copy old ones
    const c = costOf(model, u), tok = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
    if (c === null) unpriced.add(model);
    s.cost += c || 0; s.out += u.output_tokens || 0; s.tokens += tok; s.replies++;
    const k = `${dayOf(t)}|${model}`, r = s.usage.get(k) || { day: dayOf(t), project: s.project, model, cost: 0, out: 0, tokens: 0, replies: 0 };
    r.cost += c || 0; r.out += u.output_tokens || 0; r.tokens += tok; r.replies++; s.usage.set(k, r); dirty = true;
  }
}
async function readNew(f, s, meta) {
  let st; try { st = await fs.promises.stat(f); } catch { return; }
  let e = files.get(f); if (!e) files.set(f, e = { pos: 0, rest: Buffer.alloc(0) });
  if (st.size <= e.pos) return; // transcripts only grow
  const h = await fs.promises.open(f, 'r');
  try {
    const buf = Buffer.allocUnsafe(4 << 20);
    while (e.pos < st.size) {
      const { bytesRead: n } = await h.read(buf, 0, Math.min(buf.length, st.size - e.pos), e.pos); if (!n) break; e.pos += n;
      let d = Buffer.concat([e.rest, buf.subarray(0, n)]), a = 0, i;
      while ((i = d.indexOf(10, a)) >= 0) { line(s, d.toString('utf8', a, i), meta); a = i + 1; }
      e.rest = Buffer.from(d.subarray(a));
    }
  } finally { await h.close(); }
}
const ls = async d => { try { return await fs.promises.readdir(d, { withFileTypes: true }); } catch { return []; } };
async function walk(d, out = []) { for (const e of await ls(d)) { const p = path.join(d, e.name); if (e.isDirectory()) await walk(p, out); else if (e.name.endsWith('.jsonl')) out.push(p); } return out; }
async function scan() {
  if (scanning) return; scanning = true;
  try {
    for (const d of await ls(PROJECTS)) if (d.isDirectory()) for (const e of await ls(path.join(PROJECTS, d.name))) {
      const p = path.join(PROJECTS, d.name, e.name);
      if (e.isFile() && e.name.endsWith('.jsonl')) { const s = session(e.name.slice(0, -6), d.name); s.file = p; await readNew(p, s, {}); }
      else if (e.isDirectory() && !(archive.has(e.name) && !fs.existsSync(p + '.jsonl'))) for (const f of await walk(path.join(p, 'subagents'))) {
        const s = session(e.name, d.name); if (!s.subs.has(f)) s.subs.set(f, { last: 0 });
        await readNew(f, s, { sub: s.subs.get(f) });
      }
    }
    if (!ready || (dirty && Date.now() - lastSave > 6e4)) saveHistory();
    ready = true;
  } catch (err) { console.error('scan:', err.message); } finally { scanning = false; }
}

// ---------- permanent history ----------
// Claude Code removes old transcripts. Totals (never conversations) are kept here so cost and history survive.
let lastSave = 0, histOk = true;
function loadHistory() {
  let h; try { h = JSON.parse(fs.readFileSync(HIST, 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') return;
    try { fs.copyFileSync(HIST, HIST + '.damaged-' + Date.now()); h = JSON.parse(fs.readFileSync(HIST + '.bak', 'utf8')); } catch { histOk = false; console.error('history.json could not be read, so it will not be overwritten'); return; }
  }
  for (const p of h.projects || []) projects.set(p.key, p);
  for (const a of h.sessions || []) {
    archive.set(a.row.id, a);
    if (!fs.existsSync(a.file)) for (const id of a.ids) seen.add(id); // its replies stay counted here, not in a resumed copy
  }
}
function saveHistory() {
  if (!histOk) return; lastSave = Date.now(); dirty = false;
  for (const s of sessions.values()) if (s.replies && s.file && fs.existsSync(s.file)) archive.set(s.id, { row: row(s), usage: [...s.usage.values()], days: s.days, skills: s.skills, ids: s.ids, file: s.file });
  try {
    fs.writeFileSync(HIST + '.tmp', JSON.stringify({ version: 1, saved: new Date().toISOString(), projects: [...projects.values()], sessions: [...archive.values()] }));
    if (fs.existsSync(HIST)) fs.copyFileSync(HIST, HIST + '.bak'); fs.renameSync(HIST + '.tmp', HIST);
  } catch (e) { dirty = true; console.error('history:', e.message); }
}
loadHistory();

// ---------- live sessions ----------
let live = [];
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
async function scanLive() {
  const out = [];
  for (const e of await ls(LIVE)) if (e.name.endsWith('.json')) {
    try { const j = JSON.parse(await fs.promises.readFile(path.join(LIVE, e.name), 'utf8')); if (Number.isInteger(j.pid) && alive(j.pid)) out.push(j); } catch { }
  }
  live = out;
}
function state(j, s) {
  const now = Date.now(), since = j.statusUpdatedAt || j.updatedAt || now, asks = s ? [...s.pending.values()] : [];
  if (asks.includes('AskUserQuestion')) return ['needs', 'Asking you a question', since];
  if (asks.includes('ExitPlanMode')) return ['needs', 'Plan ready for approval', since];
  const quiet = now - Math.max(s ? s.last : 0, since);
  if (/wait|permission|input|blocked/i.test(j.status || '')) return ['needs', 'Needs you', since];
  if (j.status === 'busy') return quiet > STUCK_MS ? ['stuck', 'Quiet for a while', since] : ['busy', 'Working', since];
  if (j.status === 'shell') return ['busy', 'Running a background command', since];
  if (j.status === 'idle') return now - since > OLD_IDLE_MS ? ['old', 'Idle a long time', since] : ['idle', 'Finished, your turn', since];
  return ['idle', j.status || 'Open', since];
}

// ---------- tasks & settings ----------
let store = { tasks: [], settings: { dailyBudget: 0 } };
try { store = Object.assign(store, JSON.parse(fs.readFileSync(STORE, 'utf8'))); } catch (e) { if (e.code !== 'ENOENT') { fs.copyFileSync(STORE, STORE + '.damaged-' + Date.now()); console.error('data.json was unreadable; a copy was kept'); } }
function save() { fs.writeFileSync(STORE + '.tmp', JSON.stringify(store, null, 2)); fs.renameSync(STORE + '.tmp', STORE); }
function followTasks() { // a linked card follows its agent between In progress and Review
  let ch = false;
  for (const t of store.tasks) {
    if (!t.session || !['doing', 'review'].includes(t.status)) continue;
    const j = live.find(x => x.sessionId === t.session), s = sessions.get(t.session); if (!s) continue;
    const want = j && state(j, s)[0] !== 'idle' && state(j, s)[0] !== 'old' ? 'doing' : s.replies ? 'review' : t.status;
    if (want !== t.status) { t.status = want; t.updated = Date.now(); ch = true; }
  }
  if (ch) save();
}
const row = s => ({ id: s.id, project: s.project, title: s.title || s.prompt || 'Untitled session', prompt: s.prompt, model: s.model.replace('claude-', ''), ctx: s.model ? s.ctx / limitOf(s.model) : 0, cost: s.cost, out: s.out, tokens: s.tokens, replies: s.replies, prompts: s.prompts, errors: s.errors, apiErrors: s.apiErrors, files: s.files.size, subs: s.subs.size, first: s.first, last: s.last, tools: Object.entries(s.tools).sort((a, b) => b[1] - a[1]).slice(0, 6) });
function spark(s) { const now = Date.now(), b = Array(20).fill(0); s.recent = s.recent.filter(t => t > now - 36e5); for (const t of s.recent) b[Math.min(19, Math.max(0, Math.floor((t - (now - 36e5)) / 18e4)))]++; return b; }
function all() { const rows = [], use = []; for (const s of sessions.values()) if (s.replies) { rows.push(row(s)); use.push(...s.usage.values()); } for (const [id, a] of archive) if (!(sessions.get(id) || {}).replies) { rows.push({ ...a.row, archived: true }); use.push(...a.usage); } return { rows, use }; }
function skillUses() {
  const out = [], add = (p, k) => { for (const [name, v] of Object.entries(k || {})) out.push({ name, project: p, n: v.n, last: v.last }); };
  for (const s of sessions.values()) if (s.replies) add(s.project, s.skills); for (const [id, a] of archive) if (!(sessions.get(id) || {}).replies) add(a.row.project, a.skills);
  return out;
}
const skills = require('./skills.js')({ home: HOME, data: DIR, projects: () => [...projects.values()].filter(p => p.cwd), uses: skillUses });
function awards(rows, use) {
  const sum = f => rows.reduce((a, x) => a + (f(x) || 0), 0), days = [...new Set(use.map(u => u.day))].sort(), done = store.tasks.filter(t => t.status === 'done').length;
  let best = 0, run = 0, prev = null; // weekends do not break a streak
  for (const d of days) { const t = new Date(d + 'T12:00'); let gap = 0; if (prev) for (let x = new Date(prev.getTime() + 864e5); x < t && gap < 2; x = new Date(x.getTime() + 864e5)) if (x.getDay() % 6) gap++; run = prev && !gap ? run + 1 : 1; best = Math.max(best, run); prev = t; }
  const steps = x => (x.tools || []).reduce((a, t) => a + t[1], 0);
  return [['First delivery', 'Finish a task on the board', done, 1], ['Reliable team', 'Finish 10 tasks', done, 10], ['Powerhouse', 'Finish 50 tasks', done, 50], ['Busy office', 'Run 50 sessions', rows.length, 50], ['Full house', 'Run 200 sessions', rows.length, 200],
    ['Craftsman', 'Edit 100 files', sum(x => x.files), 100], ['Master builder', 'Edit 500 files', sum(x => x.files), 500], ['On a roll', 'Active 5 working days in a row', best, 5], ['Unstoppable', 'Active 20 working days in a row', best, 20],
    ['Flawless', 'A session with 30 steps and no failures', Math.max(0, ...rows.filter(x => !x.errors).map(steps)), 30], ['Team player', 'Use helpers in 10 sessions', rows.filter(x => x.subs).length, 10], ['Explorer', 'Work on 4 projects', new Set(rows.map(x => x.project)).size, 4],
    ['Skill collector', 'Use 10 different skills', new Set(skillUses().filter(u => u.name[0] !== '/').map(u => u.name)).size, 10], ['Toolsmith', 'Keep 3 skills of your own', skills.mineCount(), 3]].map(([name, how, have, need]) => ({ name, how, have: Math.min(have, need), need }));
}
function view() {
  const pr = Object.fromEntries([...projects.values()].filter(p => p.cwd).map(p => [p.key, { name: p.name, cwd: p.cwd }]));
  const agents = live.map(j => {
    const s = sessions.get(j.sessionId), [st, label, since] = state(j, s), b = s ? row(s) : { id: j.sessionId, title: j.name || 'New session', project: '', cost: 0, ctx: 0 };
    return { ...b, folder: path.basename(j.cwd || ''), pid: j.pid, state: st, label, since, started: j.startedAt, act: j.status === 'shell' ? '' : st === 'busy' || st === 'stuck' || st === 'needs' ? (s && s.act) || '' : '', spark: s ? spark(s) : [], activeSubs: s ? [...s.subs.values()].filter(x => Date.now() - x.last < 120e3).length : 0 };
  });
  const { rows, use } = all(), agg = new Map();
  for (const u of use) { const k = u.day + '|' + u.project + '|' + u.model, a = agg.get(k); if (a) { a.cost += u.cost; a.out += u.out; a.tokens += u.tokens; a.replies += u.replies; } else agg.set(k, { ...u }); }
  return { ready, now: Date.now(), today: dayOf(Date.now()), projects: pr, agents, sessions: rows.sort((a, b) => b.last - a.last), usage: [...agg.values()], awards: awards(rows, use), historyOk: histOk, limits: limits(), office: office.up, unpriced: [...unpriced], tasks: store.tasks, settings: store.settings };
}

// ---------- session timeline ----------
async function timeline(id) {
  const s = sessions.get(id); if (!s || !s.file || !fs.existsSync(s.file)) throw new Error(archive.has(id) ? 'Claude has removed this conversation, so only its totals are left' : 'That session was not found');
  const out = [], open = new Map(), txt = c => typeof c === 'string' ? c : (c || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
  const rl = require('readline').createInterface({ input: fs.createReadStream(s.file), crlfDelay: Infinity });
  for await (const l of rl) {
    if (!l.includes('"type":"assistant"') && !l.includes('"type":"user"')) continue;
    let j; try { j = JSON.parse(l); } catch { continue; } const t = Date.parse(j.timestamp) || 0, c = j.message && j.message.content;
    if (j.type === 'assistant') { for (const b of c || []) {
      if (b.type === 'text' && b.text.trim()) out.push({ t, k: 'reply', text: clip(b.text, 700) });
      else if (b.type === 'tool_use') { const i = b.input || {}, e = { t, k: /^(Edit|Write|NotebookEdit)$/.test(b.name) ? 'edit' : /^(Read|Grep|Glob)$/.test(b.name) ? 'read' : /^(Bash|PowerShell)$/.test(b.name) ? 'run' : 'tool', text: describe(b), more: clip(i.command || i.file_path || i.prompt || i.url || i.pattern || '', 500) }; open.set(b.id, e); out.push(e); }
    } } else if (j.type === 'user' && !j.isSidechain) {
      const res = Array.isArray(c) ? c.filter(b => b.type === 'tool_result') : [];
      for (const b of res) { const e = open.get(b.tool_use_id); if (e) { e.ms = t - e.t; e.ok = !b.is_error; if (b.is_error) e.error = clip(txt(b.content), 500); } }
      if (!res.length && !j.isMeta && !j.isCompactSummary) { const x = txt(c); if (x && !/^\s*<(command-|local-command|system-reminder|task-notification)/.test(x)) out.push({ t, k: 'you', text: clip(x.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ''), 700) }); }
    }
  }
  const LIVE_NOW = live.some(x => x.sessionId === id); for (const e of open.values()) if (e.ok === undefined && LIVE_NOW) e.running = e.t > Date.now() - 36e5;
  out.sort((a, b) => a.t - b.t);
  return { id, title: row(s).title, total: out.length, steps: out.slice(-600) };
}

// ---------- changes made by one agent ----------
const SECRET = /(^|[\\/])(\.env[^\\/]*|[^\\/]*\.(pem|key|pfx|p12)|[^\\/]*(credential|secret)[^\\/]*)$/i;
async function changes(id) {
  const s = sessions.get(id); if (!s || !s.file || !fs.existsSync(s.file)) throw new Error('Claude has removed this conversation, so its changes are no longer available');
  const by = new Map(), cwd = (projects.get(s.project) || {}).cwd || '', done = new Set();
  for (const f of [s.file, ...s.subs.keys()]) {
    if (!fs.existsSync(f)) continue;
    for await (const l of require('readline').createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity })) {
      if (!l.includes('"structuredPatch"')) continue; let j; try { j = JSON.parse(l); } catch { continue; }
      const c = j.toolUseResult; if (!c || !c.filePath || !Array.isArray(c.structuredPatch) || done.has(j.uuid)) continue; done.add(j.uuid);
      const k = c.filePath.toLowerCase(), e = by.get(k) || { file: c.filePath, add: 0, del: 0, isNew: false, t: 0, hunks: [] }; by.set(k, e); e.t = Math.max(e.t, Date.parse(j.timestamp) || 0);
      let H = c.structuredPatch; if (c.type === 'create') { if (!e.hunks.length) e.isNew = true; const L = String(c.content || '').replace(/\n$/, '').split('\n'); H = [{ newStart: 1, lines: L.map(x => '+' + x) }]; }
      for (const h of H) { for (const x of h.lines || []) { if (x[0] === '+') e.add++; else if (x[0] === '-') e.del++; } e.hunks.push({ at: h.newStart, lines: (h.lines || []).slice(0, 400).map(x => x.slice(0, 400)), cut: Math.max(0, (h.lines || []).length - 400) }); }
    }
  }
  const files = [...by.values()].sort((a, b) => b.t - a.t).map(e => {
    const rel = cwd && e.file.toLowerCase().startsWith(cwd.toLowerCase() + path.sep) ? e.file.slice(cwd.length + 1) : e.file, secret = SECRET.test(e.file);
    return { ...e, name: rel, secret, gone: !fs.existsSync(e.file), more: Math.max(0, e.hunks.length - 40), hunks: secret ? [] : e.hunks.slice(-40) };
  });
  return { id, title: row(s).title, files };
}

// ---------- one day ----------
function daily(d) {
  if (!/^\d{4}-\d\d-\d\d$/.test(d || '')) throw new Error('Choose a date'); const list = [];
  const add = (r, use, days, st) => { const u = use.filter(x => x.day === d), k = (days || {})[d]; if (!u.length && !k) return; list.push({ id: r.id, title: r.title, project: r.project, cost: u.reduce((a, x) => a + x.cost, 0), replies: u.reduce((a, x) => a + x.replies, 0), prompts: k ? k.prompts : 0, errors: k ? k.errors : 0, files: k ? k.files.length : 0, state: st }); };
  for (const s of sessions.values()) if (s.replies) { const j = live.find(x => x.sessionId === s.id); add(row(s), [...s.usage.values()], s.days, j ? state(j, s).slice(0, 2) : null); }
  for (const [id, a] of archive) if (!(sessions.get(id) || {}).replies) add(a.row, a.usage, a.days, null);
  return { day: d, sessions: list.sort((a, b) => b.cost - a.cost), done: store.tasks.filter(t => t.status === 'done' && dayOf(t.doneAt || t.updated || 0) === d).map(t => ({ title: t.title, project: t.project })), open: store.tasks.filter(t => t.status === 'review' || t.status === 'doing').map(t => ({ title: t.title, status: t.status, project: t.project })) };
}

// ---------- plan limits (written by Pixel Agents' usage bars) ----------
const PA = path.join(HOME, '.pixel-agents');
function limits() {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(PA, 'usage-limits.json'), 'utf8')).claude, now = Date.now();
    const one = (x, span) => { if (!x || typeof x.usedPercentage !== 'number') return null; const reset = x.resetsAt * 1000; if (reset <= now) return { pct: 0, reset: 0 };
      const gone = c.updatedAt - (reset - span), rate = gone > span * .05 ? x.usedPercentage / gone : 0, out = rate ? c.updatedAt + (100 - x.usedPercentage) / rate : 0; return { pct: x.usedPercentage, reset, runsOut: out && out < reset ? Math.max(out, now) : 0 }; };
    return { updated: c.updatedAt, five: one(c.fiveHour, 5 * 36e5), week: one(c.sevenDay, 7 * 864e5) };
  } catch { return null; }
}

// ---------- the real Pixel Agents office ----------
const OPORT = Number(process.env.ACC_OFFICE_PORT || 4776), OCLI = path.join(PA, 'office-server', 'node_modules', 'pixel-agents', 'dist', 'cli.js');
const office = { up: false, child: null, tries: 0 };
const officeAnswers = () => new Promise(ok => { const q = http.get({ host: '127.0.0.1', port: OPORT, path: '/', timeout: 2500 }, r => { let d = ''; r.on('data', c => d += c).on('end', () => ok(/pixel agents/i.test(d))); }); q.on('timeout', () => q.destroy()); q.on('error', () => ok(false)); });
async function keepOffice() {
  office.up = await officeAnswers();
  if (office.up) office.tries = 0;
  else if (!office.child && !process.env.ACC_NO_OFFICE && fs.existsSync(OCLI) && office.tries < 5) {
    office.tries++; const c = office.child = spawn(process.execPath, [OCLI, '--port', String(OPORT), '--host', '127.0.0.1'], { cwd: HOME, stdio: 'ignore', windowsHide: true }); // its output holds the key, so it is not logged
    c.on('error', e => { console.error('office:', e.message); office.child = null; }); c.on('exit', () => { office.child = null; office.up = false; });
  }
  setTimeout(keepOffice, office.up ? 10000 : 3000);
}

// ---------- launch ----------
function claudeExe() {
  const c = [path.join(process.env.APPDATA || '', 'npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe'), path.join(HOME, '.local/bin/claude.exe')];
  return c.find(f => fs.existsSync(f));
}
function openTerminal(job) { // the prompt travels in a file, never on a shell command line
  const exe = claudeExe(); if (!exe) throw new Error('Claude Code was not found on this PC');
  const jobs = path.join(DIR, 'jobs'); fs.mkdirSync(jobs, { recursive: true });
  const f = path.join(jobs, crypto.randomUUID() + '.json'); fs.writeFileSync(f, JSON.stringify({ ...job, exe }));
  if (process.env.ACC_DRYRUN) return;
  spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/c', 'start', '"Claude agent"', `"${process.execPath}"`, `"${path.join(__dirname, 'launch.js')}"`, `"${f}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true, cwd: job.cwd }).unref();
}

// ---------- http ----------
const send = (r, c, b, t = 'application/json') => { r.writeHead(c, { 'Content-Type': t + '; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer' }); r.end(typeof b === 'string' ? b : JSON.stringify(b)); };
const COLS = ['todo', 'doing', 'review', 'done'];
function act(url, b) {
  const find = () => { const t = store.tasks.find(x => x.id === b.id); if (!t) throw new Error('That task no longer exists'); return t; };
  const clean = t => { if ('title' in b) { t.title = clip(b.title, 140); if (!t.title) throw new Error('Give the task a title'); } if ('notes' in b) t.notes = String(b.notes).slice(0, 8000); if ('priority' in b) t.priority = ['high', 'normal', 'low'].includes(b.priority) ? b.priority : 'normal'; if ('project' in b) t.project = projects.has(b.project) ? b.project : ''; if ('status' in b && COLS.includes(b.status)) { if (b.status === 'done' && t.status !== 'done') t.doneAt = Date.now(); t.status = b.status; } t.updated = Date.now(); };
  if (url === '/api/task/add') { const t = { id: crypto.randomUUID(), title: '', notes: '', priority: 'normal', project: '', status: 'todo', session: '', created: Date.now() }; clean(t); store.tasks.push(t); }
  else if (url === '/api/task/edit') { const t = find(); if ('status' in b && b.status !== t.status && b.status !== 'doing') t.session = b.status === 'todo' ? '' : t.session; clean(t); }
  else if (url === '/api/task/delete') { const t = find(); store.tasks = store.tasks.filter(x => x !== t); }
  else if (url === '/api/task/start') {
    const t = find(), p = projects.get(t.project); if (!p || !p.cwd || !fs.existsSync(p.cwd)) throw new Error('Choose a project for this task first');
    if (t.session && live.some(j => j.sessionId === t.session)) throw new Error('This task already has an agent running');
    const id = crypto.randomUUID(); openTerminal({ cwd: p.cwd, session: id, prompt: t.title + (t.notes ? '\n\n' + t.notes : '') }); t.session = id; t.status = 'doing'; t.updated = Date.now();
  }
  else if (url === '/api/resume') {
    const s = sessions.get(b.id), p = s && projects.get(s.project); if (!p || !p.cwd || !fs.existsSync(p.cwd)) throw new Error('The folder for that session was not found');
    if (live.some(j => j.sessionId === s.id)) throw new Error('That session is already open'); openTerminal({ cwd: p.cwd, resume: s.id }); return;
  }
  else if (url === '/api/settings') { const n = Number(b.dailyBudget); if (!(n >= 0 && n < 1e6)) throw new Error('Enter a budget of 0 or more'); store.settings.dailyBudget = n; }
  else if (url.startsWith('/api/skill/')) return skills.act(url.slice(11), b);
  else return false;
  save();
}
const server = http.createServer((q, r) => {
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(q.headers.host)) return send(r, 403, { error: 'Local access only' });
  const url = q.url.split('?')[0];
  if (q.method === 'GET') {
    if (url === '/') return send(r, 200, fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').replace('__TOKEN__', TOKEN), 'text/html');
    if (url === '/api/state') return q.headers['x-acc'] === TOKEN ? send(r, 200, view()) : send(r, 401, { error: 'Reload the page' });
    if (url === '/api/timeline') { if (q.headers['x-acc'] !== TOKEN) return send(r, 401, { error: 'Reload the page' }); return void timeline(new URLSearchParams(q.url.split('?')[1]).get('id')).then(x => send(r, 200, x), e => send(r, 400, { error: e.message })); }
    if (['/api/changes', '/api/day', '/api/office', '/api/skills', '/api/skill'].includes(url)) {
      if (q.headers['x-acc'] !== TOKEN) return send(r, 401, { error: 'Reload the page' }); const a = new URLSearchParams(q.url.split('?')[1]);
      return void (async () => url === '/api/changes' ? changes(a.get('id')) : url === '/api/day' ? daily(a.get('d')) : url === '/api/skills' ? skills.list() : url === '/api/skill' ? skills.read(a.get('id')) : { url: office.up ? `http://127.0.0.1:${OPORT}/?token=${encodeURIComponent(fs.readFileSync(path.join(PA, 'standalone-token'), 'utf8').trim())}` : '' })().then(x => send(r, 200, x), e => send(r, 400, { error: e.message }));
    }
    const A = { '/office.png': 'image/png', '/office.json': 'application/json' }[url]; if (A) { r.writeHead(200, { 'Content-Type': A, 'Cache-Control': 'max-age=60' }); return void fs.createReadStream(path.join(__dirname, url.slice(1))).on('error', () => r.end()).pipe(r); }
    return send(r, 404, { error: 'Not found' });
  }
  if (q.method !== 'POST' || q.headers['x-acc'] !== TOKEN) return send(r, 401, { error: 'Reload the page' });
  let d = ''; q.on('data', c => { d += c; if (d.length > 1e6) q.destroy(); });
  q.on('end', () => { try { if (url === '/api/skill/parse') return send(r, 200, skills.split(JSON.parse(d).text)); act(url, JSON.parse(d || '{}')) === false ? send(r, 404, { error: 'Not found' }) : send(r, 200, view()); } catch (e) { send(r, 400, { error: e.message }); } });
});
for (const g of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(g, () => { if (office.child) office.child.kill(); if (ready && dirty) saveHistory(); process.exit(0); });
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Already running: open http://127.0.0.1:${PORT}` : e.message); process.exit(e.code === 'EADDRINUSE' ? 0 : 1); });
server.listen(PORT, '127.0.0.1', async () => {
  console.log(`Agent Control Center: http://127.0.0.1:${PORT}  (close this window to stop it)`);
  const tick = async () => { await scanLive(); await scan(); followTasks(); setTimeout(tick, 2500); }; tick(); keepOffice();
});
