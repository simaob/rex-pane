#!/usr/bin/env node
// Conversation panel for a Claude Code session running in a Rex pane.
// Usage: node panel.js <claude-block-id>
// Reads ~/.claude/rex-panel/state/<block>.json (written by the SessionStart hook)
// to find the session's transcript, and redraws when the transcript changes.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync, execFile } = require('child_process');
const { createScene } = require('./buddies.js');
const usage = require('./usage.js');

const claudeBlock = process.argv[2];
if (!claudeBlock) {
  console.error('usage: panel.js <claude-block-id>');
  process.exit(2);
}
const STATE_DIR = path.join(os.homedir(), '.claude/rex-panel/state');
const stateFile = path.join(STATE_DIR, claudeBlock.replace(/[^A-Za-z0-9_-]/g, '_') + '.json');
const REX = process.env.REX_PANEL_REX || 'rex';

// ---------- state file ----------

function readState() {
  try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return null; }
}

function claimPanel() {
  const st = readState();
  if (!st || !process.env.REX_BLOCK) return;
  st.panel_block = process.env.REX_BLOCK;
  const tmp = stateFile + '.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(st, null, 2));
  fs.renameSync(tmp, stateFile);
}

// ---------- transcript parsing (incremental) ----------

function freshData() {
  return {
    title: null, firstPrompt: null, lastPrompt: null, lastPromptAt: null, prompts: 0,
    start: null, lastAt: null, model: null, ctxTokens: 0, outTokens: 0, seenMsgIds: new Set(),
    files: new Map(),          // abs path -> edit count
    google: new Map(),         // service -> Set(ids)
    todos: null,
    commitCalls: new Map(),    // tool_use_id -> { start, end, subject }
    cwd: null,
  };
}

let cur = { path: null, offset: 0, partial: '', data: freshData() };

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const c of content) {
    if (c.type === 'text') parts.push(c.text);
    else if (c.type === 'image') parts.push('[image]');
  }
  return parts.join(' ');
}

