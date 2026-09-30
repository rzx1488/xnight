'use strict';

/**
 * Shared Crash: one round for everybody.
 *
 *   betting  BET_MS to place a stake (gifts) and an optional auto cash-out
 *   flying   the multiplier grows as e^(k·t) from the server clock
 *   crashed  the crash point is revealed for SHOW_MS, then a new round starts
 *
 * The crash point is drawn when the round is created and committed to up
 * front: players see sha256(point:salt) during the round and the salt after
 * it, so anyone can check the point was not changed mid-flight.
 *
 * A server tick settles auto cash-outs and the crash itself; a manual
 * cash-out is judged by the server clock when it arrives. Settlements for one
 * player run under that player's casino lock, like every other casino action.
 *
 * The round lives in `doc.casino.crashRound`. If the server stops while a
 * round has open bets, the stakes are returned from the bank on the next start.
 */

const crypto = require('crypto');

const db = require('./db');
const helpers = require('./helpers');
const log = require('./log');
const casino = require('./casino');

const BET_MS = 8000;
const SHOW_MS = 3500;
const TICK_MS = 100;
const K = 0.00012;
const MAX_POINT = 1000;
const HISTORY = 20;

const multAt = (ms) => Math.floor(Math.exp(K * Math.max(0, ms)) * 100) / 100;
const msFor = (m) => Math.log(m) / K;

function store() {
  const c = casino.state();
  if (!c.crashHistory) c.crashHistory = [];
  return c;
}

function drawPoint() {
  const r = crypto.randomInt(0, 2 ** 48 - 1) / 2 ** 48;
  return Math.min(MAX_POINT, Math.max(1, Math.floor((casino.rtpFor('crash') * 100) / (1 - r)) / 100));
}

function newRound(prevN) {
  const now = Date.now();
  const point = drawPoint();
  const salt = crypto.randomBytes(16).toString('hex');
  return {
    id: `cr_${now.toString(36)}${crypto.randomBytes(3).toString('hex')}`,
    n: (prevN || 0) + 1,
    phase: 'betting',
    createdAt: now,
    flyAt: now + BET_MS,
    crashAt: null,
    point,
    salt,
    hash: crypto.createHash('sha256').update(`${point}:${salt}`).digest('hex'),
    bets: [],
  };
}

function round() {
  const c = store();
  if (!c.crashRound) {
    c.crashRound = newRound(0);
    db.save();
  }
  return c.crashRound;
}

/**
 * Tells every open casino page that the round changed (a bet, a cash-out, the
 * start, the crash, a new round), so pages fetch the round once instead of
 * polling several times a second. Required lazily: websocket needs helpers.
 */
function announce(kind) {
  try {
    const r = store().crashRound;
    require('./websocket').broadcast({ type: 'casino_crash', kind, id: r ? r.id : null, phase: r ? r.phase : null });
  } catch (e) { /* no sockets (tests) */ }
}

