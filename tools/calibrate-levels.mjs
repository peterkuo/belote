// Gate 3: AI Tactical Regression + L1-L6 Duplicate 2v2 Partnership Calibration
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PC = require('../poker-cards.js');
const BC = require('../belote-core.js');
const BA = require('../belote-ai.js');

// 1. Key Tactical Regression Suite
{
  // Puzzle 1: Must take strong Heart 9 candidate (holds J, A, 10)
  const p1 = BC.PUZZLES[0].build();
  assert.equal(BA.chooseBid(BC.visibleState(p1, 0), 6).action, 'take', 'P1 must take H9');

  // Puzzle 2: Must pass weak C7 hand
  const p2 = BC.PUZZLES[1].build();
  assert.equal(BA.chooseBid(BC.visibleState(p2, 0), 6).action, 'pass', 'P2 must pass C7');

  // Puzzle 3: Round-2 must call Spades
  const p3 = BC.PUZZLES[2].build();
  const b3 = BA.chooseBid(BC.visibleState(p3, 0), 6);
  assert.equal(b3.action, 'choose');
  assert.equal(b3.trumpSuit, 3, 'P3 must choose Spades');

  // Puzzle 4: Mandatory Overtrump must return HJ ONLY
  const p4 = BC.PUZZLES[3].build();
  assert.deepEqual(BC.getLegalPlays(p4, 0), [PC.parseCard('HJ')], 'P4 must force HJ overtrump');
  assert.equal(BA.choosePlay(BC.visibleState(p4, 0), 6), PC.parseCard('HJ'));

  // Puzzle 5: Master Partner Schmiere -> pour D10 (+10) instead of wasting trump S7
  const p5 = BC.PUZZLES[4].build();
  assert.equal(BA.choosePlay(BC.visibleState(p5, 0), 6), PC.parseCard('D10'), 'P5 must schmiere D10');

  // Puzzle 9: Coinche Double (x2) against reckless 120 H bid
  const p9 = BC.PUZZLES[8].build();
  assert.equal(BA.chooseBid(BC.visibleState(p9, 0), 6).action, 'coinche', 'P9 must Coinche!');
}

// 2. Duplicate 2v2 Partnership Match Calibration: compare Hi (NS) vs Lo (EW), swap seats on exact same deal!
function playSingleDeal(dealDeck, dealer, levelNS, levelEW) {
  let st = BC.createGameState({
    rules: { variant: 'classique', targetScore: 10000, allowAnnonces: false },
    dealer,
    deck: dealDeck
  });
  // Force round-1/2 bidding using each team's assigned AI level
  let guard = 20;
  while ((st.phase === 'bid1' || st.phase === 'bid2') && guard-- > 0) {
    const s = st.turn;
    const lv = BC.teamOf(s) === 0 ? levelNS : levelEW;
    const bid = BA.chooseBid(BC.visibleState(st, s), lv);
    st = BC.applyBid(st, s, bid);
  }
  if (st.phase === 'redeal') return null;

  let illegal = 0;
  const timesHi = [];
  const hiLevel = Math.max(levelNS, levelEW);
  while (st.phase === 'play') {
    const s = st.turn;
    const lv = BC.teamOf(s) === 0 ? levelNS : levelEW;
    const vis = BC.visibleState(st, s);
    const t0 = performance.now();
    const card = BA.choosePlay(vis, lv);
    const dt = performance.now() - t0;
    if (lv === hiLevel) timesHi.push(dt);
    if (!BC.getLegalPlays(st, s).includes(card)) illegal++;
    st = BC.applyPlay(st, s, card);
  }
  return {
    diff: st.roundOutcome.deltas[0] - st.roundOutcome.deltas[1],
    illegal,
    timesHi
  };
}

function calibratePair(lo, hi, pairs, seed) {
  const rng = BC.mulberry32(seed);
  let totalDiff = 0;
  let totalIllegal = 0;
  let played = 0;
  const times = [];

  for (let i = 0; i < pairs; i++) {
    const deck = BC.shuffleDeck(BC.buildDeck(), rng);
    const dealer = i & 3;
    // Duplicate: Leg A (Hi=NS, Lo=EW) and Leg B (Lo=NS, Hi=EW) on EXACT same deck
    const legA = playSingleDeal(deck, dealer, hi, lo);
    const legB = playSingleDeal(deck, dealer, lo, hi);
    if (legA && legB) {
      totalDiff += legA.diff - legB.diff; // Positive = Hi outscored Lo
      totalIllegal += legA.illegal + legB.illegal;
      times.push(...legA.timesHi, ...legB.timesHi);
      played += 2;
    }
  }
  times.sort((a, b) => a - b);
  const p95 = times.length ? times[Math.floor(times.length * 0.95)] : 0;
  return { lo, hi, played, avgDiff: totalDiff / Math.max(1, played), totalDiff, p95, totalIllegal };
}

const results = [
  calibratePair(1, 2, 160, 1001),
  calibratePair(2, 3, 160, 2002),
  calibratePair(3, 4, 160, 3003),
  calibratePair(4, 5, 100, 4004),
  calibratePair(5, 6, 80,  5005),
  calibratePair(1, 6, 80,  6006)
];

for (const r of results) {
  console.log(`L${r.hi} vs L${r.lo} | n=${r.played} | netDiff=${r.totalDiff >= 0 ? '+' : ''}${r.totalDiff} (avg ${r.avgDiff >= 0 ? '+' : ''}${r.avgDiff.toFixed(2)}) | P95=${r.p95.toFixed(2)}ms | illegal=${r.totalIllegal}`);
  assert.equal(r.totalIllegal, 0, `Illegal move at L${r.hi} vs L${r.lo}`);
  const budget = r.hi === 6 ? 1000 : 400;
  assert.ok(r.p95 <= budget, `P95 ${r.p95}ms exceeds ${budget}ms`);
  assert.ok(r.totalDiff > 0, `Expected L${r.hi} > L${r.lo}, got netDiff=${r.totalDiff}`);
}

console.log('PASS calibrate-levels: 6/6 tactical regressions, strictly monotonic L1->L6, 0 illegal moves');
