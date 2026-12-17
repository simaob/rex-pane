// Two buddies for the bottom of the panel: a little dinosaur and a ladybug.
// They react to what Claude is doing (working, waiting for you, idle, asleep),
// celebrate commits, and get up to silly things in between.
//
//   const scene = createScene(theme);   // { kind: 'pixel' } or a drawn theme, see below
//   scene.setStatus('working' | 'blocked' | 'done' | 'idle' | 'error', kind?)
//   scene.event('prompt' | 'commit' | 'turn_done')
//   scene.update(dtSeconds); scene.render(widthInCells) -> array of ANSI lines

'use strict';

const { isPickupTime } = require('./pickup.js');

// ---------- sprites (pixel art, one character per pixel) ----------

const PALETTE = {
  G: [108, 194, 74],   // dino green
  D: [70, 140, 52],    // dino dark green (spikes, tail)
  B: [214, 240, 170],  // dino belly
  P: [255, 150, 170],  // cheek
  K: [30, 30, 30],     // black
  W: [255, 255, 255],  // white
  M: [200, 60, 60],    // open mouth
  R: [226, 54, 54],    // ladybug red
  L: [150, 190, 240],  // wings
  O: [245, 166, 35],   // ball
};

const DINO_BODY = [
  '.......GGGGG..',
  '......GGGGGGG.',
  '......GGGGKGGG',
  '......GGGGKGGG',
  '......GGGGGGGG',
  '.D....GGGGGPGG',
  '.DD..GGGGGG...',
  '..DDGGGGGGGG..',
  '...GGGGGBBBGG.',
  '....GGGBBBB...',
];
const DINO_LEGS = {
  stand: ['.....GG..GG...', '.....GG..GG...'],
  walkA: ['....GG....GG..', '....G......G..'],
  walkB: ['......GGGG....', '......G..G....'],
  tuck:  ['.....GGGGGG...', '..............'],
  lie:   ['..............', '..............'],
};

const BUG = [
  '..........',
  '...RRRR...',
  '..RRKRRR.K',
  '.RKRRRRKK.',
  '.RRRRKRKKK',
  '.RKRRRRKWK',
  '..RRRKRKKK',
];
const BUG_LEGS = {
  stand: '..K.K.K...',
  walk:  '.K.K.K....',
  fly:   '..........',
};
const BUG_WINGS = {
  up:   ['.LLL.LLL..', 'LLL...LL..', '.L.....L..'],
  down: ['..........', 'LL....LL..', 'LLL...LLL.'],
};

function mirror(rows) { return rows.map(r => r.split('').reverse().join('')); }

function dinoSprite(opts) {
  const rows = DINO_BODY.map(r => r.split(''));
  if (opts.blink || opts.sleep) { rows[2][10] = 'G'; rows[3][10] = 'K'; rows[3][9] = 'K'; }
  if (opts.dizzy) { rows[2][10] = 'W'; rows[3][10] = 'K'; rows[2][9] = 'K'; }
  if (opts.roar) { rows[4][12] = 'M'; rows[4][13] = 'M'; rows[5][12] = 'M'; rows[5][13] = '.'; rows[4][11] = 'W'; }
  let out = rows.map(r => r.join('')).concat(DINO_LEGS[opts.legs || 'stand']);
  if (opts.sleep) out = ['..............', '..............'].concat(out.slice(0, 10)); // lie down: body drops 2 px
  return opts.facing < 0 ? mirror(out) : out;
}

function bugSprite(opts) {
  const rows = BUG.map(r => r.split(''));
  if (opts.sleep) { rows[4][8] = 'K'; }
  let out = rows.map(r => r.join(''));
  if (opts.flying) {
    const w = BUG_WINGS[opts.wing ? 'up' : 'down'];
    out[0] = under(out[0], w[0]);
    out[1] = under(out[1], w[1]);
    out[2] = under(out[2], w[2]);
    out.push(BUG_LEGS.fly);
  } else {
    out.push(opts.walking && opts.step ? BUG_LEGS.walk : BUG_LEGS.stand);
  }
  return opts.facing < 0 ? mirror(out) : out;
}

// Draw b behind a: b only shows where a is transparent.
function under(a, b) { return a.split('').map((c, i) => (c === '.' && b[i] && b[i] !== '.' ? b[i] : c)).join(''); }

// ---------- lines ----------
// "a" is the dinosaur (or a drawn theme's first buddy), "b" the ladybug (or the second).

