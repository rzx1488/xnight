'use strict';

/**
 * «Gift Bonanza» — a 6×5 tumbling slot whose symbols are Telegram gifts.
 *
 * Pure game maths, no state: every function takes the random source, so the
 * server plays with a CSPRNG and tools/sim-slots.js with a fast one.
 *
 *   - Pays anywhere: 8 or more of one gift anywhere on the screen pay.
 *   - Tumble: winning gifts burst, the rest fall down, new ones drop in, and
 *     the screen is paid again until nothing more wins.
 *   - Scatter (Astral Shard): 4+ pay and start 10 free spins; 3+ in free spins
 *     add 5 more.
 *   - Multiplier orbs (free spins only) stay on the screen through the
 *     tumbles; when the tumble sequence won, the orbs are added up and the
 *     sequence's win is multiplied by the sum.
 *   - Ante («двойной шанс»): the bet costs ×1.25 and scatters land twice as
 *     often. Bonus buy: 100 bets for a spin with 4–6 scatters.
 *
 * Every amount here is in bets (1 = the base bet). The paytable passed in is
 * already scaled to the configured RTP; see lib/casino.js.
 *
 * Grid cells are numbered column by column: index = col * ROWS + row, row 0 at
 * the top. A cell holds a symbol key, or 'x<N>' for a multiplier orb of ×N.
 */

const COLS = 6;
const ROWS = 5;
const CELLS = COLS * ROWS;

const MIN_MATCH = 8;
const FREE_SPINS = 10;
const RETRIGGER_SCATTERS = 3;
const RETRIGGER_SPINS = 5;
const MAX_FREE_SPINS = 100;
const MAX_WIN = 5000; // bets, per round (base spin + its free spins)
const BUY_COST = 100;
const ANTE_COST = 1.25;
const ANTE_SCATTER = 1.2;

// Gifts from api.changes.tg, best first. `pays` = [8–9, 10–11, 12+] in bets
// before RTP scaling; `w` = weight on the reels.
const SYMBOLS = [
  { key: 'pepe', gift: 'Plush Pepe', name: 'Plush Pepe', color: '#3fbf5f', pays: [30, 75, 150], w: 22 },
  { key: 'heart', gift: 'Heart Locket', name: 'Heart Locket', color: '#ff4f9a', pays: [7.5, 30, 75], w: 30 },
  { key: 'cap', gift: 'Durov\'s Cap', name: 'Durov\'s Cap', color: '#5b8cff', pays: [6, 15, 45], w: 36 },
  { key: 'peach', gift: 'Precious Peach', name: 'Precious Peach', color: '#ff9a62', pays: [4.5, 6, 36], w: 42 },
  { key: 'potion', gift: 'Magic Potion', name: 'Magic Potion', color: '#a36bff', pays: [3, 4.5, 30], w: 48 },
  { key: 'ring', gift: 'Signet Ring', name: 'Signet Ring', color: '#f5c542', pays: [2.4, 3.6, 24], w: 54 },
  { key: 'bear', gift: 'Toy Bear', name: 'Toy Bear', color: '#c98a52', pays: [1.5, 3, 15], w: 60 },
  { key: 'cake', gift: 'Homemade Cake', name: 'Homemade Cake', color: '#ff7eb6', pays: [1.2, 2.7, 12], w: 66 },
  { key: 'lolpop', gift: 'Lol Pop', name: 'Lol Pop', color: '#ff5a5a', pays: [0.75, 2.25, 6], w: 72 },
];
const SCATTER = { key: 'scatter', gift: 'Astral Shard', name: 'Astral Shard', color: '#9fe8ff', w: 8.07 };
// Scatter pays by count on the final screen: 4, 5, 6+.
const SCATTER_PAYS = { 4: 3, 5: 5, 6: 100 };

// Multiplier orbs in free spins: chance per dropped cell, then value weights.
const MULT_CHANCE = 0.09;
const MULTS = [
  [2, 120], [3, 110], [4, 100], [5, 90], [6, 80], [8, 70], [10, 60],
  [12, 45], [15, 35], [20, 25], [25, 18], [50, 8], [100, 3],
];
const MULT_TOTAL = MULTS.reduce((s, m) => s + m[1], 0);

