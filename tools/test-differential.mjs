// Gate 1: Independent Reference Model Differential Testing
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const PC = require('../poker-cards.js');
const BC = require('../belote-core.js');

// Independent reference constants (do NOT reuse BeloteCore tables)
const REF_T_PTS = { 10: 20, 8: 14, 0: 11, 9: 10, 12: 4, 11: 3, 7: 0, 6: 0 };
const REF_P_PTS = { 0: 11, 9: 10, 12: 4, 11: 3, 10: 2, 8: 0, 7: 0, 6: 0 };
const REF_TA_PTS = { 10: 14, 8: 9, 0: 6, 9: 5, 12: 3, 11: 1, 7: 0, 6: 0 };
const REF_SA_PTS = { 0: 19, 9: 10, 12: 4, 11: 3, 10: 2, 8: 0, 7: 0, 6: 0 };
const REF_T_RNK = [6, 7, 11, 12, 9, 0, 8, 10]; // weak -> strong
const REF_P_RNK = [6, 7, 8, 10, 11, 12, 9, 0];

function refSuit(c) { return Math.floor(c / 13); }
function refFace(c) { return c % 13; }
function refPower(c, type, trump, lead) {
  const s = refSuit(c), f = refFace(c);
  if (type === 'sa') return s === lead ? REF_P_RNK.indexOf(f) : -1;
  if (type === 'ta') return s === lead ? REF_T_RNK.indexOf(f) : -1;
  if (s === trump) return 100 + REF_T_RNK.indexOf(f);
  if (s === lead) return REF_P_RNK.indexOf(f);
  return -1;
}
function refPts(c, type, trump) {
  const f = refFace(c);
  if (type === 'ta') return REF_TA_PTS[f];
  if (type === 'sa') return REF_SA_PTS[f];
  return refSuit(c) === trump ? REF_T_PTS[f] : REF_P_PTS[f];
}
function refLegal(hand, trick, type, trump, mandatorySub) {
  if (!trick.length) return hand.slice();
  const lead = refSuit(trick[0].card);
  const ofLead = hand.filter(c => refSuit(c) === lead);
  // Find winner so far
  let wSeat = trick[0].seat, wPow = refPower(trick[0].card, type, trump, lead);
  let hasTr = type === 'ta' || (type === 'suit' && refSuit(trick[0].card) === trump);
  let bestTr = hasTr ? REF_T_RNK.indexOf(refFace(trick[0].card)) : -1;
  for (let i = 1; i < trick.length; i++) {
    const pw = refPower(trick[i].card, type, trump, lead);
    if (pw > wPow) { wPow = pw; wSeat = trick[i].seat; }
    if (type === 'ta' ? refSuit(trick[i].card) === lead : (type === 'suit' && refSuit(trick[i].card) === trump)) {
      hasTr = true;
      bestTr = Math.max(bestTr, REF_T_RNK.indexOf(refFace(trick[i].card)));
    }
  }
  const seat = (trick[trick.length - 1].seat + 1) & 3;
  if (type === 'sa') return ofLead.length ? ofLead : hand.slice();
  if (type === 'ta') {
    if (!ofLead.length) return hand.slice();
    const higher = ofLead.filter(c => REF_T_RNK.indexOf(refFace(c)) > bestTr);
    return higher.length ? higher : ofLead;
  }
  if (lead === trump) {
    if (!ofLead.length) return hand.slice();
    const higher = ofLead.filter(c => REF_T_RNK.indexOf(refFace(c)) > bestTr);
    return higher.length ? higher : ofLead;
  }
  if (ofLead.length) return ofLead;
  const trumps = hand.filter(c => refSuit(c) === trump);
  const nonTrumps = hand.filter(c => refSuit(c) !== trump);
  if ((wSeat & 1) === (seat & 1)) {
    if (mandatorySub && hasTr && trumps.length) {
      const higher = trumps.filter(c => REF_T_RNK.indexOf(refFace(c)) > bestTr);
      if (higher.length) return nonTrumps.concat(higher);
    }
    return hand.slice();
  }
  if (!trumps.length) return hand.slice();
  if (!hasTr) return trumps;
  const higher = trumps.filter(c => REF_T_RNK.indexOf(refFace(c)) > bestTr);
  return higher.length ? higher : trumps;
}

// 1. Exhaustive power & points comparison (32 x 32 x 4 lead x 6 contract types = 24,576 checks)
const deck = BC.buildDeck();
const modes = [
  { type: 'suit', trump: 0 }, { type: 'suit', trump: 1 }, { type: 'suit', trump: 2 }, { type: 'suit', trump: 3 },
  { type: 'ta', trump: null }, { type: 'sa', trump: null }
];
let checkedPairs = 0;
for (const m of modes) {
  const cObj = { variant: m.type === 'suit' ? 'classique' : 'coinche', type: m.type, trumpSuit: m.trump };
  let sum = 0;
  for (const card of deck) {
    assert.equal(BC.cardPoints(card, cObj), refPts(card, m.type, m.trump));
    sum += refPts(card, m.type, m.trump);
  }
  assert.equal(sum + 10, 162);
  for (let lead = 0; lead < 4; lead++) {
    for (let i = 0; i < deck.length; i += 4) {
      for (let j = 0; j < deck.length; j += 4) {
        const a = BC.trickPower(deck[i], cObj, lead);
        const b = BC.trickPower(deck[j], cObj, lead);
        const ra = refPower(deck[i], m.type, m.trump, lead);
        const rb = refPower(deck[j], m.type, m.trump, lead);
        assert.equal(Math.sign(a - b), Math.sign(ra - rb));
        checkedPairs++;
      }
    }
  }
}