const LINES = {
  pixel: {
    busy: { a: ['on it!', 'thinking...', 'reading files', 'beep boop', '*types furiously*', 'so many tokens', 'hmm, interesting', 'almost...'],
            b: ['go go go!', 'you got this', 'coffee?', 'zoom zoom', 'ooh shiny code', 'wheee'] },
    idle: { a: ['rawr', 'snack time?', 'what next?', 'I like commits', 'stretching...', 'la la la'],
            b: ['hehe', 'catch me!', 'boop', '*buzz*', 'nice day', 'tag, you are it'] },
    attention: { permission: ['psst! Claude needs a yes', 'permission please!', 'can it run that?'],
                 question: ['Claude has a question!', 'hey! over here!', 'your turn!'],
                 auth: ['login needed!', 'Claude wants a password'],
                 other: ['hey! over here!', 'Claude needs you!'],
                 b: ['!!!', 'hey you!', 'over here!'] },
    scare: { a: ['RAWR!'], b: ['eek!'], after: ['hehe, so scary'] },
    party: { a: ['committed!', 'ship it!', 'git push it!'], b: ['yay!', 'woohoo!', 'party!'] },
    greet: { a: ['let me see', 'on it!', 'yes boss'], b: ['ooh, a new task!', 'new prompt!', 'here we go'] },
    finished: { a: ['all done!', 'done and dusted', 'ta-da!'], b: ['high five!'] },
    ball: { start: ['catch!'], hit: ['boop!'], end: ['ow, my nose'] },
    chase: { start: ['catch me!'], end: ['so fast...', 'next time!', 'phew'] },
    dance: ['dance break!'],
    hug: { a: ['buddy!'], b: ['hug!'] },
    perch: { sit: ['comfy', 'nice view', 'hi!'], pre: ['ah... ah...'], sneeze: ['ACHOO!'], fly: ['wheeee'] },
    wake: ['*yawn*'],
    error: ['uh oh', 'oops...', 'that broke'],
    bicker: [
      ["that's my leaf", 'finders keepers!', 'give it back!', 'make me!'],
      ["I'm faster", 'flying is cheating', 'jealous?', 'hmph'],
      ['you snore', 'I do NOT snore', 'like a tractor', 'rude!'],
    ],
    huff: ['hmph!'],
    pickup: { a: ['school run time!', 'go get the kids!', 'pickup time!'],
              b: ['the kids are waiting!', 'grab your keys!', 'go go go!'] },
  },
  drawn: {
    busy: { a: ['working hard!', 'thinking...', 'so many files', 'beep boop', 'almost there', 'hmm...'],
            b: ['go go go!', 'I help!', 'faster!', 'yay!', 'ball later?'] },
    idle: { a: ['hehe', "let's play!", 'la la la', 'whee!', 'what now?', 'I am bored'],
            b: ['ball!', 'again!', 'hehe', 'look!', 'catch!', 'mine!'] },
    attention: { permission: ['Claude needs a yes!', 'psst! permission please'],
                 question: ['Claude has a question!', 'come and look!'],
                 auth: ['login needed!'],
                 other: ['come here!', 'Claude needs you!'],
                 b: ['hey!', 'look look!', 'come!'] },
    scare: { a: ['BOO!'], b: ['eek!'], after: ['hehe, again!'] },
    party: { a: ['committed!', 'ship it!', 'hooray!'], b: ['yay!', 'woohoo!', 'GOAL!'] },
    greet: { a: ['let me see', 'on it!'], b: ['a new task!', 'ooh, what is it?'] },
    finished: { a: ['all done!', 'ta-da!'], b: ['high five!'] },
    ball: { start: ['catch!'], hit: ['GOAL!', 'kick!'], end: ['oops!'] },
    chase: { start: ['catch me!'], end: ['so fast...', 'got you!', 'phew'] },
    dance: ['dance party!'],
    hug: { a: ['hug!'], b: ['hug!'] },
    wake: ['*yawn*'],
    error: ['uh oh', 'oops...'],
    bicker: [
      ['my turn!', 'no, MY turn!', 'not fair!', 'is too!'],
      ['stop copying me', 'stop copying me!', 'STOP IT', 'STOP IT!'],
    ],
    huff: ['hmph!'],
    pickup: { a: ['time to pick us up!', 'school is over!', 'come and get us!'],
              b: ['come get us!', 'hurry!', "I'm hungry!"] },
  },
};

// Seasonal extras, added to every theme while the season lasts (see currentSeason).
// Lists are added to the theme's own; party and wake are replaced.
const SEASONS = {
  christmas: {
    idle: { a: ['ho ho ho!', 'is it Christmas yet?', 'jingle bells...', 'I love snow'], b: ['presents!', 'Santa is watching!', 'cookies?', 'let it snow!'] },
    busy: { a: ['elf mode: on', 'wrapping code...', 'making a list...'], b: ['checking it twice!', 'faster, elves!'] },
    party: { a: ['merry commit-mas!', 'ho ho ho!'], b: ['presents!', 'jingle all the way!'] },
    bicker: [
      ['Santa likes me more', 'no, ME!', "you're on the naughty list", 'am NOT!'],
      ['that present is mine', 'it has MY name!', "you can't even read!", 'can too!'],
      ['I saw Santa first', 'no, I did!', 'liar liar', 'pants on fire!'],
    ],
    wake: ['*yawn* did Santa come?'],
  },
};

// Christmas runs from 1 December to 6 January. REX_PANEL_SEASON=none turns it off,
// REX_PANEL_SEASON=christmas turns it on any day.
function currentSeason() {
  const v = process.env.REX_PANEL_SEASON;
  if (v) return SEASONS[v] ? v : null;
  const d = new Date();
  return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6) ? 'christmas' : null;
}

function addSeason(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra)) {
    if (k === 'party' || k === 'wake' || !(k in base)) out[k] = v;
    else if (Array.isArray(v)) out[k] = [...base[k], ...v];
    else out[k] = Object.fromEntries(Object.keys({ ...base[k], ...v }).map(sub => [sub, [...(base[k][sub] || []), ...(v[sub] || [])]]));
  }
  return out;
}


const pick = a => (Array.isArray(a) ? a[Math.floor(Math.random() * a.length)] : a);
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function mergeLines(base, extra) {
  if (!extra) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(extra)) out[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...base[k], ...v } : v;
  return out;
}

// ---------- scene ----------
// A theme is { kind: 'pixel' } (the dinosaur and the ladybug), or a drawn theme:
// { kind: 'drawn', palette: { K: [r, g, b], ... }, a: { rows }, b: { rows }, lines? },
// two pixel-art buddies in the dinosaur's format (one character per pixel, '.' for
// none), made with make-theme.js. Drawn buddies don't fly: they hop.

