#!/usr/bin/env node
// The school pickup reminder: at 17:50 on work days (Monday to Friday) a notification,
// a red menu bar item and an alert say it's time to go, and the buddies in the panel
// nag until 18:20.
//
//   node pickup.js --notify   send the notification if it's pickup time and not sent today
//                             (what the launchd job runs; it may run late, after a sleep)
//   node pickup.js --test     send it now
//   node pickup.js --plist    print the launchd job (install.sh writes it)
//   node pickup.js --describe print when it goes off, or why it's off
//   node pickup.js --icon     draw pickup-icon.png, the alert's icon, from the kids theme
//
// It's off unless this machine has ~/.claude/rex-panel/pickup, kept out of the repo:
//
//   17:50                     the time (HH:MM), or "off"
//   account you@example.com   optional: only while Claude Code is logged in with this account
//
// Run ./install.sh again after changing the time, so the launchd job moves too.

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const DIR = path.join(os.homedir(), '.claude/rex-panel');
const CONFIG = path.join(DIR, 'pickup');
const SENT = path.join(DIR, 'state/pickup-sent');
const LABEL = 'com.rex-pane.pickup';
const ICON = path.join(__dirname, 'pickup-icon.png');
const { readAccount } = require('./usage.js');
const WORK_DAYS = [1, 2, 3, 4, 5];   // getDay(): Monday to Friday
const NAG_MINUTES = 30;              // how long after the time the buddies keep at it

// The config file: { time: { hour, minute } | null, account: email | null }, or null
// when there is none.
function readConfig() {
  let text;
  try { text = fs.readFileSync(CONFIG, 'utf8'); } catch { return null; }
  const cfg = { time: null, account: null };
  for (const line of text.split('\n').map(l => l.trim()).filter(Boolean)) {
    const t = /^(\d{1,2}):(\d{2})$/.exec(line);
    const a = /^account\s+(\S+)$/i.exec(line);
    if (t) cfg.time = { hour: Number(t[1]), minute: Number(t[2]) };
    else if (a) cfg.account = a[1].toLowerCase();
  }
  return cfg;
}

// { hour, minute }, or null when the reminder is off here: no config file, "off", or
// Claude Code logged in with another account than the one the config names.
function pickupTime() { return status().time; }

function status() {
  const cfg = readConfig();
  if (!cfg) return { time: null, why: `no ${CONFIG}` };
  if (!cfg.time) return { time: null, why: 'turned off' };
  if (cfg.account) {
    const email = ((readAccount() || {}).email || '').toLowerCase();
    if (email !== cfg.account) return { time: null, why: `Claude Code is logged in as ${email || 'nobody'}, not ${cfg.account}` };
  }
  return { time: cfg.time, account: cfg.account };
}

// Minutes since pickup time today, if today is a work day and that is between 0 and
// NAG_MINUTES; otherwise null.
function minutesPast(now = new Date()) {
  const t = pickupTime();
  if (!t || !WORK_DAYS.includes(now.getDay())) return null;
  const m = now.getHours() * 60 + now.getMinutes() - (t.hour * 60 + t.minute);
  return m >= 0 && m < NAG_MINUTES ? m : null;
}

const isPickupTime = now => minutesPast(now) !== null;

const MESSAGES = [
  'Time to go! We are waiting for you at school.',
  'School is over! Come and pick us up.',
  'Grab your keys, it is pickup time!',
];

// Three ways, since a notification alone can go missing: macOS drops it when Script
// Editor (whose name osascript posts under) may not notify, or a Focus is on.
//   1. a notification, for when it does get through;
//   2. a red "🎒 School pickup" in the menu bar, through SwiftBar, until NAG_MINUTES after the time;
//   3. a dialog with the kids on it that stays on screen until dismissed (or for 10 minutes),
//      which no Focus hides. It waits for the button, so the job runs until then.
function notify() {
  const body = MESSAGES[Math.floor(Math.random() * MESSAGES.length)];
  const q = s => JSON.stringify(s);   // an AppleScript string literal, quotes escaped
  const run = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); } catch { /* try the next */ } };

  run('osascript', ['-e', `display notification ${q(body)} with title ${q('School pickup 🎒')} sound name "Glass"`]);

  const left = Math.max(60, (NAG_MINUTES - (minutesPast() ?? 0)) * 60);
  const item = `🎒 School pickup | color=#e5484d\n---\n${body}`;
  run('open', ['-g', `swiftbar://setephemeralplugin?name=school-pickup&content=${encodeURIComponent(item)}&exitafter=${left}`]);

  const icon = fs.existsSync(ICON) ? ` with icon POSIX file ${q(ICON)}` : '';
  run('osascript', ['-e', `activate\ndisplay dialog ${q(body)} with title ${q('School pickup 🎒')} buttons {"On my way!"} default button 1${icon} giving up after 600`]);
}