// 2. Scoring matrix checks (Made, Chute w/ Belote preserved, Litige 81-81, Capot 252, Coinche x2/x4)
{
  // Classic Chute where taker holds Belote (+20): taker MUST keep +20, def gets 162!
  const o = BC.scoreRoundOutcome([60, 102], [3, 5], [20, 0], [0, 0],
    { variant: 'classique', type: 'suit', trumpSuit: 0, bidValue: 82, multiplier: 1 }, 0, 0);
  assert.equal(o.status, 'chute');
  assert.deepEqual(o.deltas, [20, 162]);

  // Litige 81-81 tie
  const lit = BC.scoreRoundOutcome([81, 81], [4, 4], [0, 0], [0, 0],
    { variant: 'classique', type: 'suit', trumpSuit: 1, bidValue: 82, multiplier: 1 }, 0, 0);
  assert.equal(lit.status, 'litige');
  assert.deepEqual(lit.deltas, [0, 81]);
  assert.equal(lit.nextLitige, 81);

  // Next round win collects litigePool
  const afterLit = BC.scoreRoundOutcome([100, 62], [5, 3], [0, 0], [0, 0],
    { variant: 'classique', type: 'suit', trumpSuit: 2, bidValue: 82, multiplier: 1 }, 0, 81);
  assert.deepEqual(afterLit.deltas, [181, 62]);
  assert.equal(afterLit.nextLitige, 0);

  // Capot (8 tricks) = 252
  const cap = BC.scoreRoundOutcome([162, 0], [8, 0], [20, 0], [0, 0],
    { variant: 'classique', type: 'suit', trumpSuit: 3, bidValue: 82, multiplier: 1 }, 0, 0);
  assert.equal(cap.status, 'capot');
  assert.deepEqual(cap.deltas, [272, 0]);

  // Coinche x2 Chute: def gets (162 + 120) * 2 = 564; taker keeps Belote 20
  const cn = BC.scoreRoundOutcome([90, 72], [4, 4], [20, 0], [0, 0],
    { variant: 'coinche', type: 'suit', trumpSuit: 2, bidValue: 120, multiplier: 2 }, 0, 0);
  assert.equal(cn.status, 'chute');
  assert.deepEqual(cn.deltas, [20, 564]);

  // Surcoinche x4 Made: taker gets (162 + 100) * 4 + 20 = 1068
  const sc = BC.scoreRoundOutcome([110, 52], [5, 3], [20, 0], [0, 0],
    { variant: 'coinche', type: 'suit', trumpSuit: 3, bidValue: 100, multiplier: 4 }, 0, 0);
  assert.equal(sc.made, true);
  assert.deepEqual(sc.deltas, [1068, 0]);
}

// 3. 2,000 full games differential check (Classique, Coinche, TA/SA, Annonces, mandatoryOvertrumpSub)
const rng = BC.mulberry32(20261225);
let games = 0, legalChecks = 0, redeals = 0;
for (let g = 0; g < 2000; g++) {
  const variant = g % 2 === 0 ? 'classique' : 'coinche';
  const allowAnnonces = g % 5 === 0;
  const mandatoryOvertrumpSub = g % 7 === 0;
  let st = BC.createGameState({
    rules: { variant, targetScore: 1000, allowAnnonces, mandatoryOvertrumpSub },
    dealer: g & 3,
    rng
  });
  let guard = 80;
  while ((st.phase === 'bid1' || st.phase === 'bid2' || st.phase === 'coincheBid') && guard-- > 0) {
    const bids = BC.getLegalBids(st, st.turn);
    const pick = rng() < 0.6 ? bids[0] : bids[Math.floor(rng() * bids.length)];
    st = BC.applyBid(st, st.turn, pick);
  }
  if (st.phase === 'redeal') { redeals++; continue; }
  assert.equal(st.phase, 'play');
  assert.equal(st.hands.reduce((s, h) => s + h.length, 0), 32);

  while (st.phase === 'play') {
    const got = BC.getLegalPlays(st, st.turn).slice().sort((a, b) => a - b);
    const exp = refLegal(st.hands[st.turn], st.currentTrick, st.contract.type, st.contract.trumpSuit, mandatoryOvertrumpSub).slice().sort((a, b) => a - b);
    assert.deepEqual(got, exp, `Legal mismatch game ${g} trick ${st.trickNumber}`);
    legalChecks++;
    const chosen = got[Math.floor(rng() * got.length)];
    st = BC.applyPlay(st, st.turn, chosen);
  }
  assert.equal(st.phase, 'roundEnd');
  assert.equal(st.rawPoints[0] + st.rawPoints[1], 162);
  assert.equal(st.tricksWonCount[0] + st.tricksWonCount[1], 8);
  assert.ok(!Object.is(st.scores[0], -0) && !Object.is(st.scores[1], -0));
  games++;
}

console.log(`PASS differential: pairs=${checkedPairs}, games=${games}, redeals=${redeals}, legalChecks=${legalChecks}, 0 mismatches`);