function createScene(theme) {
  theme = theme || { kind: 'pixel' };
  const pixel = theme.kind !== 'drawn';
  const aRows = pixel ? 6 : Math.ceil(theme.a.rows.length / 2);
  const bRows = pixel ? 4 : Math.ceil(theme.b.rows.length / 2);
  const canvasRows = pixel ? 9 : Math.max(aRows, bRows) + 3;
  const H = canvasRows * 2;                       // pixel rows: two per cell
  const dW = pixel ? 14 : theme.a.rows[0].length, bW = pixel ? 10 : theme.b.rows[0].length;
  const bFlies = pixel;
  const season = currentSeason();
  let L = mergeLines(pixel ? LINES.pixel : LINES.drawn, theme.lines);
  if (season) L = addSeason(L, SEASONS[season]);

  const s = {
    t: 0, w: 60, pixel, theme, canvasRows, H, dW, bW, aRows, bRows,
    status: 'idle', kind: null, idleSince: 0,
    dino: { x: 10, y: 0, vy: 0, facing: 1, walking: false, step: 0, bubble: null, blinkAt: 2, blink: 0, roar: 0, dizzy: 0 },
    bug: { x: 30, y: 0, vy: 0, facing: -1, walking: false, step: 0, bubble: null, flying: false, wingT: 0, perched: false, spin: 0 },
    ball: null, confetti: [], zs: [], marks: [], season, snow: [],
    act: null, nextTalk: 3, nextPickup: 0, pickupCheckAt: 0, pickupNow: false,
  };

  function say(who, text, secs) { if (text) s[who].bubble = { text: pick(text), until: s.t + (secs || 2.5) }; }

  // The middle of the stage, where they meet to hug, bicker or sleep: at Christmas the
  // middle of the space left of the tree.
  function centre() { return (s.w - (season === 'christmas' ? TREE_BIG[0].length + 2 : 0)) / 2; }

  function walkTo(a, tx, speed, dt) {
    const d = tx - a.x;
    if (Math.abs(d) < 0.3) { a.walking = false; return true; }
    a.facing = d > 0 ? 1 : -1;
    a.x += Math.sign(d) * Math.min(Math.abs(d), speed * dt);
    a.walking = true;
    a.step += dt * speed * 0.8;
    return false;
  }

  function jump(a, v) { if (a.y <= 0 && !a.flying) a.vy = v; }

  function physics(a, dt) {
    if (a.flying) return;
    a.vy -= 60 * dt;
    a.y += a.vy * dt;
    if (a.y <= 0) { a.y = 0; a.vy = 0; }
  }

  // The ladybug flies; a sticker that can't walks there instead, hopping if it wants height.
  function flyTo(b, tx, ty, speed, dt) {
    if (!bFlies) {
      const done = walkTo(b, tx, speed * 0.7, dt);
      if (ty > 4 && Math.random() < dt * 1.5) jump(b, 9);
      return done;
    }
    b.flying = true; b.perched = false;
    const dx = tx - b.x, dy = ty - b.y;
    if (Math.abs(dx) > 0.2) b.facing = dx > 0 ? 1 : -1;
    const dist = Math.hypot(dx, dy * 0.5);
    if (dist > 0.01) {
      const k = Math.min(1, (speed * dt) / dist);
      b.x += dx * k; b.y += dy * k;
    }
    return dist < 0.5;
  }

  function land(b, dt) {
    if (!bFlies) return true;
    if (b.y > 0.5) { b.y -= 14 * dt; b.flying = true; return false; }
    b.y = 0; b.flying = false; return true;
  }

  const maxX = () => Math.max(bW + dW, s.w - dW);
  const maxBX = () => Math.max(0, s.w - bW);
  const nose = () => s.dino.x + (s.dino.facing > 0 ? 7 : -3);

  // ----- acts: short scripted scenes, each returns true when finished -----

  const ACTS = {
    wander(a, dt) {
      a.dx = a.dx ?? rand(2, maxX());
      a.bx = a.bx ?? rand(0, maxBX());
      const d1 = walkTo(s.dino, a.dx, 4, dt);
      s.bug.perched = false;
      const d2 = flyTo(s.bug, a.bx, 3 + Math.sin(s.t * 2) * 2, 6, dt);
      return (d1 && d2) || a.t > 8;
    },
    ball(a, dt) {
      if (!s.ball) {
        s.ball = { x: s.dino.x + dW / 2, y: 6, vx: 0, vy: 0 };
        a.kicks = 0;
        say('dino', L.ball.start, 1.5);
      }
      const ball = s.ball;
      const left = 3, right = Math.max(left + 20, s.w - bW - 4);
      walkTo(s.dino, left, 8, dt); s.dino.facing = 1;
      flyTo(s.bug, right, 2 + Math.sin(s.t * 3), 10, dt); s.bug.facing = -1;
      if (ball.vx === 0 && ball.vy === 0 && Math.abs(s.dino.x - left) < 0.5) { ball.vx = 14; ball.vy = 18; a.kicks++; }
      ball.vy -= 30 * dt; ball.x += ball.vx * dt; ball.y += ball.vy * dt;
      if (ball.y <= 0) { ball.y = 0; ball.vy = Math.abs(ball.vy) * 0.6; }
      if (ball.vx > 0 && ball.x >= s.bug.x - 1) { ball.vx = -14; ball.vy = 16; if (Math.random() < 0.4) say('bug', L.ball.hit, 1.2); if (!bFlies) jump(s.bug, 8); }
      if (ball.vx < 0 && ball.x <= s.dino.x + dW - 2) {
        a.kicks++;
        if (a.kicks > 4) { ball.vx = -6; ball.vy = 10; s.dino.dizzy = 1.5; say('dino', L.ball.end, 1.8); a.done = true; }
        else { ball.vx = 14; ball.vy = 18; jump(s.dino, 10); }
      }
      if (a.done && a.t > (a.doneAt ??= a.t) + 2) { s.ball = null; return true; }
      return a.t > 20 && (s.ball = null, true);
    },
    perch(a, dt) {
      // The ladybug lands on the dino's nose; the dino sneezes it off.
      if (!a.phase) a.phase = 'fly';
      if (a.phase === 'fly') {
        s.dino.walking = false;
        if (flyTo(s.bug, nose(), 11, 7, dt)) { a.phase = 'sit'; a.at = a.t; s.bug.perched = true; s.bug.flying = false; say('bug', L.perch.sit, 1.8); }
      } else if (a.phase === 'sit') {
        s.bug.x = nose(); s.bug.y = 11; s.bug.facing = s.dino.facing;
        if (a.t - a.at > 2.5) { a.phase = 'sneeze'; a.at = a.t; say('dino', L.perch.pre, 1.2); }
      } else if (a.phase === 'sneeze') {
        s.bug.x = nose(); s.bug.y = 11;
        if (a.t - a.at > 1.2) { a.phase = 'blown'; a.at = a.t; say('dino', L.perch.sneeze, 1.2); s.dino.roar = 0.6; jump(s.dino, 6); s.bug.perched = false; s.bug.spin = 1.4; say('bug', L.perch.fly, 1.4); }
      } else if (a.phase === 'blown') {
        flyTo(s.bug, clamp(s.dino.x + s.dino.facing * 25, 0, maxBX()), 6, 22, dt);
        return a.t - a.at > 2;
      }
      return a.t > 15;
    },
    chase(a, dt) {
      if (a.tx === undefined) { say('bug', L.chase.start, 1.5); a.tx = rand(0, maxBX()); }
      if (flyTo(s.bug, a.tx, 2 + Math.abs(Math.sin(s.t * 4)) * 3, 9, dt)) a.tx = rand(0, maxBX());
      walkTo(s.dino, clamp(s.bug.x - 2, 0, maxX()), 7, dt);
      if (Math.random() < dt * 0.8) jump(s.dino, 9);
      if (a.t > 6) { s.dino.walking = false; s.bug.walking = false; say('dino', L.chase.end, 1.8); return true; }
      return false;
    },
    roar(a, dt) {
      if (!a.started) {
        a.started = true;
        s.dino.facing = s.bug.x > s.dino.x ? 1 : -1;
        s.dino.roar = 1.3; say('dino', L.scare.a, 1.5);
        s.bug.spin = 1; say('bug', L.scare.b, 1.3);
        if (!bFlies) jump(s.bug, 12);
      }
      flyTo(s.bug, clamp(s.bug.x + (s.bug.x > s.dino.x ? 1 : -1) * 4, 0, maxBX()), 8, 10, dt);
      if (a.t > 2.2 && !a.giggle) { a.giggle = true; say('bug', L.scare.after, 1.6); }
      return a.t > 3.5;
    },
    dance(a, dt) {
      if (!a.started) { a.started = true; say('dino', L.dance, 1.5); }
      s.dino.walking = false;
      if (Math.floor(a.t * 2) !== a.beat) {
        a.beat = Math.floor(a.t * 2); jump(s.dino, 7); s.dino.facing *= -1;
        if (!bFlies) { jump(s.bug, 7); s.bug.facing *= -1; }
      }
      if (bFlies) flyTo(s.bug, s.dino.x + 6 + Math.cos(s.t * 4) * 9, 7 + Math.sin(s.t * 4) * 3, 14, dt);
      if (Math.random() < dt * 3) s.marks.push({ x: rand(0, s.w), y: rand(0, canvasRows - 2), ch: pick(['♪', '♫']), until: s.t + 0.8 });
      return a.t > 4;
    },
    bicker(a, dt) {
      // They walk up to each other and squabble, a line each, louder every time,
      // then turn their backs.
      if (!a.convo) { a.convo = pick(L.bicker); a.i = 0; }
      const mid = clamp(centre() - (dW + bW) / 2 - 1, 0, maxX());
      if (!a.ready) {
        const d1 = walkTo(s.dino, mid, 6, dt);
        const d2 = bFlies ? flyTo(s.bug, clamp(mid + dW + 1, 0, maxBX()), 4, 8, dt) : walkTo(s.bug, clamp(mid + dW + 1, 0, maxBX()), 6, dt);
        if ((d1 && d2) || a.t > 6) { a.ready = true; a.at = a.t - 2; }
        return false;
      }
      s.dino.walking = false; s.bug.walking = false;
      if (a.i < a.convo.length) {
        s.dino.facing = s.bug.x >= s.dino.x ? 1 : -1; s.bug.facing = -s.dino.facing;
        if (a.t - a.at >= 1.5) {
          const who = a.i % 2 === 0 ? 'dino' : 'bug';
          say(who, a.convo[a.i], 1.9);
          jump(s[who], 5 + a.i * 1.5);
          a.i++; a.at = a.t;
        }
        return false;
      }
      if (!a.huff) {
        if (a.t - a.at > 1.8) { a.huff = true; a.at = a.t; s.dino.facing = -s.dino.facing; s.bug.facing = -s.bug.facing; say('dino', L.huff, 1.6); say('bug', L.huff, 1.6); }
        return false;
      }
      return a.t - a.at > 2;
    },
    hug(a, dt) {
      const mid = clamp(centre() - (dW + bW) / 2, 0, maxX());
      const d1 = walkTo(s.dino, mid, 6, dt);
      const d2 = flyTo(s.bug, mid + dW - 1, 2, 7, dt);
      if (d1 && d2 && !a.hugged) {
        a.hugged = true; a.at = a.t;
        s.dino.facing = 1; s.bug.facing = -1;
        say('dino', L.hug.a, 2); say('bug', L.hug.b, 2);
      }
      if (a.hugged && Math.random() < dt * 4) s.marks.push({ x: mid + dW - 2 + rand(-2, 2), y: rand(0, 3), ch: '♥', until: s.t + 0.9, colour: [226, 54, 100] });
      return (a.hugged && a.t - a.at > 2.5) || a.t > 10;
    },
    pickup(a, dt) {
      // School pickup time: they run to the middle, face you and jump, a line each.
      const mid = clamp(centre() - (dW + bW) / 2 - 1, 0, maxX());
      const d1 = walkTo(s.dino, mid, 12, dt);
      const d2 = bFlies ? flyTo(s.bug, clamp(mid + dW + 1, 0, maxBX()), 6 + Math.sin(s.t * 5) * 2, 14, dt)
        : walkTo(s.bug, clamp(mid + dW + 1, 0, maxBX()), 12, dt);
      if (d1) s.dino.facing = 1;
      if (d2 && !bFlies) s.bug.facing = -1;
      a.i = a.i || 0;
      if (a.t >= a.i * 2.2 && a.i < 4) {
        const who = a.i % 2 ? 'bug' : 'dino';
        say(who, a.i % 2 ? L.pickup.b : L.pickup.a, 2);
        jump(s[who], 11);
        a.i++;
      }
      return a.t > 9;
    },
    // ----- reactions to Claude -----
    busy(a, dt) {
      a.dx = a.dx ?? rand(2, maxX());
      if (walkTo(s.dino, a.dx, 11, dt)) a.dx = rand(2, maxX());
      if (bFlies) flyTo(s.bug, clamp(s.dino.x + (s.dino.facing > 0 ? -6 : 10), 0, maxBX()), 9 + Math.sin(s.t * 5) * 2, 16, dt);
      else { a.bx = a.bx ?? rand(0, maxBX()); if (walkTo(s.bug, a.bx, 9, dt)) a.bx = rand(0, maxBX()); }
      return false;
    },
    attention(a, dt) {
      walkTo(s.dino, 1, 12, dt); if (s.dino.x < 1.5) s.dino.facing = -1;
      if (bFlies) { flyTo(s.bug, 13 + Math.sin(s.t * 3) * 3, 9 + Math.cos(s.t * 6) * 3, 16, dt); s.bug.facing = -1; }
      else { walkTo(s.bug, dW + 2, 12, dt); if (Math.abs(s.bug.x - dW - 2) < 0.5) { s.bug.facing = -1; jump(s.bug, 11); } }
      if (s.dino.x < 1.5) jump(s.dino, 13);
      if (!s.dino.bubble || s.dino.bubble.until < s.t) {
        say('dino', L.attention[s.kind] || L.attention.other, 3);
        say('bug', L.attention.b, 3);
      }
      return false;
    },
    sleep(a, dt) {
      walkTo(s.dino, clamp(centre() - dW / 2, 0, maxX()), 3, dt);
      if (!s.dino.walking) {
        s.dino.sleeping = true;
        if (bFlies) {
          const tx = s.dino.x + 4;
          if (!s.bug.perched) { if (flyTo(s.bug, tx, 9, 4, dt)) { s.bug.perched = true; s.bug.flying = false; } }
          else { s.bug.x = tx; s.bug.y = 9; }
        } else if (walkTo(s.bug, clamp(s.dino.x + dW, 0, maxBX()), 3, dt)) s.bug.facing = -1;
        const zFrom = (x, w, rows) => ({ x: x + w * 0.7, y: canvasRows - rows - 1 });
        if (Math.random() < dt * 0.9) s.zs.push({ ...zFrom(s.dino.x, dW, pixel ? 4 : aRows), ch: pick(['z', 'Z']), born: s.t });
        if (!bFlies && Math.random() < dt * 0.6) s.zs.push({ ...zFrom(s.bug.x, bW, bRows), ch: 'z', born: s.t });
      }
      return false;
    },
    party(a, dt) {
      if (!a.started) {
        a.started = true;
        say('dino', L.party.a, 3); say('bug', L.party.b, 3);
        const colours = season === 'christmas' ? [[214, 40, 40], [40, 150, 70], [245, 190, 40], [230, 235, 245]] : [[245, 166, 35], [226, 54, 54], [108, 194, 74], [80, 160, 255], [200, 120, 255]];
        for (let i = 0; i < 40; i++) s.confetti.push({ x: rand(0, s.w), y: H + rand(0, 10), vy: -rand(4, 10), c: pick(colours) });
      }
      s.dino.walking = false;
      if (Math.floor(a.t * 2.5) !== a.beat) { a.beat = Math.floor(a.t * 2.5); jump(s.dino, 10); if (!bFlies) jump(s.bug, 10); }
      if (bFlies) flyTo(s.bug, s.dino.x + 6 + Math.cos(s.t * 6) * 8, 10 + Math.sin(s.t * 6) * 3, 20, dt);
      return a.t > 4;
    },
    greet(a, dt) {
      if (!a.started) { a.started = true; say('bug', L.greet.b, 2.2); say('dino', L.greet.a, 2.2); jump(s.dino, 9); if (!bFlies) jump(s.bug, 9); }
      return a.t > 2;
    },
    finished(a, dt) {
      if (!a.started) { a.started = true; say('dino', L.finished.a, 2.5); }
      const tx = s.dino.x + (s.dino.facing > 0 ? dW - 4 : -bW + 3);
      if (flyTo(s.bug, clamp(tx, 0, maxBX()), 10, 12, dt) && !a.five) {
        a.five = true; say('bug', L.finished.b, 1.8); jump(s.dino, 9); if (!bFlies) jump(s.bug, 9);
        s.marks.push({ x: clamp(tx + bW / 2, 0, s.w - 1), y: 1, ch: '✦', until: s.t + 0.8 });
      }
      return a.t > 3;
    },
  };

  function startAct(name) { s.act = { name, t: 0 }; s.dino.sleeping = false; }

  const IDLE = pixel
    ? [['wander', 0.2], ['perch', 0.15], ['ball', 0.14], ['chase', 0.13], ['roar', 0.1], ['dance', 0.09], ['hug', 0.09], ['bicker', 0.1]]
    : [['wander', 0.16], ['ball', 0.2], ['chase', 0.15], ['roar', 0.1], ['dance', 0.1], ['hug', 0.11], ['bicker', 0.18]];
  function chooseIdleAct() {
    let r = Math.random();
    for (const [name, p] of IDLE) { if ((r -= p) <= 0) return startAct(name); }
    startAct('wander');
  }

  const mood = () => {
    if (s.status === 'blocked') return 'attention';
    if (s.status === 'working') return 'busy';
    if (s.status === 'error') return 'oops';
    const sleepAfter = Number(process.env.REX_PANEL_SLEEP_MIN || 5) * 60;
    return s.t - s.idleSince > sleepAfter ? 'sleep' : 'idle';
  };

  return {
    setStatus(status, kind) {
      const st = status || 'idle';
      if (st !== s.status) {
        const was = s.status;
        s.status = st; s.kind = kind || null;
        if (st !== 'working' && st !== 'blocked') s.idleSince = s.t;
        if (was === 'working' && (st === 'done' || st === 'idle')) startAct('finished');
        else if (st === 'working' && (!s.act || !['party', 'greet'].includes(s.act.name))) startAct('busy');
        else if (st === 'blocked') startAct('attention');
        else if (st === 'error') { s.dino.dizzy = 3; say('dino', L.error, 3); startAct('wander'); }
        else if (s.act && ['busy', 'attention'].includes(s.act.name)) s.act = null;
      } else if (kind && kind !== s.kind) s.kind = kind;
    },
    event(name) {
      if (name === 'commit') startAct('party');
      else if (name === 'prompt' && s.status !== 'blocked') startAct('greet');
      else if (name === 'turn_done') startAct('finished');
      s.idleSince = s.t;
    },
    update(dt) {
      dt = Math.min(dt, 0.25);
      s.t += dt;
      const m = mood();
      // School pickup: the nag every minute or so, unless Claude needs you more.
      if (s.t >= s.pickupCheckAt) { s.pickupCheckAt = s.t + 5; s.pickupNow = isPickupTime(); }
      if (s.pickupNow && s.t >= s.nextPickup && m !== 'attention'
          && (!s.act || !['party', 'finished', 'greet', 'pickup'].includes(s.act.name))) {
        startAct('pickup'); s.nextPickup = s.t + 60;
      }
      if (!s.act) {
        if (m === 'busy') startAct('busy');
        else if (m === 'attention') startAct('attention');
        else if (m === 'sleep') startAct('sleep');
        else chooseIdleAct();
      } else if (m === 'sleep' && s.act.name !== 'sleep' && !['party', 'finished', 'greet', 'pickup'].includes(s.act.name)) startAct('sleep');
      else if (m === 'idle' && s.act.name === 'sleep') { s.act = null; s.dino.sleeping = false; say('dino', L.wake, 2); }
      if (s.act) {
        s.act.t += dt;
        if (ACTS[s.act.name](s.act, dt)) { s.act = null; s.ball = null; }
      }
      // Chatter while working or idle.
      if ((m === 'busy' || m === 'idle') && s.t > s.nextTalk && !s.dino.bubble && !s.bug.bubble) {
        const lines = m === 'busy' ? L.busy : L.idle;
        if (Math.random() < 0.6) say('dino', lines.a); else say('bug', lines.b);
        s.nextTalk = s.t + rand(m === 'busy' ? 5 : 8, m === 'busy' ? 10 : 16);
      }
      physics(s.dino, dt);
      if (!bFlies) { s.bug.flying = false; physics(s.bug, dt); }
      for (const a of [s.dino, s.bug]) if (a.bubble && a.bubble.until < s.t) a.bubble = null;
      if (s.dino.blinkAt < s.t) { s.dino.blink = 0.15; s.dino.blinkAt = s.t + rand(2, 6); }
      s.dino.blink = Math.max(0, s.dino.blink - dt);
      s.dino.roar = Math.max(0, s.dino.roar - dt);
      s.dino.dizzy = Math.max(0, s.dino.dizzy - dt);
      s.bug.spin = Math.max(0, s.bug.spin - dt);
      if (s.bug.spin > 0) s.bug.facing = Math.floor(s.t * 12) % 2 ? 1 : -1;
      if (bFlies) {
        if (!s.bug.flying && !s.bug.perched && s.bug.y > 0) s.bug.flying = true;
        if (s.bug.flying && !s.act) land(s.bug, dt);
      }
      s.bug.wingT += dt;
      for (const c of s.confetti) { c.y += c.vy * dt; c.x += Math.sin(s.t * 5 + c.y) * dt * 3; }
      if (season === 'christmas') {
        while (s.snow.length < Math.floor(s.w / 4)) s.snow.push({ x: rand(0, s.w), y: rand(0, H), vy: rand(1.5, 3.5), ph: rand(0, 6) });
        for (const f of s.snow) { f.y -= f.vy * dt; f.x += Math.sin(s.t * 0.8 + f.ph) * dt * 0.8; if (f.y < 0) { f.y = H; f.x = rand(0, s.w); } }
      }
      s.confetti = s.confetti.filter(c => c.y > -1);
      s.zs = s.zs.filter(z => s.t - z.born < 2.5);
      s.marks = s.marks.filter(mk => mk.until > s.t);
      s.dino.x = clamp(s.dino.x, 0, maxX());
      s.bug.x = clamp(s.bug.x, 0, maxBX());
      s.bug.y = clamp(s.bug.y, 0, H - bRows * 2);
      s.dino.y = clamp(s.dino.y, 0, H - aRows * 2);
    },
    render(w) {
      s.w = Math.max(30, w);
      return draw(s);
    },
    get state() { return s; },
  };
}