// The icon: the little brother and the big sister side by side, from themes/kids.json,
// scaled up as crisp pixel art on a transparent square. PNG written with zlib, no dependencies.
function drawIcon() {
  const t = JSON.parse(fs.readFileSync(path.join(__dirname, 'themes/kids.json'), 'utf8'));
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const left = t.b.rows, right = t.a.rows, gap = 1;
  const w = left[0].length + gap + right[0].length, h = Math.max(left.length, right.length);
  const side = Math.max(w, h) + 2, scale = 8, px = side * scale;
  const ox = Math.floor((side - w) / 2), oy = Math.floor((side - h) / 2);
  const img = Buffer.alloc(px * (px * 4 + 1));
  const put = (rows, x0) => rows.forEach((row, y) => [...row].forEach((c, x) => {
    if (c === '.' || !t.palette[c]) return;
    const [r, g, b] = rgb(t.palette[c]);
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const o = ((oy + h - rows.length + y) * scale + dy) * (px * 4 + 1) + 1 + ((ox + x0 + x) * scale + dx) * 4;
      img[o] = r; img[o + 1] = g; img[o + 2] = b; img[o + 3] = 255;
    }
  }));
  put(left, 0);
  put(right, left[0].length + gap);
  const crcTable = Array.from({ length: 256 }, (_, n) => { let k = n; for (let i = 0; i < 8; i++) k = k & 1 ? 0xedb88320 ^ (k >>> 1) : k >>> 1; return k >>> 0; });
  const crc32 = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(px, 0); ihdr.writeUInt32BE(px, 4); ihdr[8] = 8; ihdr[9] = 6;   // 8-bit RGBA
  fs.writeFileSync(ICON, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(img, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
  console.log(`wrote ${ICON} (${px}x${px})`);
}

function today() { return new Date().toDateString(); }

function notifyIfDue() {
  if (!isPickupTime()) return false;
  try { if (fs.readFileSync(SENT, 'utf8').trim() === today()) return false; } catch { /* not sent */ }
  notify();
  fs.mkdirSync(path.dirname(SENT), { recursive: true });
  fs.writeFileSync(SENT, today() + '\n');
  return true;
}

function plist() {
  const t = pickupTime();
  // Through a login-less bash with the usual PATH, like the SwiftBar plugin, so the job
  // still finds node after an upgrade.
  const run = 'export PATH="$HOME/.asdf/shims:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"; '
    + 'exec node "$HOME/.claude/rex-panel/pickup.js" --notify';
  const times = t ? WORK_DAYS.map(d => `    <dict><key>Weekday</key><integer>${d}</integer><key>Hour</key><integer>${t.hour}</integer><key>Minute</key><integer>${t.minute}</integer></dict>`).join('\n') : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>-c</string><string>${run}</string></array>
  <key>StartCalendarInterval</key>
  <array>
${times}
  </array>
  <key>StandardErrorPath</key><string>${path.join(DIR, 'pickup.log')}</string>
</dict>
</plist>
`;
}

module.exports = { pickupTime, minutesPast, isPickupTime, LABEL };

if (require.main === module) {
  const arg = process.argv[2];
  if (arg === '--notify') notifyIfDue();
  else if (arg === '--test') notify();
  else if (arg === '--icon') drawIcon();
  else if (arg === '--plist') process.stdout.write(plist());
  else if (arg === '--describe') {
    const st = status();
    console.log(st.time ? `${st.time.hour}:${String(st.time.minute).padStart(2, '0')} on work days${st.account ? ' while logged in as ' + st.account : ''}` : 'off: ' + st.why);
  }
  else console.log(JSON.stringify({ time: pickupTime(), workDays: WORK_DAYS, now: isPickupTime() }));
}