// Scatters a bought bonus starts with.
const BUY_SCATTERS = [[4, 86], [5, 12], [6, 2]];

const PAY_KEYS = SYMBOLS.map((s) => s.key);

function weightTable(scatterFactor) {
  const list = SYMBOLS.map((s) => [s.key, s.w]);
  if (scatterFactor > 0) list.push([SCATTER.key, SCATTER.w * scatterFactor]);
  const total = list.reduce((s, x) => s + x[1], 0);
  return { list, total };
}

const TABLES = {
  normal: weightTable(1),
  ante: weightTable(ANTE_SCATTER),
  noScatter: weightTable(0),
};

function pickWeighted(rng, list, total) {
  let r = rng() * total;
  for (const [v, w] of list) {
    r -= w;
    if (r < 0) return v;
  }
  return list[list.length - 1][0];
}

/** One new cell. `free` adds the multiplier orbs. */
function drawCell(rng, table, free) {
  if (free && rng() < MULT_CHANCE) return `x${pickWeighted(rng, MULTS, MULT_TOTAL)}`;
  return pickWeighted(rng, table.list, table.total);
}

const isMult = (cell) => cell.charCodeAt(0) === 120; // 'x'
const multValue = (cell) => Number(cell.slice(1));

function payFor(pays, count) {
  if (count >= 12) return pays[2];
  if (count >= 10) return pays[1];
  return pays[0];
}

/** Pays of one screen: [{ sym, count, pay }] plus the cells that burst. */
function evaluate(grid, paytable) {
  const counts = {};
  for (const cell of grid) counts[cell] = (counts[cell] || 0) + 1;
  const wins = [];
  const burst = new Set();
  for (const key of PAY_KEYS) {
    const n = counts[key] || 0;
    if (n < MIN_MATCH) continue;
    wins.push({ sym: key, count: n, pay: payFor(paytable[key], n) });
    grid.forEach((cell, i) => { if (cell === key) burst.add(i); });
  }
  return { wins, burst };
}

/**
 * Removes the burst cells; survivors fall to the bottom of their column and
 * new cells drop in on top. Returns the new cells per column, top first.
 */
function tumble(rng, grid, burst, table, free) {
  const drops = [];
  for (let c = 0; c < COLS; c += 1) {
    const col = [];
    for (let r = 0; r < ROWS; r += 1) {
      const i = c * ROWS + r;
      if (!burst.has(i)) col.push(grid[i]);
    }
    const fresh = [];
    while (fresh.length + col.length < ROWS) fresh.push(drawCell(rng, table, free));
    const next = fresh.concat(col);
    for (let r = 0; r < ROWS; r += 1) grid[c * ROWS + r] = next[r];
    drops.push(fresh);
  }
  return drops;
}

/**
 * Plays one spin from a fresh screen through all its tumbles.
 *
 * Returns { grid, steps: [{ wins, burst, drops, win }], scatters, scatterWin,
 * mults, multSum, lineWin, win } where `grid` is the first screen and each
 * step bursts cells of the screen before it.
 */