// ---------- drawing ----------

function draw(s) {
  const w = s.w, H = s.H, rows = s.canvasRows;
  const px = Array.from({ length: H }, () => new Array(w).fill(null));
  const put = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (x >= 0 && x < w && y >= 0 && y < H && c) px[y][x] = c; };
  const blit = (sprite, x0, bottomY, pal = PALETTE) => {
    const top = Math.round(bottomY) - sprite.length + 1;
    sprite.forEach((row, j) => row.split('').forEach((ch, i) => { if (ch !== '.') put(x0 + i, top + j, pal[ch]); }));
    return { rows: sprite, x0, top };
  };
  const christmas = s.season === 'christmas';

  // Behind the buddies: the tree and the snow.
  if (christmas) {
    const tree = H - 2 >= TREE_BIG.length ? TREE_BIG : TREE_SMALL;
    blit(tree, w - tree[0].length - 1, H - 1, TREE_PALETTE);
    for (const f of s.snow) put(f.x, H - 1 - f.y, SNOW);
  }

  const d = s.dino, b = s.bug;
  let da, ba;
  if (s.pixel) {
    const legs = d.sleeping ? 'lie' : d.y > 0.5 ? 'tuck' : d.walking ? (Math.floor(d.step) % 2 ? 'walkA' : 'walkB') : 'stand';
    da = blit(dinoSprite({ facing: d.facing, legs, blink: d.blink > 0, sleep: d.sleeping, roar: d.roar > 0, dizzy: d.dizzy > 0 }), Math.round(d.x), H - 1 - d.y);
    const flying = b.flying && !b.perched;
    ba = blit(bugSprite({ facing: b.facing, flying, wing: Math.floor(b.wingT * 14) % 2, walking: b.walking, step: Math.floor(b.wingT * 6) % 2, sleep: d.sleeping && b.perched }),
      Math.round(b.x), H - 1 - b.y);
  } else {
    // Drawn buddies: mirrored to face the other way, and a one-pixel hop while walking.
    const bob = a => (a.walking && a.y <= 0 && Math.floor(a.step) % 2 ? 1 : 0);
    const pal = s.theme.palette;
    const face = a => (a.bubble ? faceFor(a.bubble.text) : d.sleeping ? 'sleepy' : d.dizzy > 0 ? 'sad' : 'happy');
    const da0 = withFace(s.theme.a, face(d)), ba0 = withFace(s.theme.b, face(b));
    da = blit(d.facing < 0 ? mirror(da0) : da0, Math.round(d.x), H - 1 - Math.round(d.y + bob(d)), pal);
    ba = blit(b.facing < 0 ? mirror(ba0) : ba0, Math.round(b.x), H - 1 - Math.round(b.y + bob(b)), pal);
  }
  if (christmas) { santaHat(put, da, d.facing); santaHat(put, ba, b.facing); }

  if (s.ball) { const bx = Math.round(s.ball.x), by = H - 1 - Math.round(s.ball.y); put(bx, by, PALETTE.O); put(bx + 1, by, PALETTE.O); put(bx, by - 1, PALETTE.O); put(bx + 1, by - 1, PALETTE.O); }
  for (const c of s.confetti) put(c.x, H - 1 - c.y, c.c);

  // Text inside the canvas: dizzy stars, z's, notes, hearts, the attention mark.
  const overlay = new Map();
  const text = (col, row, str, colour) => { [...str].forEach((ch, i) => overlay.set(row * 10000 + col + i, { ch, colour })); };
  const headRow = Math.max(0, rows - s.aRows - 1 - Math.round(d.y / 2));
  if (d.dizzy > 0) text(Math.round(d.x) + Math.round(s.dW / 2), headRow, Math.floor(s.t * 6) % 2 ? '*' : '+', [245, 166, 35]);
  for (const z of s.zs) { const age = s.t - z.born; text(Math.round(z.x + age * 1.5), Math.max(0, Math.round(z.y - age * 1.6)), z.ch, [150, 150, 170]); }
  for (const mk of s.marks) text(Math.round(mk.x), Math.round(mk.y), mk.ch, mk.colour || [200, 120, 255]);
  if (s.act && s.act.name === 'attention' && Math.floor(s.t * 3) % 2) text(Math.round(d.x) + Math.round(s.dW / 2), headRow, '!', [226, 54, 54]);

  const fg = c => `\x1b[38;2;${c[0]};${c[1]};${c[2]}m`;
  const bg = c => `\x1b[48;2;${c[0]};${c[1]};${c[2]}m`;
  const RESET = '\x1b[0m';

  const lines = bubbleRows(s, w);
  for (let row = 0; row < rows; row++) {
    let line = '';
    for (let col = 0; col < w; col++) {
      const o = overlay.get(row * 10000 + col);
      if (o) { line += fg(o.colour) + o.ch + RESET; continue; }
      const top = px[row * 2][col], bot = px[row * 2 + 1][col];
      if (!top && !bot) line += ' ';
      else if (top && bot) line += fg(top) + bg(bot) + '▀' + RESET;
      else if (top) line += fg(top) + '▀' + RESET;
      else line += fg(bot) + '▄' + RESET;
    }
    lines.push(line);
  }
  let ground = '';
  if (christmas) ground = fg(SNOW_GROUND) + '▀'.repeat(w) + RESET;
  else for (let col = 0; col < w; col++) ground += (col * 7) % 23 === 3 ? '\x1b[38;2;108;194;74mʷ' + RESET : '\x1b[90m▔' + RESET;
  lines.push(ground);
  return lines;
}

