// Renders the stock case pictures (assets/cases/*.png): an opened case in a
// 3/4 view with real Telegram gift models (api.changes.tg) sticking out of it.
// Transparent 512x512 PNGs.
//
// Usage: npm i --no-save @resvg/resvg-js && node tools/gen-case-art.js [outDir]
const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const OUT = process.argv[2] || path.join(__dirname, '..', 'assets', 'cases');
const CACHE = path.join(require('os').tmpdir(), 'xnight-case-models');
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(CACHE, { recursive: true });

// ---------------------------------------------------------------------------
// Geometry: front wall, right wall and the opening, oblique projection.
// ---------------------------------------------------------------------------
const FX0 = 66, FX1 = 370, FY0 = 286, FY1 = 452;
const DX = 76, DY = -58;
const P = (pts) => pts.map((p) => p.map((v) => +v.toFixed(1)).join(',')).join(' ');
const FL = [FX0, FY0], FR = [FX1, FY0], BL = [FX0 + DX, FY0 + DY], BR = [FX1 + DX, FY0 + DY];
const OPENING = [FL, FR, BR, BL];
const SIDE = [FR, BR, [FX1 + DX, FY1 + DY], [FX1, FY1]];
const FRONT = `M${FX0},${FY0} H${FX1} V${FY1 - 10} Q${FX1},${FY1} ${FX1 - 10},${FY1} H${FX0 + 10} Q${FX0},${FY1} ${FX0},${FY1 - 10} Z`;
const LID_H = 118, LID_LEAN = 16;
const LID = [BL, BR, [BR[0] + LID_LEAN, BR[1] - LID_H], [BL[0] + LID_LEAN, BL[1] - LID_H]];

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------
const THEMES = [
  { file: '01-bomzh', name: 'Бомж', kind: 'cardboard',
    face: ['#d3a468', '#b07f45'], side: ['#a8763d', '#86592a'], inner: ['#8a6232', '#3d2a14'],
    glow: '#ffd9a0', glowA: 0.35,
    models: [['Instant Ramen', 'Chicken'], ['Fresh Socks', 'Stitches'], ['Artisan Brick', 'Concrete']] },
  { file: '02-worker', name: 'Работяга', kind: 'crate',
    face: ['#c48a4e', '#8f5a2b'], side: ['#96622f', '#6c421c'], inner: ['#6c4520', '#2a1a0b'],
    glow: '#ffc66b', glowA: 0.4, label: 'РАБОТЯГА',
    models: [['Mighty Arm', 'Champion'], ['Artisan Brick', 'Sandstone'], ['Homemade Cake', 'Vanilla Sky']] },
  { file: '03-standard', name: 'Стандарт', kind: 'hard',
    face: ['#8b95a7', '#5b6476'], side: ['#626b7d', '#434a59'], inner: ['#3a404c', '#15181e'],
    trim: ['#f1f4f8', '#b9c0cc', '#6b7385'], glow: '#bcd6ff', glowA: 0.45, label: 'STANDARD', labelInk: '#e9edf3', ribs: true,
    models: [['Toy Bear', 'Peanut'], ['Lol Pop', 'Wild Mango'], ['Desk Calendar', 'Sunshine']] },
  { file: '04-black', name: 'Black', kind: 'hard',
    face: ['#2b2d33', '#111216'], side: ['#1b1c21', '#0a0a0d'], inner: ['#1a1a1f', '#050506'],
    trim: ['#ffffff', '#9aa0aa', '#3c3f47'], glow: '#ffffff', glowA: 0.4, label: 'BLACK', labelInk: '#d9dce2', gloss: true,
    models: [['Electric Skull', 'Nightmare'], ['Signet Ring', 'Black Noir'], ['Top Hat', 'Grey Gatsby']] },
  { file: '05-major', name: 'Мажор', kind: 'hard',
    face: ['#f7d774', '#c79220'], side: ['#c8931f', '#8e6410'], inner: ['#2a1f10', '#0c0804'],
    trim: ['#fffbe6', '#ffe08a', '#a8740e'], glow: '#ffd24a', glowA: 0.6, label: 'MAJOR', labelInk: '#6b4608', plate: true,
    models: [['Toy Bear', 'Golden Cub'], ['Swiss Watch', 'Iced Out'], ['Artisan Brick', 'Gold Bar']] },
  { file: '06-toxic', name: 'Toxic', kind: 'hard',
    face: ['#4c5a2a', '#2c3516'], side: ['#343f1b', '#1e250e'], inner: ['#1c2410', '#070a03'],
    trim: ['#f3ffb0', '#c9e04a', '#5c6e12'], glow: '#9dff3a', glowA: 0.65, label: 'TOXIC', labelInk: '#141a06', hazard: true,
    models: [['Spy Agaric', 'Shrek Shroom'], ['Homemade Cake', 'Toxicake'], ['Artisan Brick', 'Toxic Ooze']] },
  { file: '07-frost', name: 'Frost', kind: 'hard',
    face: ['#bfe9ff', '#6fb6de'], side: ['#7cbde0', '#4b8cb4'], inner: ['#27506b', '#0a1a26'],
    trim: ['#ffffff', '#e4f6ff', '#8cc2dc'], glow: '#aef2ff', glowA: 0.6, label: 'FROST', labelInk: '#1d5577', ice: true,
    models: [['Snow Globe', 'Pepe Frost'], ['Snow Mittens', 'Diamond Hands'], ['Magic Potion', 'Deep Freeze']] },
  { file: '08-love', name: 'Love', kind: 'hard',
    face: ['#ff8fb8', '#e0457f'], side: ['#d84b82', '#a42a5b'], inner: ['#5c1030', '#1e040f'],
    trim: ['#fff4f8', '#ffd0e0', '#c2577f'], glow: '#ff7eb6', glowA: 0.6, label: 'LOVE', labelInk: '#fff', hearts: true,
    models: [['Eternal Rose', 'Vivid Prize'], ['Love Potion', 'Angel Wings'], ['Trapped Heart', 'Magic Kiss']] },
  { file: '09-hell', name: 'Hell', kind: 'hard',
    face: ['#3a1512', '#1a0707'], side: ['#260c0a', '#110404'], inner: ['#3a0a04', '#0d0201'],
    trim: ['#ffd9a0', '#ff7a1a', '#7a2006'], glow: '#ff5a14', glowA: 0.75, label: 'HELL', labelInk: '#ffb36b', cracks: true,
    models: [['Mad Pumpkin', 'Creepy Po'], ['Eternal Rose', 'Inferno'], ['Voodoo Doll', 'Magma Ooze']] },
  { file: '10-pepe', name: 'Plush Pepe', kind: 'hard',
    face: ['#2f7a45', '#154a27'], side: ['#1d5a31', '#0d3419'], inner: ['#10301a', '#040d07'],
    trim: ['#fff4c0', '#f2c450', '#8a5f0e'], glow: '#ffe07a', glowA: 0.7, label: 'PEPE', labelInk: '#2b1c02', monogram: true, plate: true,
    models: [['Plush Pepe', 'Louis Vuittoad'], ['Durov\'s Cap', 'Captain'], ['Plush Pepe', 'Midas Pepe']] },
];