function userByKey(key) {
  return db.get().users.find((u) => casino.userKey(u) === key) || null;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

function betView(b) {
  return {
    login: b.login,
    name: b.name,
    avatar: b.avatar,
    bet: b.bet,
    gifts: b.stake && b.stake.gifts ? b.stake.gifts.length : 0,
    top: b.stake && b.stake.gifts ? b.stake.gifts.slice().sort((x, y) => y.price - x.price)[0] : null,
    status: b.status,
    cashedAt: b.cashedAt || null,
    paid: b.paid || 0,
  };
}

function view(user) {
  const r = round();
  const now = Date.now();
  const flying = r.phase === 'flying';
  const out = {
    id: r.id,
    n: r.n,
    phase: r.phase,
    now,
    flyAt: r.flyAt,
    crashAt: r.crashAt,
    nextAt: r.phase === 'crashed' ? r.crashAt + SHOW_MS : null,
    k: K,
    mult: flying ? Math.min(multAt(now - r.flyAt), r.point) : r.phase === 'crashed' ? r.point : 1,
    hash: r.hash,
    bets: r.bets.map(betView).sort((a, b) => b.bet - a.bet),
    history: store().crashHistory.slice(-HISTORY).reverse(),
  };
  if (r.phase === 'crashed') {
    out.point = r.point;
    out.salt = r.salt;
  }
  if (user) {
    const mine = r.bets.find((b) => b.key === casino.userKey(user));
    out.me = mine ? { ...betView(mine), auto: mine.auto, result: mine.result || null } : null;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Bets
// ---------------------------------------------------------------------------

function placeBet(user, body) {
  const r = round();
  if (r.phase !== 'betting' || Date.now() >= r.flyAt) throw new casino.CasinoError('Ставки на этот раунд закрыты — дождитесь следующего');
  const key = casino.userKey(user);
  if (r.bets.some((b) => b.key === key)) throw new casino.CasinoError('Вы уже сделали ставку в этом раунде');

  const auto = Number(body && body.auto);
  const picked = casino.pickStake(user, body);
  const taken = casino.consumeStake(user, picked);
  r.bets.push({
    key,
    login: helpers.normHandle(user.login),
    name: user.name || user.login,
    avatar: user.avatarImg || null,
    bet: taken.bet,
    stake: taken.stake,
    escrowGifts: picked.picked,
    auto: Number.isFinite(auto) && auto >= 1.01 ? casino.floor2(auto) : null,
    status: 'active',
    at: Date.now(),
  });
  db.save();
  announce('bet');
  return view(user);
}

/** Takes a bet back while bets are still open: the stake returns from the bank. */
function cancelBet(user) {
  const r = round();
  if (r.phase !== 'betting' || Date.now() >= r.flyAt) throw new casino.CasinoError('Раунд уже начался');
  const key = casino.userKey(user);
  const i = r.bets.findIndex((b) => b.key === key);
  if (i === -1) throw new casino.CasinoError('Ставки нет');
  const [b] = r.bets.splice(i, 1);
  refundStake(user, b);
  db.save();
  announce('cancel');
  return view(user);
}

function refundStake(user, b) {
  const gifts = Array.isArray(b.escrowGifts) ? b.escrowGifts : [];
  casino.returnStake(user, { picked: gifts });
  delete b.escrowGifts;
  return gifts.length;
}

async function settleWin(r, b, at) {
  const user = userByKey(b.key);
  if (!user) {
    b.status = 'lost';
    delete b.escrowGifts;
    return;
  }
  const result = await casino.payout(user, b.bet * at, 'crash');
  b.status = 'won';
  delete b.escrowGifts;
  b.cashedAt = at;
  b.paid = result.paid;
  b.result = { gifts: result.gifts, paid: result.paid, value: result.value };
  casino.record(user, 'crash', { bet: b.bet, stake: b.stake }, at, result, { round: r.n, crashPoint: r.point });
  db.save();
  announce('cashout');
}

/** Manual cash-out, judged by the server clock. */
async function cashout(user) {
  const r = round();
  const b = r.bets.find((x) => x.key === casino.userKey(user));
  if (!b || b.status !== 'active') throw new casino.CasinoError('Нет активной ставки');
  if (r.phase !== 'flying') throw new casino.CasinoError('Раунд ещё не начался');
  const m = multAt(Date.now() - r.flyAt);
  if (m >= r.point) throw new casino.CasinoError('Не успели — ракета улетела');
  b.status = 'settling';
  await settleWin(r, b, m);
  return view(user);
}

// ---------------------------------------------------------------------------
// Tick
// ---------------------------------------------------------------------------

function crash(r) {
  r.phase = 'crashed';
  r.crashAt = Date.now();
  for (const b of r.bets) {
    if (b.status !== 'active') continue;
    b.status = 'lost';
    delete b.escrowGifts;
    const user = userByKey(b.key);
    if (user) {
      casino.withUserLock(b.key, () => {
        casino.record(user, 'crash', { bet: b.bet, stake: b.stake }, 0,
          { value: 0, gifts: [], paid: 0, change: 0 }, { round: r.n, crashPoint: r.point });
      });
    }
  }
  const c = store();
  c.crashHistory.push(r.point);
  if (c.crashHistory.length > 200) c.crashHistory.splice(0, c.crashHistory.length - 200);
  db.save();
  announce('crashed');
}

function tick() {
  const r = round();
  const now = Date.now();
  if (r.phase === 'betting' && now >= r.flyAt) {
    r.phase = 'flying';
    db.save();
    announce('flying');
  }
  if (r.phase === 'flying') {
    const m = multAt(now - r.flyAt);
    for (const b of r.bets) {
      if (b.status !== 'active' || !b.auto || b.auto > r.point || m < b.auto) continue;
      b.status = 'settling';
      casino.withUserLock(b.key, () => settleWin(r, b, b.auto))
        .catch((e) => { log.error(`crash: auto cash-out failed: ${e.stack || e}`); b.status = 'lost'; delete b.escrowGifts; });
    }
    if (m >= r.point) crash(r);
  }
  if (r.phase === 'crashed' && now >= r.crashAt + SHOW_MS) {
    // Wait until every win of the round has been paid before moving on.
    if (r.bets.some((b) => b.status === 'settling')) return;
    store().crashRound = newRound(r.n);
    db.save();
    announce('round');
  }
}

/** On start: a round cut short by a restart gives every open stake back. */
function recover() {
  const c = store();
  const r = c.crashRound;
  if (!r || r.phase === 'crashed') return;
  let refunded = 0;
  for (const b of r.bets) {
    if (b.status !== 'active' && b.status !== 'settling') continue;
    const user = userByKey(b.key);
    if (user) refunded += refundStake(user, b);
  }
  if (r.bets.length) log.warn(`crash: round #${r.n} interrupted by a restart; returned ${refunded} staked gifts`);
  c.crashRound = newRound(r.n);
  db.save();
}

let timer = null;
function start() {
  if (timer) return;
  recover();
  timer = setInterval(() => {
    try { tick(); } catch (e) { log.error(`crash tick: ${e.stack || e}`); }
  }, TICK_MS);
  if (typeof timer.unref === 'function') timer.unref();
}

module.exports = { start, view, placeBet, cancelBet, cashout, BET_MS, SHOW_MS, K, msFor };