// ---------- faces ----------
// A drawn theme can give each buddy faces: { from: row, cross: [rows], ... }, rows that
// replace the sprite's from row onwards. While a buddy talks, its words pick the face;
// otherwise it looks sleepy asleep, sad after an error, and happy (the sprite itself).
// Faces: happy, cross, shout, sad, surprised, sleepy.

function faceFor(text) {
  const t = text.toLowerCase();
  if (/goal|yay|woo|hooray|ho ho|merry|presents|party|high five|all done|dance/.test(t)) return 'happy';
  if (/zz|yawn|sleepy|\bnap/.test(t)) return 'sleepy';
  if (/oops|uh oh|\bow\b|ouch|not fair|broke|so fast|next time|phew|bored|hungry/.test(t)) return 'sad';
  if (/[A-Z]{2,}/.test(text)) return 'shout';
  if (/hmph|stop|mine|give it back|make me|liar|pants on fire|tattletale|rude|naughty|copying|nuh-uh|am not|is too|are too|does not|does too|turn|cheating|first|telling|too little|snore|older|jealous|finders|my ball|even read|can too|^no\b/.test(t)) return 'cross';
  if (/\?|ooh|whoa|wow|psst|need|question|look|eek|boo\b/.test(t)) return 'surprised';
  return 'happy';
}