// ---------------------------------------------------------------------------
// Gift models
// ---------------------------------------------------------------------------
async function modelData([gift, model]) {
  const file = path.join(CACHE, `${gift}__${model}`.replace(/[^\w-]+/g, '_') + '.png');
  if (!fs.existsSync(file)) {
    const url = `https://api.changes.tg/model/${encodeURIComponent(gift)}/${encodeURIComponent(model)}.png?size=512`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${gift} / ${model}: http ${res.status}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  return 'data:image/png;base64,' + fs.readFileSync(file).toString('base64');
}

// Where the three models stand: centre (back, biggest), left and right (front).
const SLOTS = [
  { cx: 262, bottom: 322, size: 250, rot: 0 },
  { cx: 146, bottom: 342, size: 184, rot: -12 },
  { cx: 344, bottom: 340, size: 176, rot: 11 },
];

function modelsSvg(imgs) {
  return SLOTS.map((s, i) => {
    const x = s.cx - s.size / 2, y = s.bottom - s.size;
    return `<g transform="rotate(${s.rot} ${s.cx} ${s.bottom})"><image href="${imgs[i]}" x="${x}" y="${y}" width="${s.size}" height="${s.size}" filter="url(#mshadow)"/></g>`;
  }).join('');
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------
function defs(t) {
  const tr = t.trim || ['#fff', '#ccc', '#777'];
  return `<defs>
    <linearGradient id="face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.face[0]}"/><stop offset="1" stop-color="${t.face[1]}"/></linearGradient>
    <linearGradient id="side" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.side[0]}"/><stop offset="1" stop-color="${t.side[1]}"/></linearGradient>
    <linearGradient id="inner" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${t.inner[0]}"/><stop offset="1" stop-color="${t.inner[1]}"/></linearGradient>
    <linearGradient id="lid" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="${t.side[1]}"/><stop offset="1" stop-color="${t.side[0]}"/></linearGradient>
    <linearGradient id="trim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${tr[0]}"/><stop offset=".5" stop-color="${tr[1]}"/><stop offset="1" stop-color="${tr[2]}"/></linearGradient>
    <linearGradient id="trimH" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${tr[2]}"/><stop offset=".4" stop-color="${tr[0]}"/><stop offset="1" stop-color="${tr[1]}"/></linearGradient>
    <radialGradient id="glow" cx="260" cy="250" r="190" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${t.glow}" stop-opacity="${t.glowA}"/><stop offset=".55" stop-color="${t.glow}" stop-opacity="${t.glowA * 0.3}"/><stop offset="1" stop-color="${t.glow}" stop-opacity="0"/></radialGradient>
    <radialGradient id="shadow"><stop offset="0" stop-color="#000" stop-opacity=".5"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <pattern id="foam" width="14" height="14" patternUnits="userSpaceOnUse"><rect width="14" height="14" fill="#23252c"/><circle cx="7" cy="7" r="4.6" fill="#33363f"/><circle cx="6" cy="6" r="2" fill="#40444e"/></pattern>
    <pattern id="diamondplate" width="22" height="22" patternUnits="userSpaceOnUse"><path d="M4,14 l8,-8 M14,20 l6,-6" stroke="#fff" stroke-opacity=".35" stroke-width="3" stroke-linecap="round"/><path d="M5,15 l8,-8 M15,21 l6,-6" stroke="#000" stroke-opacity=".18" stroke-width="2" stroke-linecap="round"/></pattern>
    <filter id="mshadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#000" flood-opacity=".45"/></filter>
    <filter id="blur6" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>
    <filter id="blur14" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="14"/></filter>
    <clipPath id="frontClip"><path d="${FRONT}"/></clipPath>
    <clipPath id="sideClip"><polygon points="${P(SIDE)}"/></clipPath>
    <clipPath id="lidClip"><polygon points="${P(LID)}"/></clipPath>
  </defs>`;
}

function lid(t) {
  const [a, b, c, d] = LID;
  if (t.kind === 'cardboard') {
    // Back flap up, side flaps folded outwards.
    const backFlap = [BL, BR, [BR[0] + 10, BR[1] - 92], [BL[0] + 4, BL[1] - 96]];
    const leftFlap = [FL, BL, [BL[0] - 74, BL[1] + 6], [FL[0] - 62, FL[1] + 26]];
    const rightFlap = [FR, BR, [BR[0] + 44, BR[1] + 34], [FR[0] + 30, FR[1] + 58]];
    return `<polygon points="${P(backFlap)}" fill="url(#lid)" stroke="#5e3f1c" stroke-width="3" stroke-linejoin="round"/>
      <path d="M${BL[0] + 30},${BL[1] - 40} h60 M${BL[0] + 150},${BL[1] - 62} h80" stroke="#5e3f1c" stroke-width="2" opacity=".35"/>
      <polygon points="${P(leftFlap)}" fill="${t.face[1]}" stroke="#5e3f1c" stroke-width="3" stroke-linejoin="round"/>`
      + `<polygon points="${P(rightFlap)}" fill="${t.side[0]}" stroke="#5e3f1c" stroke-width="3" stroke-linejoin="round" data-front="1"/>`;
  }
  if (t.kind === 'crate') {
    let planks = '';
    for (let k = 0; k < 4; k += 1) {
      const p0 = lerp(a, d, k / 4), p1 = lerp(b, c, k / 4), p2 = lerp(b, c, (k + 1) / 4), p3 = lerp(a, d, (k + 1) / 4);
      planks += `<polygon points="${P([p0, p1, p2, p3])}" fill="${k % 2 ? t.side[0] : t.face[1]}" stroke="#4a2c10" stroke-width="2.5"/>`;
    }
    return `<g>${planks}<polygon points="${P(LID)}" fill="none" stroke="#3a220b" stroke-width="4" stroke-linejoin="round"/></g>`;
  }
  // Hard case: shell rim + foam insert.
  const inset = [lerp(a, c, 0.06), lerp(b, d, 0.06), lerp(c, a, 0.08), lerp(d, b, 0.08)];
  return `<polygon points="${P(LID)}" fill="url(#lid)" stroke="#07070a" stroke-width="4" stroke-linejoin="round"/>
    <polygon points="${P([c, d, [d[0] + 4, d[1] - 10], [c[0] + 4, c[1] - 10]])}" fill="${t.side[0]}" stroke="#07070a" stroke-width="3" stroke-linejoin="round"/>
    <polygon points="${P(inset)}" fill="url(#foam)" stroke="#0b0b0e" stroke-width="2"/>
    <polygon points="${P(inset)}" fill="${t.glow}" opacity="${t.glowA * 0.25}"/>
    ${[0.18, 0.82].map((k) => { const h = lerp(a, b, k); return `<rect x="${h[0] - 14}" y="${h[1] - 7}" width="28" height="12" rx="3" fill="url(#trim)" stroke="#07070a" stroke-width="2"/>`; }).join('')}`;
}

function interior(t) {
  const leftWall = [FL, BL, [BL[0], FY0]];
  return `<polygon points="${P(OPENING)}" fill="url(#inner)"/>
    <polygon points="${P(leftWall)}" fill="#000" opacity=".35"/>
    <ellipse cx="258" cy="262" rx="150" ry="40" fill="${t.glow}" opacity="${t.glowA * 0.9}" filter="url(#blur14)"/>`;
}

function wallsKind(t, R) {
  const front = `<path d="${FRONT}" fill="url(#face)"/>`;
  const side = `<polygon points="${P(SIDE)}" fill="url(#side)"/>`;
  let fx = '', sx = '';

  if (t.kind === 'cardboard') {
    fx += `<rect x="${FX0}" y="${FY0}" width="${FX1 - FX0}" height="${FY1 - FY0}" fill="url(#shine)" opacity=".5"/>`;
    // Packing tape down the middle and a torn corner.
    fx += `<rect x="198" y="${FY0}" width="44" height="${FY1 - FY0}" fill="#e8d7a8" opacity=".55"/><path d="M198,${FY0} v${FY1 - FY0} M242,${FY0} v${FY1 - FY0}" stroke="#fff" stroke-opacity=".35" stroke-width="1.5"/>`;
    fx += `<path d="M198,420 l10,6 l8,-5 l9,7 l8,-6 l9,5 v25 h-44 Z" fill="${t.face[1]}"/>`;
    // Marker lettering and warnings.
    fx += `<text x="120" y="366" font-family="Chalkboard SE, Chalkduster, Comic Sans MS" font-weight="700" font-size="52" fill="#2a1a0c" transform="rotate(-7 120 366)">БОМЖ</text>`;
    fx += `<text x="92" y="428" font-family="Chalkboard SE, Comic Sans MS" font-size="18" fill="#2a1a0c" opacity=".75" transform="rotate(-3 92 428)">не кантовать</text>`;
    fx += `<g transform="translate(300 360)" stroke="#2a1a0c" stroke-width="3" fill="none" opacity=".75" stroke-linecap="round"><path d="M0,40 v-26 M-8,20 l8,-10 l8,10"/><path d="M26,40 v-26 M18,20 l8,-10 l8,10"/><rect x="-14" y="-4" width="60" height="54" rx="4" stroke-width="2"/></g>`;
    fx += `<ellipse cx="160" cy="316" rx="22" ry="9" fill="#6b4520" opacity=".25"/><ellipse cx="330" cy="300" rx="18" ry="8" fill="#6b4520" opacity=".22"/>`;
    sx += `<rect x="${FX1}" y="${FY0 - 60}" width="${DX}" height="${FY1 - FY0 + 60}" fill="#000" opacity=".08"/>`;
    return { front, side, fx, sx, rim: '#e3b877' };
  }

  if (t.kind === 'crate') {
    for (let k = 1; k < 4; k += 1) {
      const y = FY0 + ((FY1 - FY0) * k) / 4;
      fx += `<path d="M${FX0},${y} H${FX1}" stroke="#4a2c10" stroke-width="3"/><path d="M${FX0},${y + 2.5} H${FX1}" stroke="#e8b27a" stroke-width="1.5" opacity=".35"/>`;
    }
    for (let i = 0; i < 26; i += 1) {
      const x = FX0 + R() * (FX1 - FX0 - 40), y = FY0 + 8 + R() * (FY1 - FY0 - 16), w = 16 + R() * 44;
      fx += `<path d="M${x.toFixed(1)},${y.toFixed(1)} q${w / 2},${(-3 + R() * 6).toFixed(1)} ${w.toFixed(1)},0" stroke="#5a3514" stroke-width="1.6" fill="none" opacity=".45"/>`;
    }
    // Frame boards + diagonal brace.
    fx += `<path d="M${FX0 + 12},${FY0 + 12} L${FX1 - 12},${FY1 - 12}" stroke="#7a4a20" stroke-width="22"/><path d="M${FX0 + 12},${FY0 + 12} L${FX1 - 12},${FY1 - 12}" stroke="#b27a42" stroke-width="16"/>`;
    fx += `<rect x="${FX0}" y="${FY0}" width="${FX1 - FX0}" height="${FY1 - FY0}" fill="none" stroke="#a36c36" stroke-width="22"/><rect x="${FX0 + 11}" y="${FY0 + 11}" width="${FX1 - FX0 - 22}" height="${FY1 - FY0 - 22}" fill="none" stroke="#4a2c10" stroke-width="2.5"/>`;
    for (const [x, y] of [[FX0 + 11, FY0 + 11], [FX1 - 11, FY0 + 11], [FX0 + 11, FY1 - 11], [FX1 - 11, FY1 - 11]]) fx += `<circle cx="${x}" cy="${y}" r="3.5" fill="#3a3a40"/><circle cx="${x - 1}" cy="${y - 1}" r="1.3" fill="#aaa"/>`;
    // Stencil.
    fx += `<rect x="126" y="340" width="188" height="46" fill="#000" opacity="0"/><text x="218" y="382" text-anchor="middle" font-family="DIN Condensed, Impact" font-weight="700" font-size="46" letter-spacing="3" fill="#2a1606" opacity=".78">${t.label}</text>`;
    for (let k = 1; k < 4; k += 1) {
      const p0 = lerp(FR, [FX1, FY1], k / 4), p1 = lerp(BR, [FX1 + DX, FY1 + DY], k / 4);
      sx += `<path d="M${P([p0])} L${P([p1])}" stroke="#3a220b" stroke-width="3"/>`;
    }
    return { front, side, fx, sx, rim: '#d9a066' };
  }

  // Hard case.
  const tr = t.trim;
  if (t.plate) fx += `<rect x="${FX0}" y="${FY0}" width="${FX1 - FX0}" height="${FY1 - FY0}" fill="url(#diamondplate)" opacity=".9"/>`;
  if (t.ribs) for (let k = 0; k < 5; k += 1) { const y = 318 + k * 22; fx += `<path d="M${FX0 + 16},${y} H${FX1 - 16}" stroke="#000" stroke-opacity=".22" stroke-width="5" stroke-linecap="round"/><path d="M${FX0 + 16},${y - 3} H${FX1 - 16}" stroke="#fff" stroke-opacity=".18" stroke-width="2" stroke-linecap="round"/>`; }
  if (t.hazard) {
    let st = '';
    for (let x = FX0 - 40; x < FX1 + 40; x += 28) st += `<path d="M${x},${FY1} l28,-28 h14 l-28,28 Z" fill="#141a06"/>`;
    fx += `<rect x="${FX0}" y="${FY1 - 28}" width="${FX1 - FX0}" height="28" fill="#e5e23a"/>${st}`;
    fx += `<g transform="translate(110 360)" fill="#c9e04a" opacity=".9"><circle r="7"/>${[0, 120, 240].map((a) => `<circle cx="${(Math.cos((a - 90) * Math.PI / 180) * 17).toFixed(1)}" cy="${(Math.sin((a - 90) * Math.PI / 180) * 17).toFixed(1)}" r="12" fill="none" stroke="#c9e04a" stroke-width="5"/>`).join('')}</g>`;
  }
  if (t.ice) {
    for (let i = 0; i < 18; i += 1) {
      const x = FX0 + R() * (FX1 - FX0), y = FY0 + R() * (FY1 - FY0), w = 14 + R() * 36, a = R() * Math.PI;
      fx += `<path d="M${x.toFixed(1)},${y.toFixed(1)} l${(Math.cos(a) * w).toFixed(1)},${(Math.sin(a) * w).toFixed(1)}" stroke="#fff" stroke-width="${(1 + R() * 1.8).toFixed(1)}" opacity="${(0.25 + R() * 0.35).toFixed(2)}"/>`;
    }
    fx += `<polygon points="${FX0},${FY1} ${FX0 + 120},${FY0} ${FX0 + 170},${FY0} ${FX0 + 60},${FY1}" fill="#fff" opacity=".13"/>`;
  }
  if (t.hearts) {
    const heart = (x, y, s, o) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0,6 C-8,-4 -20,4 -12,14 L0,26 L12,14 C20,4 8,-4 0,6 Z" fill="#fff" opacity="${o}"/>`;
    for (let i = 0; i < 12; i += 1) fx += heart(FX0 + 20 + R() * (FX1 - FX0 - 40), FY0 + 20 + R() * (FY1 - FY0 - 50), 0.5 + R() * 0.7, (0.12 + R() * 0.16).toFixed(2));
  }
  if (t.cracks) {
    let d = '';
    for (let i = 0; i < 7; i += 1) {
      let x = FX0 + 20 + R() * (FX1 - FX0 - 40), y = FY0 + 10 + R() * (FY1 - FY0 - 20);
      d += `M${x.toFixed(1)},${y.toFixed(1)}`;
      for (let k = 0; k < 5; k += 1) { x += -18 + R() * 36; y += -14 + R() * 28; d += ` L${x.toFixed(1)},${y.toFixed(1)}`; }
    }
    fx += `<path d="${d}" stroke="#ff6a1a" stroke-width="6" fill="none" filter="url(#blur6)" opacity=".9"/><path d="${d}" stroke="#ffd08a" stroke-width="2" fill="none" stroke-linejoin="round"/>`;
  }
  if (t.monogram) {
    const mark = (x, y) => `<g transform="translate(${x} ${y})" fill="none" stroke="${tr[1]}" stroke-width="2" opacity=".45"><path d="M0,-8 L8,0 L0,8 L-8,0 Z"/><circle r="2.4" fill="${tr[1]}" stroke="none"/></g>`;
    for (let y = FY0 + 22; y < FY1; y += 32) for (let x = FX0 + 20 + ((y / 32) % 2) * 16; x < FX1; x += 32) fx += mark(x, y);
  }
  if (t.gloss) fx += `<polygon points="${FX0},${FY1} ${FX0 + 90},${FY0} ${FX0 + 150},${FY0} ${FX0 + 60},${FY1}" fill="#fff" opacity=".06"/><path d="M${FX0 + 8},${FY0 + 18} H${FX1 - 8}" stroke="#fff" stroke-opacity=".15" stroke-width="2"/>`;

  // Rubber band at the bottom, latches, corner guards, label plate.
  fx += `<rect x="${FX0}" y="${FY1 - 16}" width="${FX1 - FX0}" height="16" fill="#000" opacity=".28"/>`;
  sx += `<polygon points="${P([[FX1, FY1 - 16], [FX1 + DX, FY1 + DY - 16], [FX1 + DX, FY1 + DY], [FX1, FY1]])}" fill="#000" opacity=".3"/>`;
  for (let k = 1; k < 3; k += 1) {
    const p0 = lerp(FR, BR, k / 3), p1 = [p0[0], p0[1] + (FY1 - FY0) - 20];
    sx += `<path d="M${P([p0])} L${P([p1])}" stroke="#000" stroke-opacity=".25" stroke-width="4"/>`;
  }
  const latch = (x) => `<g transform="translate(${x} ${FY0 + 4})"><rect x="-19" y="0" width="38" height="44" rx="6" fill="url(#trim)" stroke="#07070a" stroke-width="2.5"/><rect x="-12" y="8" width="24" height="18" rx="3" fill="#000" opacity=".25"/><rect x="-12" y="7" width="24" height="3" rx="1.5" fill="#fff" opacity=".7"/><circle cx="0" cy="35" r="3" fill="#07070a" opacity=".6"/></g>`;
  fx += latch(FX0 + 62) + latch(FX1 - 62);
  const corner = (x, y, sxs, sys) => `<path transform="translate(${x} ${y}) scale(${sxs} ${sys})" d="M0,0 H34 L24,10 H10 V24 L0,34 Z" fill="url(#trim)" stroke="#07070a" stroke-width="2.5" stroke-linejoin="round"/>`;
  fx += corner(FX0, FY1, 1, -1) + corner(FX1, FY1, -1, -1);
  if (t.label) {
    const fs2 = t.label.length > 5 ? 24 : 30;
    const w = Math.max(150, t.label.length * fs2 * 0.86 + 34);
    fx += `<g transform="translate(218 364)"><rect x="${-w / 2}" y="-24" width="${w}" height="48" rx="9" fill="url(#trim)" stroke="#07070a" stroke-width="3"/><rect x="${-w / 2 + 5}" y="-19" width="${w - 10}" height="38" rx="6" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="1.5"/>
      <text x="0" y="12" text-anchor="middle" font-family="Arial Black, Impact" font-size="${fs2}" letter-spacing="2" fill="${t.labelInk}" ${t.labelInk === '#fff' ? 'stroke="#a42a5b" stroke-width=".8"' : ''}>${t.label}</text></g>`;
  }
  return { front, side, fx, sx, rim: tr[1] };
}

function svg(t, imgs, idx) {
  const R = rng(4242 + idx * 131);
  const w = wallsKind(t, R);
  const lidSvg = lid(t);
  // The cardboard right flap sits in front of the box.
  const frontFlap = (lidSvg.match(/<polygon [^>]*data-front="1"\/>/) || [''])[0];
  const lidBack = lidSvg.replace(frontFlap, '');
  const icicles = t.ice ? Array.from({ length: 11 }, (_, i) => {
    const x = FX0 + 14 + i * 27 + R() * 8, h = 12 + R() * 22;
    return `<path d="M${x.toFixed(1)},${FY0 + 2} l7,0 l-3.5,${h.toFixed(1)} Z" fill="#eaffff" opacity=".9"/>`;
  }).join('') : '';
  const embers = t.cracks ? Array.from({ length: 16 }, () => `<circle cx="${(90 + R() * 340).toFixed(1)}" cy="${(40 + R() * 220).toFixed(1)}" r="${(1.5 + R() * 2.5).toFixed(1)}" fill="#ffb347" opacity="${(0.5 + R() * 0.5).toFixed(2)}"/>`).join('') : '';
  const glints = false ? Array.from({ length: 6 }, () => {
    const x = 90 + R() * 340, y = 50 + R() * 190, r = 5 + R() * 7;
    return `<path d="M${x},${y - r} L${x + r * 0.22},${y} L${x},${y + r} L${x - r * 0.22},${y} Z M${x - r},${y} L${x},${y + r * 0.22} L${x + r},${y} L${x},${y - r * 0.22} Z" fill="#fff" opacity=".8"/>`;
  }).join('') : '';
  const rimFront = [[FX0, FY0], [FX1, FY0], [FX1 + 5, FY0 - 4], [FX0 + 5, FY0 - 4]];
  const rimSide = [[FX1, FY0], [FX1 + DX, FY0 + DY], [FX1 + DX - 1, FY0 + DY - 5], [FX1 + 5, FY0 - 4]];
  const outline = `<path d="M${FX0},${FY1 - 10} V${FY0} L${BL[0]},${BL[1]} L${BR[0]},${BR[1]} V${FY1 + DY} L${FX1},${FY1} H${FX0 + 10} Q${FX0},${FY1} ${FX0},${FY1 - 10} Z" fill="none" stroke="#07070a" stroke-width="10" stroke-linejoin="round"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  ${defs(t)}
  <circle cx="260" cy="250" r="190" fill="url(#glow)"/>
  <ellipse cx="262" cy="452" rx="220" ry="30" fill="url(#shadow)"/>
  ${outline}
  ${lidBack}
  ${interior(t)}
  ${modelsSvg(imgs)}
  ${w.side}<g clip-path="url(#sideClip)">${w.sx}</g>
  ${w.front}<g clip-path="url(#frontClip)">${w.fx}</g>
  <polygon points="${P(rimFront)}" fill="${w.rim}" stroke="#07070a" stroke-width="2" stroke-linejoin="round"/>
  <polygon points="${P(rimSide)}" fill="${w.rim}" stroke="#07070a" stroke-width="2" stroke-linejoin="round" opacity=".85"/>
  <path d="M${FX1},${FY0} V${FY1}" stroke="#fff" stroke-opacity=".18" stroke-width="2"/>
  ${icicles}
  ${frontFlap}
  ${embers}${glints}
</svg>`;
}

(async () => {
  for (const [i, t] of THEMES.entries()) {
    const imgs = await Promise.all(t.models.map(modelData));
    const png = new Resvg(svg(t, imgs, i), { fitTo: { mode: 'width', value: 512 }, font: { loadSystemFonts: true } }).render().asPng();
    fs.writeFileSync(path.join(OUT, `${t.file}.png`), png);
    console.log(`${t.file}.png  ${t.name}`);
  }
})();
