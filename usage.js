#!/usr/bin/env node
// Claude plan usage: the 5-hour and weekly windows, for the panel and the menu bar.
//
//   node usage.js             print the usage as JSON
//   node usage.js --swiftbar  print it as a SwiftBar menu bar item
//
// Reads ~/.claude/rex-panel/usage.json, written by statusline.sh from what Claude Code
// sends to the status line, and falls back to ccstatusline's cache when that is newer.

const fs = require('fs');
const path = require('path');
const os = require('os');

const USAGE_FILE = path.join(os.homedir(), '.claude/rex-panel/usage.json');
const CCSTATUSLINE_CACHE = path.join(os.homedir(), '.cache/ccstatusline');

function toMs(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : t;
}

function windowOf(pct, resetsAt) {
  if (pct == null && resetsAt == null) return null;
  const w = { pct: pct == null ? null : Number(pct), resetsAt: toMs(resetsAt) };
  // The window has rolled over since the figures were taken: nothing used yet.
  if (w.resetsAt && w.resetsAt < Date.now()) return { pct: 0, resetsAt: null, rolledOver: true };
  return w;
}

function fromStatusLine() {
  try {
    const u = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8'));
    const r = u.rate_limits || {};
    return {
      source: 'Claude Code',
      at: toMs(u.captured_at),
      five: r.five_hour ? windowOf(r.five_hour.used_percentage, r.five_hour.resets_at) : null,
      week: r.seven_day ? windowOf(r.seven_day.used_percentage, r.seven_day.resets_at) : null,
    };
  } catch { return null; }
}

function fromCcstatusline() {
  try {
    const files = fs.readdirSync(CCSTATUSLINE_CACHE)
      .filter(f => /^usage.*\.json$/.test(f))
      .map(f => ({ f: path.join(CCSTATUSLINE_CACHE, f), m: fs.statSync(path.join(CCSTATUSLINE_CACHE, f)).mtimeMs }))
      .sort((a, b) => b.m - a.m);
    if (!files.length) return null;
    const u = JSON.parse(fs.readFileSync(files[0].f, 'utf8'));
    return {
      source: 'ccstatusline',
      at: files[0].m,
      five: windowOf(u.sessionUsage, u.sessionResetAt),
      week: windowOf(u.weeklyUsage, u.weeklyResetAt),
    };
  } catch { return null; }
}

function readUsage() {
  const all = [fromStatusLine(), fromCcstatusline()].filter(u => u && (u.five || u.week));
  all.sort((a, b) => (b.at || 0) - (a.at || 0));
  return all[0] || null;
}

// ---------- formatting ----------

function until(t) {
  const m = Math.max(0, Math.round((t - Date.now()) / 60000));
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h ' + (m % 60) + 'm';
  return Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
}

function ago(t) {
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return m + 'm ago';
  const h = Math.floor(m / 60);
  return h < 24 ? h + 'h ago' : Math.floor(h / 24) + 'd ago';
}

function clock(t, withDay) {
  const d = new Date(Math.round(t / 60000) * 60000);
  const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  return withDay ? d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + hm : hm;
}

function pctText(w) { return w && w.pct != null ? Math.round(w.pct) + '%' : '–'; }

function resetText(w, withDay) {
  if (!w) return '';
  if (w.rolledOver) return 'window reset';
  if (!w.resetsAt) return '';
  return 'resets in ' + until(w.resetsAt) + ' (' + clock(w.resetsAt, withDay) + ')';
}

function level(pct) { return pct == null ? 'none' : pct >= 80 ? 'high' : pct >= 50 ? 'mid' : 'low'; }

function swiftbar() {
  const u = readUsage();
  if (!u) {
    console.log('Claude –');
    console.log('---');
    console.log('No usage yet: it appears once a Claude Code session updates its status line.');
    return;
  }
  const worst = Math.max(u.five && u.five.pct || 0, u.week && u.week.pct || 0);
  const color = { high: ' | color=#e5484d', mid: ' | color=#f5a524', low: '', none: '' }[level(worst)];
  console.log('5h ' + pctText(u.five) + ' · 7d ' + pctText(u.week) + color);
  console.log('---');
  console.log('5-hour window: ' + pctText(u.five) + ' used');
  if (resetText(u.five)) console.log(resetText(u.five) + ' | color=gray size=12');
  console.log('Weekly: ' + pctText(u.week) + ' used');
  if (resetText(u.week, true)) console.log(resetText(u.week, true) + ' | color=gray size=12');
  console.log('---');
  console.log('Updated ' + ago(u.at) + ' from ' + u.source + ' | color=gray size=11');
  console.log('Refresh | refresh=true');
}

module.exports = { readUsage, pctText, resetText, level, ago };

if (require.main === module) {
  if (process.argv.includes('--swiftbar')) swiftbar();
  else console.log(JSON.stringify(readUsage(), null, 2));
}