const faceCache = new WeakMap();
function withFace(spec, face) {
  const faces = spec.faces;
  if (!faces || !faces[face]) return spec.rows;
  let byFace = faceCache.get(spec);
  if (!byFace) faceCache.set(spec, (byFace = {}));
  if (!byFace[face]) {
    const rows = spec.rows.slice();
    faces[face].forEach((r, i) => { rows[faces.from + i] = r; });
    byFace[face] = rows;
  }
  return byFace[face];
}

// ---------- Christmas ----------

// The Christmas tree: three tiers, ornaments, a garland of lights and a pot. Scenes too
// short for it (the dinosaur's) get it without the middle tier.
const TREE_BIG = [
  '........Y........',
  '.......YYY.......',
  '........Y........',
  '........G........',
  '.......GGG.......',
  '......GGGRG......',
  '.....GYGGGGG.....',
  '....ggggggggg....',
  '......GGGGG......',
  '.....GGGGGBG.....',
  '....GRGLLGGGG....',
  '...GGGGGGLLGYG...',
  '..ggggggggggggg..',
  '.....GYGGGGG.....',
  '....LLGGGGRGG....',
  '...GGGLLBGGGGG...',
  '..GRGGGGGLLGGYG..',
  '.GGGGBGGGGGLLGGG.',
  'ggggggggggggggggg',
  '.......TTT.......',
  '.......TTT.......',
  '.....PPPPPPP.....',
  '......ppppp......',
];
const TREE_SMALL = [...TREE_BIG.slice(0, 8), ...TREE_BIG.slice(13, 20), ...TREE_BIG.slice(21)];
const TREE_PALETTE = {
  Y: [245, 190, 40], G: [40, 140, 70], g: [28, 104, 52], R: [214, 40, 40], B: [70, 130, 230],
  L: [252, 236, 180], T: [120, 80, 50], P: [178, 48, 48], p: [138, 34, 40],
};
const SNOW = [175, 198, 230];
const SNOW_GROUND = [205, 218, 238];
const HAT_RED = [214, 40, 40], HAT_TRIM = [232, 234, 240];