function playSpin(rng, { paytable, scatterPays, table, free = false, forceScatters = 0 }) {
  const grid = [];
  if (forceScatters) {
    for (let i = 0; i < CELLS; i += 1) grid.push(drawCell(rng, TABLES.noScatter, free));
    const spots = new Set();
    while (spots.size < forceScatters) spots.add(Math.floor(rng() * CELLS));
    for (const i of spots) grid[i] = SCATTER.key;
  } else {
    for (let i = 0; i < CELLS; i += 1) grid.push(drawCell(rng, table, free));
  }
  const first = grid.slice();
  const steps = [];
  let lineWin = 0;
  for (let guard = 0; guard < 60; guard += 1) {
    const { wins, burst } = evaluate(grid, paytable);
    if (!wins.length) break;
    const win = wins.reduce((s, w) => s + w.pay, 0);
    lineWin += win;
    const drops = tumble(rng, grid, burst, table, free);
    steps.push({ wins, burst: [...burst].sort((a, b) => a - b), drops, win });
  }
  let scatters = 0;
  const mults = [];
  grid.forEach((cell, i) => {
    if (cell === SCATTER.key) scatters += 1;
    else if (isMult(cell)) mults.push({ i, v: multValue(cell) });
  });
  const multSum = free && lineWin > 0 ? mults.reduce((s, m) => s + m.v, 0) : 0;
  const scatterWin = scatters >= 4 ? scatterPays[Math.min(6, scatters)] : 0;
  const win = lineWin * (multSum > 0 ? multSum : 1) + scatterWin;
  return { grid: first, steps, scatters, scatterWin, mults, multSum, lineWin, win };
}

/** Scales the base paytable by `k` (RTP / the RTP it was drawn for). */
function scaledPays(k) {
  const paytable = {};
  for (const s of SYMBOLS) paytable[s.key] = s.pays.map((p) => Math.floor(p * k * 100) / 100);
  const scatterPays = {};
  for (const [n, p] of Object.entries(SCATTER_PAYS)) scatterPays[n] = Math.floor(p * k * 100) / 100;
  return { paytable, scatterPays };
}

/**
 * A whole round: one paid spin (normal, ante or bought) and the free spins it
 * starts. `mode` is 'normal', 'ante' or 'buy'. Everything is in bets.
 */
function playRound(rng, { mode = 'normal', k = 1 } = {}) {
  const { paytable, scatterPays } = scaledPays(k);
  const table = mode === 'ante' ? TABLES.ante : TABLES.normal;
  const forceScatters = mode === 'buy' ? pickWeighted(rng, BUY_SCATTERS, 100) : 0;
  const base = playSpin(rng, { paytable, scatterPays, table, forceScatters });
  let total = Math.min(MAX_WIN, base.win);
  let capped = base.win >= MAX_WIN;

  let free = null;
  if (base.scatters >= 4 && !capped) {
    free = { awarded: FREE_SPINS, spins: [], win: 0 };
    let left = FREE_SPINS;
    while (left > 0 && free.spins.length < MAX_FREE_SPINS) {
      left -= 1;
      const s = playSpin(rng, { paytable, scatterPays, table: TABLES.normal, free: true });
      if (s.scatters >= RETRIGGER_SCATTERS && free.awarded + RETRIGGER_SPINS <= MAX_FREE_SPINS) {
        s.retrigger = RETRIGGER_SPINS;
        free.awarded += RETRIGGER_SPINS;
        left += RETRIGGER_SPINS;
      }
      free.spins.push(s);
      free.win += s.win;
      if (total + free.win >= MAX_WIN) {
        free.win = MAX_WIN - total;
        capped = true;
        break;
      }
    }
    total += free.win;
  }
  return { mode, base, free, win: total, capped };
}

/** What the player page needs to draw the game. */
function describe(k) {
  const { paytable, scatterPays } = scaledPays(k);
  return {
    cols: COLS,
    rows: ROWS,
    minMatch: MIN_MATCH,
    freeSpins: FREE_SPINS,
    retrigger: { scatters: RETRIGGER_SCATTERS, spins: RETRIGGER_SPINS },
    buyCost: BUY_COST,
    anteCost: ANTE_COST,
    maxWin: MAX_WIN,
    symbols: SYMBOLS.map((s) => ({ key: s.key, gift: s.gift, name: s.name, color: s.color, pays: paytable[s.key] })),
    scatter: { key: SCATTER.key, gift: SCATTER.gift, name: SCATTER.name, color: SCATTER.color, pays: scatterPays },
    mults: MULTS.map((m) => m[0]),
  };
}

module.exports = {
  COLS,
  ROWS,
  CELLS,
  BUY_COST,
  ANTE_COST,
  MAX_WIN,
  SYMBOLS,
  SCATTER,
  playSpin,
  playRound,
  scaledPays,
  describe,
};
