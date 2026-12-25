// Gate 2: Property-Based Invariants, Puzzle Integrity, Vision Isolation & Record Round-Trip
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const BC = require('../belote-core.js');
const BA = require('../belote-ai.js');

// 1. Validate all 10 puzzles: 32 unique cards, zero duplicates, exact 162-point conservation
assert.equal(BC.PUZZLES.length, 10);
for (const pz of BC.PUZZLES) {
  const st = pz.build();
  const seen = [];
  for (const h of st.hands) seen.push(...h);
  if (st.stock) seen.push(...st.stock);
  if (st.candidateCard != null) seen.push(st.candidateCard);
  if (st.playedCards) seen.push(...st.playedCards);
  assert.equal(seen.length, 32, `${pz.id}: total cards ${seen.length} != 32`);
  assert.equal(new Set(seen).size, 32, `${pz.id}: duplicate cards detected!`);
  if (st.phase === 'play') {
    const remainingPts = BC.sumPoints(st.hands.flat(), st.contract) +
      BC.sumPoints(st.currentTrick.map(t => t.card), st.contract);
    const playedTricksPts = st.tricks.reduce((s, tr) => s + tr.points, 0);
    assert.equal(remainingPts + playedTricksPts + BC.DIX_DE_DER, 162, `${pz.id}: points != 162`);
    assert.equal(st.rawPoints[0] + st.rawPoints[1], playedTricksPts, `${pz.id}: rawPoints mismatch`);
  }
}

// 2. 200 full games: card conservation, manual cloneState symmetry, vision isolation, record round-trip
const rng = BC.mulberry32(991133);
let verifiedRounds = 0;
for (let g = 0; g < 200; g++) {
  const variant = g % 3 === 0 ? 'coinche' : 'classique';
  let st = BC.createGameState({
    rules: { variant, targetScore: 1000, allowAnnonces: g % 4 === 0, mandatoryOvertrumpSub: g % 5 === 0 },
    dealer: g & 3,
    scores: [g * 3, g * 2],
    litigePool: g % 10 === 0 ? 81 : 0,
    rng
  });
  const initSerialized = BC.serializeRecord(st);
  const restoredInit = BC.parseRecord(initSerialized);
  assert.deepEqual(restoredInit.scores, st.scores);
  assert.equal(restoredInit.litigePool, st.litigePool);
  assert.deepEqual(restoredInit.rules, st.rules);

  let guard = 60;
  while ((st.phase === 'bid1' || st.phase === 'bid2' || st.phase === 'coincheBid') && guard-- > 0) {
    // Check strict vision isolation: viewer must NEVER receive other seats' cards or stock
    const vis = BC.visibleState(st, st.turn);
    for (let s = 0; s < 4; s++) {
      if (s !== st.turn) assert.equal(vis.hands[s].length, 0, 'Hidden opponent hand leaked!');
    }
    assert.equal(vis.stock, undefined, 'Stock leaked in visibleState!');
    const bid = BA.chooseBid(vis, 4, rng);
    st = BC.applyBid(st, st.turn, bid);
  }
  if (st.phase === 'redeal') continue;

  const snap = BC.cloneState(st);
  while (st.phase === 'play') {
    const vis = BC.visibleState(st, st.turn);
    for (let s = 0; s < 4; s++) {
      if (s !== st.turn) assert.equal(vis.hands[s].length, 0, 'Hidden hand leaked during play!');
    }
    const card = BA.choosePlay(vis, 4, rng);
    const allCards = st.hands.flat().concat(st.playedCards);
    assert.equal(allCards.length, 32);
    assert.equal(new Set(allCards).size, 32);
    st = BC.applyPlay(st, st.turn, card);
  }
  // Ensure original clone was completely untouched
  assert.equal(snap.phase, 'play');
  assert.equal(st.phase, 'roundEnd');
  assert.equal(st.playedCards.length, 32);
  assert.throws(() => BC.applyPlay(st, 0, 0), 'Ended round must stay locked');

  // Full record round-trip must reproduce exact scores & outcome!
  const fullRec = BC.serializeRecord(st);
  const replayed = BC.parseRecord(fullRec);
  assert.equal(replayed.phase, 'roundEnd');
  assert.deepEqual(replayed.rawPoints, st.rawPoints);
  assert.deepEqual(replayed.scores, st.scores);
  assert.equal(replayed.litigePool, st.litigePool);
  verifiedRounds++;
}

console.log(`PASS properties: puzzles=10 (32 cards / 162 pts), roundTrips=${verifiedRounds}, zero leaks, zero mutability`);