// A Santa hat on top of a sprite: a white brim across the top of the head, a red
// cone flopping backwards, and a pompom hanging off the tip.
function santaHat(put, spr, facing) {
  if (!spr) return;
  const r = spr.rows.findIndex(row => /[^.]/.test(row));
  if (r < 0) return;
  let lo = Infinity, hi = -1;
  for (const row of spr.rows.slice(r, r + 2)) [...row].forEach((ch, i) => { if (ch !== '.') { lo = Math.min(lo, i); hi = Math.max(hi, i); } });
  const head = hi - lo + 1;
  const W = Math.max(5, Math.min(head + 2, Math.round(head * 0.8) + 2));
  const x0 = Math.round(spr.x0 + lo + (head - W) / 2), brim = spr.top + r;
  const back = -facing;
  for (let i = 0; i < W; i++) put(x0 + i, brim, HAT_TRIM);
  // Each row of the cone is narrower and further back.
  const cone = [[W - 2, 0], [Math.max(2, Math.round(W * 0.55)), 1], [2, 2.5]];
  for (const [k, [cw, shift]] of cone.entries()) {
    const left = Math.round(x0 + (W - cw) / 2 + back * shift);
    for (let i = 0; i < cw; i++) put(left + i, brim - 1 - k, HAT_RED);
  }
  const tip = Math.round(x0 + (W - 2) / 2 + back * 2.5) + (back > 0 ? 2 : -1);
  put(tip, brim - 3, HAT_RED);
  put(tip + back, brim - 2, HAT_TRIM);
  put(tip + back, brim - 1, HAT_TRIM);
}