function cleanPrompt(t) {
  const cmd = t.match(/<command-name>([^<]*)<\/command-name>/);
  if (cmd) {
    const args = (t.match(/<command-args>([\s\S]*?)<\/command-args>/) || [])[1] || '';
    return (cmd[1] + ' ' + args).trim();
  }
  return t.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

function commitSubject(cmd) {
  // heredoc: git commit ... <<'EOF'\nSubject\n...
  let m = cmd.match(/git\b[^\n]*\bcommit\b[^\n]*<<-?\s*['"]?(\w+)['"]?[^\n]*\n([^\n]*)/);
  if (m && m[2].trim()) return m[2].trim();
  // -m "$(cat <<'EOF'\nSubject
  m = cmd.match(/-m\s+"\$\(cat\s+<<-?\s*['"]?\w+['"]?\s*\n([^\n]*)/);
  if (m && m[1].trim()) return m[1].trim();
  // -m "Subject" or -m 'Subject'
  m = cmd.match(/\bcommit\b[^\n]*?\s-[a-zA-Z]*m\s+(["'])((?:\\.|(?!\1)[^\\])*)\1/);
  if (m) return m[2].split('\n')[0].trim();
  return null;
}

// The directory a commit command runs in: follows each cd before it, then git -C.
function commitDir(cmd, cwd) {
  const m = cmd.match(/(?:^|[;&|\n(]\s*)git((?:\s+-[Cc]\s+\S+)*)\s+commit\b/);
  if (!m) return null;
  const expand = (p, from) => path.resolve(from, p.replace(/^["']|["']$/g, '')
    .replace(/^~(?=\/|$)/, os.homedir()).replace(/^\$\{?HOME\}?/, os.homedir()));
  let dir = cwd || os.homedir();
  for (const cd of cmd.slice(0, m.index + 1).matchAll(/(?:^|[;&|\n(]\s*)cd\s+("[^"]*"|'[^']*'|[^\s;&|)]+)/g)) {
    if (cd[1].includes('$(') || cd[1] === '-') return null;  // can't tell where that goes
    dir = expand(cd[1], dir);
  }
  for (const c of m[1].matchAll(/-C\s+(\S+)/g)) dir = expand(c[1], dir);
  return dir;
}

const GOOGLE_WRITE = /^mcp__claude_ai_Google_([A-Za-z]+)__(update|append|create|batch_clear|insert|copy|trash|delete)/;

function ingest(e, d) {
  if (e.isSidechain) return;
  const ts = e.timestamp ? Date.parse(e.timestamp) : null;
  if (ts) {
    if (!d.start) d.start = ts;
    d.lastAt = ts;
  }
  if (e.cwd) d.cwd = e.cwd;

  if (e.type === 'ai-title' && e.aiTitle) d.title = e.aiTitle;
  if (e.type === 'custom-title' && e.customTitle) d.customTitle = e.customTitle;

  if (e.type === 'user' && e.message) {
    const human = (e.origin && e.origin.kind === 'human') || e.promptSource === 'typed';
    if (human && !e.isMeta) {
      const t = cleanPrompt(textOf(e.message.content));
      if (t) {
        d.prompts++;
        if (!d.firstPrompt) d.firstPrompt = t;
        d.lastPrompt = t;
        d.lastPromptAt = ts;
      }
    }
    if (Array.isArray(e.message.content)) {
      for (const c of e.message.content) {
        if (c.type === 'tool_result' && d.commitCalls.has(c.tool_use_id)) {
          const call = d.commitCalls.get(c.tool_use_id);
          call.end = ts;
          call.failed = !!c.is_error;
        }
      }
    }
    const r = e.toolUseResult;
    if (r && typeof r === 'object' && r.bashEditDiff && Array.isArray(r.bashEditDiff.files)) {
      for (const f of r.bashEditDiff.files) if (f.filePath) bump(d.files, f.filePath);
    }
  }

  if (e.type === 'assistant' && e.message) {
    const m = e.message;
    if (m.model && !m.model.startsWith('<')) d.model = m.model;
    if (m.usage) {
      const u = m.usage;
      d.ctxTokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      if (m.id && !d.seenMsgIds.has(m.id)) {
        d.seenMsgIds.add(m.id);
        d.outTokens += u.output_tokens || 0;
      }
    }
    if (Array.isArray(m.content)) {
      for (const c of m.content) {
        if (c.type !== 'tool_use') continue;
        const inp = c.input || {};
        if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(c.name)) {
          const f = inp.file_path || inp.notebook_path;
          if (f) bump(d.files, f);
        } else if (c.name === 'TodoWrite' && Array.isArray(inp.todos)) {
          d.todos = inp.todos.map(t => ({ content: t.content || t.subject || '', status: t.status }));
        } else if (c.name === 'Bash' && typeof inp.command === 'string' &&
                   /(?:^|[;&|\n(]\s*)git(?:\s+-[Cc]\s+\S+)*\s+commit\b/.test(inp.command)) {
          d.commitCalls.set(c.id, { start: ts, end: null, subject: commitSubject(inp.command), dir: commitDir(inp.command, d.cwd) });
        } else {
          const g = c.name && c.name.match(GOOGLE_WRITE);
          if (g) {
            const id = inp.presentationId || inp.spreadsheetId || inp.documentId || inp.fileId || inp.id || '?';
            if (!d.google.has(g[1])) d.google.set(g[1], new Set());
            d.google.get(g[1]).add(id);
          }
        }
      }
    }
  }
}

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

function bump(map, k) { map.set(k, (map.get(k) || 0) + 1); }

function readTranscript(p) {
  if (p !== cur.path) cur = { path: p, offset: 0, partial: '', data: freshData() };
  let st;
  try { st = fs.statSync(p); } catch { return false; }
  if (st.size < cur.offset) cur = { path: p, offset: 0, partial: '', data: freshData() };
  if (st.size === cur.offset) return false;
  const fd = fs.openSync(p, 'r');
  const len = st.size - cur.offset;
  const buf = Buffer.alloc(len);
  fs.readSync(fd, buf, 0, len, cur.offset);
  fs.closeSync(fd);
  cur.offset = st.size;
  const lines = (cur.partial + buf.toString('utf8')).split('\n');
  cur.partial = lines.pop();
  for (const line of lines) {
    if (!line) continue;
    try { ingest(JSON.parse(line), cur.data); } catch { /* skip bad line */ }
  }
  return true;
}

// ---------- git ----------

let gitCache = { at: 0, key: '', commits: [], dirty: new Set(), root: null, roots: new Set() };

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000 });
}

const rootCache = new Map();
function rootOf(dir) {
  if (!dir) return null;
  if (rootCache.has(dir)) return rootCache.get(dir);
  let r = null;
  try { r = git(dir, ['rev-parse', '--show-toplevel']).trim() || null; } catch { /* not a repo */ }
  if (r) rootCache.set(dir, r);
  return r;
}

function matchCommits(root, calls, since) {
  let log = [];
  try {
    log = git(root, ['log', '--all', '--since=' + since, '--format=%h%x09%ct%x09%s']).split('\n')
      .filter(Boolean).map(l => { const [h, ct, ...s] = l.split('\t'); return { hash: h, t: +ct * 1000, subject: s.join('\t') }; });
  } catch { return []; }
  const used = new Set();
  const out = [];
  for (const c of calls.sort((a, b) => a.start - b.start)) {
    const end = (c.end || Date.now()) + 30000;
    const startT = c.start - 5000;
    let hit = null;
    if (c.subject) hit = log.find(x => !used.has(x.hash) && x.subject === c.subject && x.t >= startT - 60000);
    if (!hit && !c.subject) hit = log.find(x => !used.has(x.hash) && x.t >= startT && x.t <= end);
    if (hit) { used.add(hit.hash); out.push({ ...hit }); }
    else if (c.end && c.subject) out.push({ hash: null, t: c.start, subject: c.subject });
  }
  return out;
}

function refreshGit(d, force) {
  if (!d.cwd) return;
  const key = d.cwd + '|' + d.commitCalls.size + '|' + d.files.size;
  if (!force && key === gitCache.key && Date.now() - gitCache.at < 10000) return;
  const root = rootOf(d.cwd);
  const roots = new Set(root ? [root] : []);
  gitCache = { at: Date.now(), key, commits: [], dirty: new Set(), root, roots };

  // Repositories holding the files the session edited.
  for (const dir of new Set([...d.files.keys()].map(f => path.dirname(f)))) {
    if (fs.existsSync(dir)) { const r = rootOf(dir); if (r) roots.add(r); }
  }
  // Repositories the session committed to (cd X && git commit, git -C X commit).
  const callsByRoot = new Map();
  for (const c of d.commitCalls.values()) {
    if (c.failed) continue;
    const r = rootOf(c.dir && fs.existsSync(c.dir) ? c.dir : d.cwd);
    if (!r) continue;
    roots.add(r);
    if (!callsByRoot.has(r)) callsByRoot.set(r, []);
    callsByRoot.get(r).push(c);
  }

  for (const r of roots) {
    try {
      for (const line of git(r, ['status', '--porcelain', '-uall']).split('\n')) {
        if (line.length > 3) gitCache.dirty.add(path.join(r, line.slice(3).replace(/^.* -> /, '')));
      }
    } catch { /* ignore */ }
  }

  if (!d.start) return;
  const since = new Date(d.start - 120000).toISOString();
  const commits = [];
  for (const [r, calls] of callsByRoot) {
    for (const c of matchCommits(r, calls, since)) {
      c.repo = r === root ? null : path.basename(r);
      commits.push(c);
    }
  }
  gitCache.commits = commits.sort((a, b) => a.t - b.t);
}

// ---------- rendering ----------

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m', italic: '\x1b[3m',
  head: '\x1b[38;5;209m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m', grey: '\x1b[90m',
};

function width() { return Math.max(20, (process.stdout.columns || 60) - 2); }

function trunc(s, w) { return s.length <= w ? s : s.slice(0, Math.max(0, w - 1)) + '…'; }

function wrap(s, w, maxLines) {
  const words = s.split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (let word of words) {
    while (word.length > w) { if (line) { lines.push(line); line = ''; } lines.push(word.slice(0, w)); word = word.slice(w); }
    if (!line) line = word;
    else if (line.length + 1 + word.length <= w) line += ' ' + word;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  if (maxLines && lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = trunc(kept[maxLines - 1] + ' …', w);
    return kept;
  }
  return lines;
}

function ago(t) {
  if (!t) return '–';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  return dur(Date.now() - t) + ' ago';
}

function dur(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ' + (m % 60) + 'm';
  return Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
}

function hhmm(t) { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }

function tokens(n) { return n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1000 ? Math.round(n / 1000) + 'k' : String(n); }

function prettyModel(m) {
  if (!m) return null;
  const x = m.match(/claude-([a-z]+)-(\d+)-(\d+)/);
  return x ? x[1][0].toUpperCase() + x[1].slice(1) + ' ' + x[2] + '.' + x[3] : m;
}

function section(out, title, extra) {
  out.push('');
  out.push(C.head + C.bold + title.toUpperCase() + C.reset + (extra ? C.grey + '  ' + extra + C.reset : ''));
}

function usageLines(w) {
  const u = usage.readUsage();
  const acct = usage.accountText(usage.readAccount());
  if (!u) return acct ? [C.head + C.bold + 'CLAUDE PLAN' + C.reset, C.grey + trunc(acct, w) + C.reset, ''] : [];
  const colour = { high: '\x1b[31m', mid: C.yellow, low: C.green, none: C.grey };
  const line = (label, win, withDay) => {
    if (!win) return null;
    const pct = win.pct == null ? null : Math.max(0, Math.min(100, win.pct));
    const filled = pct == null ? 0 : Math.round(pct / 10);
    const bar = colour[usage.level(pct)] + '█'.repeat(filled) + C.grey + '░'.repeat(10 - filled) + C.reset;
    const reset = usage.resetText(win, withDay);
    return label + ' ' + bar + ' ' + usage.pctText(win).padStart(4) + (reset ? C.grey + '  ' + trunc(reset, w - 20) + C.reset : '');
  };
  return [
    C.head + C.bold + 'CLAUDE PLAN' + C.reset + C.grey + '  updated ' + usage.ago(u.at) + C.reset,
    acct ? C.grey + trunc(acct, w) + C.reset : null,
    line('5h', u.five, false),
    line('7d', u.week, true),
    C.grey + '─'.repeat(Math.min(w, 60)) + C.reset,
    '',
  ].filter(l => l !== null);
}

function render() {
  const d = cur.data;
  const w = width();
  const out = usageLines(w);
  const st = readState();

  out.push(C.bold + trunc(d.customTitle || d.title || 'Claude session', w) + C.reset);
  if (d.customTitle && d.title) out.push(C.grey + C.italic + trunc(d.title, w) + C.reset);
  const meta = [];
  if (d.start) meta.push('since ' + hhmm(d.start) + ' (' + dur(Date.now() - d.start) + ')');
  meta.push(d.prompts + (d.prompts === 1 ? ' prompt' : ' prompts'));
  out.push(C.grey + trunc(meta.join(' · '), w) + C.reset);
  const meta2 = [];
  meta2.push('active ' + ago(d.lastAt));
  if (d.ctxTokens) meta2.push(tokens(d.ctxTokens) + ' ctx');
  if (d.outTokens) meta2.push(tokens(d.outTokens) + ' out');
  const model = prettyModel(d.model);
  if (model) meta2.push(model);
  out.push(C.grey + trunc(meta2.join(' · '), w) + C.reset);

  if (d.firstPrompt) {
    section(out, 'Topic');
    for (const l of wrap(d.firstPrompt, w, 4)) out.push(l);
  }
  if (d.lastPrompt && d.prompts > 1) {
    section(out, 'Latest prompt', d.lastPromptAt ? hhmm(d.lastPromptAt) : '');
    for (const l of wrap(d.lastPrompt, w, 5)) out.push(C.cyan + l + C.reset);
  }

  if (d.todos && d.todos.length) {
    const done = d.todos.filter(t => t.status === 'completed').length;
    section(out, 'Tasks', done + '/' + d.todos.length + ' done');
    for (const t of d.todos) {
      const mark = t.status === 'completed' ? C.green + '✓' : t.status === 'in_progress' ? C.yellow + '◐' : C.grey + '○';
      out.push(mark + C.reset + ' ' + trunc(t.content, w - 2));
    }
  }

  const root = gitCache.root;
  const commits = gitCache.commits;
  if (commits.length) {
    section(out, 'Commits', String(commits.length));
    const maxCommits = 10;
    if (commits.length > maxCommits) out.push(C.grey + '  + ' + (commits.length - maxCommits) + ' earlier' + C.reset);
    for (const c of commits.slice(-maxCommits)) {
      const h = c.hash ? C.yellow + c.hash + C.reset : C.grey + '???????' + C.reset;
      const repo = c.repo ? C.cyan + c.repo + C.reset + ' ' : '';
      out.push(h + ' ' + repo + trunc(c.subject, w - 8 - (c.repo ? c.repo.length + 1 : 0)));
    }
  }

  if (d.files.size) {
    const files = [...d.files.entries()];
    const inRepo = f => [...gitCache.roots].some(r => f.startsWith(r + '/'));
    const dirtyCount = files.filter(([f]) => gitCache.dirty.has(f)).length;
    section(out, 'Files edited', files.length + (gitCache.roots.size ? ' · ' + dirtyCount + ' uncommitted' : ''));
    const base = root || d.cwd || '';
    const maxShow = 12;
    for (const [f, n] of files.slice(-maxShow)) {
      let rel = base && f.startsWith(base + '/') ? f.slice(base.length + 1) : f.replace(os.homedir(), '~');
      const dirty = gitCache.dirty.has(f);
      const mark = !inRepo(f) ? C.grey + '✎' : dirty ? C.yellow + '●' : C.green + '✓';
      const count = n > 1 ? C.grey + ' ×' + n + C.reset : '';
      out.push(mark + C.reset + ' ' + trunc(rel, w - 2 - (n > 1 ? String(n).length + 2 : 0)) + count);
    }
    if (files.length > maxShow) out.push(C.grey + '  + ' + (files.length - maxShow) + ' more' + C.reset);
  }

  if (d.google.size) {
    section(out, 'Google files changed');
    const parts = [...d.google.entries()].map(([svc, ids]) => svc + ' ' + ids.size);
    out.push(trunc(parts.join(' · '), w));
  }

  out.push('');
  out.push(C.grey + C.dim + trunc((gitCache.roots.size ? '● uncommitted  ✓ committed · ' : '') + 'q close · b buddies · t theme', w) + C.reset);

  contentLines = out;
  if (!onceMode) draw();
  void st;
}

// ---------- buddies: theme, scene and sticker images ----------
// The theme is "pixel" (the dinosaur and the ladybug) or the name of a sticker theme
// in ~/.claude/rex-panel/stickers/ (made with make-stickers.js). The choice is shared:
// t in any panel switches every panel.

const onceMode = process.argv[3] === '--once';
const THEME_FILE = path.join(os.homedir(), '.claude/rex-panel/buddies-theme');
const STICKER_DIR = path.join(os.homedir(), '.claude/rex-panel/stickers');
const IMG = { a: 7701, 'a-flip': 7702, b: 7703, 'b-flip': 7704 };
let buddiesOn = process.env.REX_PANEL_BUDDIES !== '0';
let contentLines = [];
let screen = [];
let cell = { w: 14, h: 28 };
let themeName = null, theme = null, scene = null, lastStatus = ['idle', null];
let placed = {}, imagesShown = false;

if (!onceMode && process.env.REX_BLOCK) {
  try {
    const sz = JSON.parse(execFileSync(REX, ['block', 'call', '-b', process.env.REX_BLOCK, 'size'], { encoding: 'utf8', timeout: 3000 }));
    if (sz.cell_width_px && sz.cell_height_px) cell = { w: sz.cell_width_px, h: sz.cell_height_px };
  } catch { /* keep the default */ }
}

function themeNames() {
  let names = [];
  try { names = fs.readdirSync(STICKER_DIR).filter(n => fs.existsSync(path.join(STICKER_DIR, n, 'theme.json'))).sort(); } catch { /* none */ }
  return ['pixel', ...names];
}

function chosenTheme() {
  try { return fs.readFileSync(THEME_FILE, 'utf8').trim() || 'pixel'; } catch { return process.env.REX_PANEL_THEME || 'pixel'; }
}

function loadTheme(name) {
  if (name === 'pixel') return { kind: 'pixel', name };
  const dir = path.join(STICKER_DIR, name);
  const t = JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf8'));
  const rows = clamp(Math.floor((process.stdout.rows || 40) / 9), 5, 8);
  const cols = a => Math.max(3, Math.round(rows * cell.h * a.aspect / cell.w));
  return { kind: 'stickers', name, dir, rows, lines: t.lines,
    a: { ...t.a, w: cols(t.a) }, b: { ...t.b, w: cols(t.b) } };
}

function kitty(params, payload) { return '\x1b_G' + params + (payload ? ';' + payload : '') + '\x1b\\'; }

function clearImages() {
  if (imagesShown) process.stdout.write(kitty('a=d,d=a,q=2'));
  imagesShown = false; placed = {};
}

function sendImages(t) {
  let out = '';
  for (const [key, file] of [['a', t.a.file], ['a-flip', t.a.flipped], ['b', t.b.file], ['b-flip', t.b.flipped]]) {
    const data = fs.readFileSync(path.join(t.dir, file)).toString('base64');
    for (let i = 0; i < data.length; i += 4096) {
      const more = i + 4096 < data.length ? 1 : 0;
      out += i === 0 ? kitty(`a=t,f=100,t=d,i=${IMG[key]},q=2,m=${more}`, data.slice(i, i + 4096)) : kitty(`m=${more},q=2`, data.slice(i, i + 4096));
    }
  }
  process.stdout.write(out);
}

function setupScene(name) {
  clearImages();
  themeName = name;
  try { theme = loadTheme(name); } catch { theme = loadTheme('pixel'); themeName = 'pixel'; }
  scene = createScene(theme);
  scene.setStatus(...lastStatus);
  if (theme.kind === 'stickers' && !onceMode) { try { sendImages(theme); } catch { theme = loadTheme('pixel'); themeName = 'pixel'; scene = createScene(theme); } }
}

function nextTheme() {
  const names = themeNames();
  const next = names[(names.indexOf(themeName) + 1) % names.length];
  try { fs.writeFileSync(THEME_FILE, next + '\n'); } catch { /* ignore */ }
  setupScene(next);
  redrawAll();
  if (scene) scene.state.dino.bubble = { text: next === 'pixel' ? 'dino time!' : 'hi!', until: scene.state.t + 2 };
}

function sceneVisible() {
  const sceneRows = 3 + scene.state.canvasRows + 1;
  return buddiesOn && (process.stdout.rows || 40) >= sceneRows + 14;
}

function draw() {
  const rows = process.stdout.rows || 40;
  let lines, sceneLines = null;
  if (scene && sceneVisible()) {
    sceneLines = scene.render(width());
    const contentRows = rows - sceneLines.length;
    lines = contentLines.slice(0, contentRows).map(l => ' ' + l);
    while (lines.length < contentRows) lines.push('');
    lines = lines.concat(sceneLines.map(l => ' ' + l));
  } else {
    lines = contentLines.slice(0, rows - 1).map(l => ' ' + l);
  }
  // Rewrite only the lines that changed, in one synchronized update.
  let buf = '';
  for (let i = 0; i < Math.max(lines.length, screen.length); i++) {
    const l = lines[i] ?? '';
    if (l !== screen[i]) buf += '\x1b[' + (i + 1) + ';1H' + l + '\x1b[K';
  }
  // Sticker images: move a placement only when it changes.
  if (sceneLines && theme.kind === 'stickers') {
    const canvasTop = rows - sceneLines.length + sceneLines.canvasTop + 1; // 1-based row
    const H = scene.state.H;
    for (const img of sceneLines.images) {
      const id = IMG[img.who + (img.flip ? '-flip' : '')];
      const t = theme[img.who];
      const topPx = ((H - img.y) - theme.rows * 2) * cell.h / 2;
      const r0 = Math.floor(topPx / cell.h), Y = Math.round(topPx - r0 * cell.h);
      const c0 = Math.floor(img.x), X = Math.round((img.x - c0) * cell.w);
      const key = [id, r0, c0, X, Y].join(',');
      if (placed[img.who] === key) continue;
      const prevId = placed[img.who] && +placed[img.who].split(',')[0];
      if (prevId && prevId !== id) buf += kitty(`a=d,d=i,i=${prevId},q=2`);
      buf += `\x1b[${canvasTop + r0};${2 + c0}H` + kitty(`a=p,i=${id},p=1,c=${t.w},r=${theme.rows},X=${Math.min(X, cell.w - 1)},Y=${Math.min(Y, cell.h - 1)},C=1,q=2`);
      placed[img.who] = key;
      imagesShown = true;
    }
  } else if (imagesShown) {
    buf += kitty('a=d,d=a,q=2'); imagesShown = false; placed = {};
  }
  if (buf) process.stdout.write('\x1b[?2026h' + buf + '\x1b[?2026l');
  screen = lines;
}

function redrawAll() { clearImages(); screen = []; process.stdout.write('\x1b[H\x1b[2J'); render(); }

// ---------- main loop ----------

let lastPrompts = null, lastCommits = null;

function tick(force) {
  const st = readState();
  if (!st) return quit(0);
  const changed = st.transcript_path ? readTranscript(st.transcript_path) : false;
  if (!cur.data.cwd && st.cwd) cur.data.cwd = st.cwd;
  refreshGit(cur.data, changed || force);
  // Tell the buddies about new prompts and commits (not the ones there at start).
  const prompts = cur.data.prompts, commits = gitCache.commits.length;
  if (scene && lastPrompts !== null && prompts > lastPrompts) scene.event('prompt');
  if (scene && lastCommits !== null && commits > lastCommits) scene.event('commit');
  // Follow a theme switched in another panel.
  if (scene && !onceMode && chosenTheme() !== themeName) { setupScene(chosenTheme()); redrawAll(); }
  lastPrompts = prompts; lastCommits = commits;
  render();
}

// Claude reports its state to Rex (OSC 7501): working, blocked, done, idle or error.
let lastAlive = Date.now();
let polling = false;
function pollStatus() {
  if (polling) return;
  polling = true;
  execFile(REX, ['block', 'call', '-b', claudeBlock, 'program_status'], { timeout: 4000 }, (err, stdout) => {
    polling = false;
    if (err) { if (Date.now() - lastAlive > 20000) quit(0); return; }
    lastAlive = Date.now();
    try {
      const recs = (JSON.parse(stdout).records || []).filter(r => (r.effective_app || r.app || '').startsWith('claude'));
      const root = recs.find(r => !r.id) || recs[0];
      lastStatus = [root ? root.state : 'idle', root && root.kind];
      if (scene) scene.setStatus(...lastStatus);
    } catch { /* ignore */ }
  });
}

function quit(code) {
  process.stdout.write(kitty('a=d,d=A,q=2') + '\x1b[?25h\x1b[?1049l');
  process.exit(code);
}

if (onceMode) {
  // Debug: print the content for a transcript and exit. Usage: panel.js x --once <transcript.jsonl>
  readTranscript(process.argv[4]);
  refreshGit(cur.data, true);
  render();
  console.log(contentLines.map(l => ' ' + l).join('\n'));
  process.exit(0);
}
process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[2J');
claimPanel();
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
  process.stdin.on('data', b => {
    const k = b.toString();
    if (k === 'q' || k === '\x03') {
      const st = readState();
      if (st) { delete st.panel_block; try { fs.writeFileSync(stateFile, JSON.stringify(st, null, 2)); } catch {} }
      quit(0);
    }
    if (k === 'r') { gitCache.key = ''; tick(true); }
    if (k === 'b') { buddiesOn = !buddiesOn; redrawAll(); }
    if (k === 't') nextTheme();
  });
}
process.stdout.on('resize', () => { setupScene(themeName); redrawAll(); });
process.on('SIGTERM', () => quit(0));
process.on('SIGHUP', () => quit(0));

setupScene(chosenTheme());
tick(true);
pollStatus();
setInterval(() => tick(false), 1000);
setInterval(pollStatus, 1000);
let lastFrameAt = Date.now();
setInterval(() => {
  const now = Date.now();
  if (scene) scene.update((now - lastFrameAt) / 1000);
  lastFrameAt = now;
  if (scene && sceneVisible()) draw();
}, 100);