// Speech bubbles: three rows (a rounded cap, the text, a cap with a tail pointing at the
// speaker), bold white text on a dark fill. Both buddies can talk at once: the second
// bubble moves aside when they would overlap.
const BUBBLE = { dino: [46, 125, 50], bug: [198, 40, 40] };
const BUBBLE_DRAWN = { dino: [196, 66, 120], bug: [36, 110, 60] };

function bubbleRows(s, w) {
  const cells = [0, 1, 2].map(() => new Array(w).fill(null));
  const placed = [];
  const colours = s.pixel ? BUBBLE : (s.theme.bubbles || BUBBLE_DRAWN);
  const speakers = [
    { a: s.dino, spriteW: s.dW, colour: colours.dino },
    { a: s.bug, spriteW: s.bW, colour: colours.bug },
  ].filter(x => x.a.bubble);

  for (const sp of speakers) {
    const text = '  ' + sp.a.bubble.text + '  ';
    const len = Math.min([...text].length, w);
    const centre = Math.round(sp.a.x + sp.spriteW / 2);
    let start = clamp(centre - Math.floor(len / 2), 0, Math.max(0, w - len));
    for (const p of placed) {
      if (start < p.end + 1 && start + len > p.start - 1) {
        const right = p.end + 1, left = p.start - 1 - len;
        start = right + len <= w ? right : left >= 0 ? left : start;
      }
    }
    placed.push({ start, end: start + len });
    const chars = [...text].slice(0, len);
    for (let i = 0; i < len; i++) {
      cells[0][start + i] = { ch: '▄', fg: sp.colour };
      cells[1][start + i] = { ch: chars[i], fg: [255, 255, 255], bg: sp.colour, bold: true };
      cells[2][start + i] = { ch: '▀', fg: sp.colour };
    }
    cells[0][start] = { ch: '▗', fg: sp.colour };
    cells[0][start + len - 1] = { ch: '▖', fg: sp.colour };
    cells[2][start] = { ch: '▝', fg: sp.colour };
    cells[2][start + len - 1] = { ch: '▘', fg: sp.colour };
    const tail = clamp(centre, start + 1, start + len - 2);
    cells[2][tail] = { ch: centre < start + len / 2 ? '▛' : '▜', fg: sp.colour };
  }

  return cells.map(row => row.map(c => {
    if (!c) return ' ';
    let esc = '\x1b[38;2;' + c.fg.join(';') + 'm';
    if (c.bg) esc += '\x1b[48;2;' + c.bg.join(';') + 'm';
    if (c.bold) esc += '\x1b[1m';
    return esc + c.ch + '\x1b[0m';
  }).join(''));
}

module.exports = { createScene, dinoSprite, bugSprite, PALETTE, faceFor };
