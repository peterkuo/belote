/**
 * 1,000-game headless state-machine & invariant stress test for Belote & Coinche Classic.
 * Uses shared-invariants.mjs (zero external deps, fixed seed, deterministic).
 * Covers:
 *   - Classique & Coinche (TA/SA/suit, Coinche x2, Surcoinche x4, Annonces, mandatoryOvertrumpSub)
 *   - Non-zero starting scores & litigePool (Litige 81-81, Chute, Capot, matchWinner)
 *   - #1/#5 Deadlock & terminal convergence (incl. 4-pass redeal)
 *   - #2 10% duplicate reqId idempotency (incl. terminal phases)
 *   - #3 5% reconnect/takeover controllerEpoch bump & stale epoch rejection
 *   - #4 Exact 32-card uniqueness + exact 162-point conservation + non-negative integer scores
 *   - #6 Pure JSON serialize -> deserialize round-trip symmetry (every 5 steps)
 *   - #7 Pure deriveUIState non-mutation check
 *   - #8 Strict info isolation: BC.sanitizeStateForPlayer(s) + P2P.filterForSpectator()
 *   - #9 10% stale seq out-of-order rejection
 *   - #10 Cleanup & memory stability (every 100 games)
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { Invariants, runStressTest } from '../../webapp-kit/tools/shared-invariants.mjs';

const require = createRequire(import.meta.url);
const BC = require('../belote-core.js');
const BA = require('../belote-ai.js');
const P2P = require('../p2p-net.js');

const ALLOWED_PHASES = ['bid1', 'bid2', 'coincheBid', 'play', 'roundEnd', 'redeal'];
const SECRET_KEYS = ['hand', 'holeCards', 'seed', 'deck', 'wall', 'stock', 'initialDeal', 'appliedReqIds'];

function countTotalCards(state) {
  let total = 0;
  for (let s = 0; s < 4; s++) total += state.hands[s].length;
  total += state.stock.length;
  if (state.candidateCard != null) total += 1;
  total += state.playedCards.length;
  return total;
}

function collectAllCards(state) {
  const cards = [];
  for (let s = 0; s < 4; s++) cards.push(...state.hands[s]);
  cards.push(...state.stock);
  if (state.candidateCard != null) cards.push(state.candidateCard);
  cards.push(...state.playedCards);
  return cards;
}

function assertStrictIsolation(payload, state, viewerSeat, label) {
  const isEnd = state.phase === 'roundEnd' || state.phase === 'redeal';
  assert.equal('seed' in payload, false, `[#8] ${label}: seed leaked`);
  assert.equal('initialDeal' in payload, false, `[#8] ${label}: initialDeal leaked`);
  assert.equal('appliedReqIds' in payload, false, `[#8] ${label}: appliedReqIds leaked`);
  assert.ok(!payload.stock || payload.stock.length === 0, `[#8] ${label}: stock leaked`);
  assert.equal(Array.isArray(payload.hands), true, `[#8] ${label}: hands missing`);
  assert.equal(Array.isArray(payload.handCounts), true, `[#8] ${label}: handCounts missing`);
  for (let s = 0; s < 4; s++) {
    if (!isEnd && s !== viewerSeat) {
      assert.equal(payload.hands[s].length, 0, `[#8] ${label}: seat ${s} hand leaked to ${viewerSeat}`);
    }
    if (!isEnd && s !== viewerSeat && payload.annonces && payload.annonces[s]) {
      assert.equal(
        (payload.annonces[s].cards || []).length,
        0,
        `[#8] ${label}: seat ${s} annonce cards leaked to ${viewerSeat}`
      );
    }
  }
  if (!isEnd && state.beloteStage === 0 && state.beloteOwner !== null && state.beloteOwner !== viewerSeat) {
    assert.equal(payload.beloteOwner, null, `[#8] ${label}: unannounced beloteOwner leaked to ${viewerSeat}`);
    assert.equal(payload.beloteSuit, null, `[#8] ${label}: unannounced beloteSuit leaked to ${viewerSeat}`);
  }
  // Ensure P2P guest UI fields exist so guest rendering never crashes
  if (viewerSeat >= 0) {
    assert.equal(Array.isArray(payload.moveLog), true, `[#8] ${label}: moveLog missing for guest`);
    assert.equal(typeof payload.seq, 'number', `[#8] ${label}: seq missing for guest`);
    assert.equal(typeof payload.controllerEpoch, 'number', `[#8] ${label}: controllerEpoch missing for guest`);
  }
}

const adapter = {
  createGame(seed) {
    const rng = BC.mulberry32(seed * 2654435761 + 17);
    const variant = seed % 2 === 0 ? 'classique' : 'coinche';
    const allowAnnonces = seed % 5 === 0;
    const mandatoryOvertrumpSub = seed % 7 === 0;
    const targetChoices = [500, 1000, 1500];
    return BC.createGameState({
      rules: {
        variant,
        targetScore: targetChoices[seed % 3],
        allowAnnonces,
        mandatoryOvertrumpSub
      },
      dealer: seed & 3,
      scores: seed % 4 === 0 ? [Math.floor(rng() * 400), Math.floor(rng() * 400)] : [0, 0],
      litigePool: seed % 11 === 0 ? 81 : 0,
      syncEpoch: 1,
      seed,
      rng
    });
  },

  isGameOver(state) {
    return state.phase === 'roundEnd' || state.phase === 'redeal';
  },

  getCurrentActor(state) {
    return state.turn;
  },

  getTotalResources(state) {
    return countTotalCards(state);
  },

  generateRandomAction(state, actorId, seed) {
    const rng = BC.mulberry32(seed * 1597334677 + 3);
    if (state.phase === 'bid1' || state.phase === 'bid2' || state.phase === 'coincheBid') {
      const legal = BC.getLegalBids(state, actorId);
      assert.ok(legal.length > 0, `No legal bids in phase ${state.phase}`);
      let bid;
      if (seed % 3 === 0) {
        bid = BA.chooseBid(BC.visibleState(state, actorId), 1 + (seed % 4), rng);
      } else {
        bid = legal[Math.floor(rng() * legal.length)];
      }
      return { kind: 'bid', seat: actorId, bid };
    }
    const legal = BC.getLegalPlays(state, actorId);
    assert.ok(legal.length > 0, `No legal plays in trick ${state.trickNumber}`);
    const card = seed % 4 === 0
      ? BA.choosePlay(BC.visibleState(state, actorId), 1 + (seed % 3), rng)
      : legal[Math.floor(rng() * legal.length)];
    return { kind: 'play', seat: actorId, card };
  },

  applyAction(state, action) {
    return BC.applyAction(state, action);
  },

  simulateReconnectTakeover(state, actorId) {
    const oldEpoch = state.controllerEpoch || 0;
    const oldSeq = state.seq || 0;
    const next = BC.bumpEpoch(state);
    assert.equal(next.controllerEpoch, oldEpoch + 1, '[#3] controllerEpoch did not increment');
    assert.equal(next.seq, oldSeq + 1, '[#3] seq did not increment on takeover');
    // Stale AI command carrying oldEpoch must be silently ignored
    const stale = BC.applyAction(next, {
      kind: state.phase === 'play' ? 'play' : 'bid',
      seat: actorId,
      card: 0,
      bid: { action: 'pass' },
      controllerEpoch: oldEpoch
    });
    assert.equal(JSON.stringify(stale), JSON.stringify(next), '[#3] stale controllerEpoch was not rejected');
    return next;
  },

  serialize(state) {
    return JSON.stringify(state);
  },

  deserialize(raw) {
    return JSON.parse(raw);
  },

  sanitizeStateForPlayer(state, playerId) {
    const payload = BC.sanitizeStateForPlayer(state, playerId);
    assertStrictIsolation(payload, state, playerId, 'player');
    // Also verify spectator sanitization (viewerSeat = -1) on every check!
    const specByCore = BC.sanitizeStateForPlayer(state, -1);
    assertStrictIsolation(specByCore, state, -1, 'core-spectator');
    const specMsg = P2P.filterForSpectator({ type: 'state_sync', state });
    assert.ok(specMsg && specMsg.state, '[#8] filterForSpectator returned empty');
    assertStrictIsolation(specMsg.state, state, -1, 'p2p-spectator');
    return payload;
  },

  deriveUIState(state, actorId) {
    // Pure read-only derivation matching app.js render* queries
    const vis = BC.visibleState(state, actorId);
    const hand = BC.sortHand(vis.hands[actorId] || [], vis.contract, 'suit');
    const legal = vis.phase === 'play' ? BC.getLegalPlays(vis, actorId) : BC.getLegalBids(vis, actorId);
    return {
      phase: vis.phase,
      count: vis.handCounts[actorId],
      handLen: hand.length,
      legalLen: legal.length,
      contract: BC.formatContractShort(vis.contract),
      scores: vis.scores.slice()
    };
  },

  checkCustomInvariants(state) {
    // 1. Exact 32 unique cards across hands + stock + candidate + playedCards
    const allCards = collectAllCards(state);
    assert.equal(allCards.length, 32, `Total cards ${allCards.length} != 32`);
    assert.equal(new Set(allCards).size, 32, 'Duplicate cards detected');

    // 2. handCounts strictly synchronized with hands lengths
    for (let s = 0; s < 4; s++) {
      assert.equal(state.handCounts[s], state.hands[s].length, `handCounts[${s}] mismatch`);
    }

    // 3. Scores / litigePool / rawPoints are non-negative finite integers (no -0, no NaN)
    for (const v of [...state.scores, ...state.rawPoints, ...state.belotePoints, ...state.annoncePoints, state.litigePool]) {
      assert.equal(Number.isInteger(v), true, `Non-integer score value: ${v}`);
      assert.ok(v >= 0, `Negative score value: ${v}`);
      assert.equal(Object.is(v, -0), false, 'Negative zero detected');
    }

    // 4. Tricks accounting consistency
    assert.equal(state.tricksWonCount[0] + state.tricksWonCount[1], state.tricks.length, 'tricksWonCount mismatch');
    const tricksPts = state.tricks.reduce((acc, tr) => acc + tr.points, 0);
    assert.equal(state.rawPoints[0] + state.rawPoints[1], tricksPts, 'rawPoints != sum(tricks.points)');

    // 5. Exact 162-point conservation during play & roundEnd
    if (state.phase === 'play' || state.phase === 'roundEnd') {
      const handPts = BC.sumPoints(state.hands.flat(), state.contract);
      const curTrickPts = BC.sumPoints(state.currentTrick.map(t => t.card), state.contract);
      const pendingDix = state.phase === 'roundEnd' ? 0 : BC.DIX_DE_DER;
      assert.equal(
        handPts + curTrickPts + tricksPts + pendingDix,
        162,
        `162-point conservation violated in ${state.phase}`
      );
    }

    // 6. On roundEnd, verify all 32 cards played, 8 tricks, exact 162 raw points, and terminal guards
    if (state.phase === 'roundEnd') {
      assert.equal(state.playedCards.length, 32);
      assert.equal(state.tricks.length, 8);
      assert.equal(state.rawPoints[0] + state.rawPoints[1], 162);
      assert.ok(state.roundOutcome && Array.isArray(state.roundOutcome.deltas));
      assert.throws(() => BC.applyAction(state, { kind: 'play', seat: 0, card: 0 }), 'roundEnd must stay locked');
    }

    // 7. On redeal, verify redeal flag and terminal lock
    if (state.phase === 'redeal') {
      assert.equal(Boolean(state.roundOutcome && state.roundOutcome.redeal), true);
      assert.throws(() => BC.applyAction(state, { kind: 'bid', seat: state.turn, bid: { action: 'pass' } }));
    }

    // 8. Metadata sanity (pure JSON, monotonic ints, bounded appliedReqIds)
    assert.equal(Number.isInteger(state.seq) && state.seq >= 0, true);
    assert.equal(Number.isInteger(state.controllerEpoch) && state.controllerEpoch >= 0, true);
    assert.ok(Array.isArray(state.appliedReqIds) && state.appliedReqIds.length <= 64);

    // 9. Verify Undo/Redo seq+epoch monotonicity contract if mid-play
    if (state.phase === 'play' && state.tricks.length === 1 && state.currentTrick.length === 0) {
      const rec = BC.serializeRecord(state);
      const restored = BC.parseRecord(rec);
      assert.deepEqual(restored.rawPoints, state.rawPoints);
      assert.deepEqual(restored.scores, state.scores);
      assert.equal(restored.litigePool, state.litigePool);
    }
  },

  cleanup() {
    if (typeof globalThis.gc === 'function') globalThis.gc();
  }
};

// Extra direct sanity checks for NaN/Infinity/boolean inputs & Coinche Surcoinche partner turn
{
  const badState = BC.createGameState({
    rules: { variant: 'classique', targetScore: 1000 },
    scores: [NaN, Infinity],
    litigePool: true,
    dealer: 0,
    seed: 123
  });
  assert.deepEqual(badState.scores, [0, 0]);
  assert.equal(badState.litigePool, 0);
  assert.throws(() => BC.parseRecord('BELOTE-RECORD v1\n{"hands":[["ZZ"],[],[],[]],"dealer":0}'), 'Invalid card code rejected');
  assert.throws(() => BC.parseRecord('BELOTE-RECORD v1\n{"hands":[[],[],[]],"dealer":0}'), 'Wrong hand count rejected');

  const cState = BC.createGameState({ rules: { variant: 'coinche', targetScore: 1000 }, dealer: 3, seed: 77 });
  let cs = BC.applyBid(cState, 0, { action: 'bid', value: 80, type: 'suit', trumpSuit: 2 });
  cs = BC.applyBid(cs, 1, { action: 'coinche' });
  assert.equal(cs.turn, 0);
  cs = BC.applyBid(cs, 0, { action: 'pass' });
  assert.equal(cs.turn, 2, 'Declarer partner (seat 2) must receive Surcoinche opportunity');
  cs = BC.applyBid(cs, 2, { action: 'pass' });
  assert.equal(cs.phase, 'play', 'After both declaring partners pass, Coinche auction finalizes');

  // Verify invalid suit / invalid bid action rejected
  assert.throws(() => BC.applyBid(cState, 0, { action: 'bid', value: 80, type: 'suit', trumpSuit: 9 }));
  assert.throws(() => BC.applyBid(cState, 0, { action: 'bogus' }));
  // Verify P2P spectator filtering does NOT depend on global MentalPoker
  const origMP = globalThis.MentalPoker;
  delete globalThis.MentalPoker;
  assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private', d: '123' }), null);
  assert.equal(P2P.filterForSpectator({ type: 'mp_hand_private', cards: [1] }), null);
  if (origMP) globalThis.MentalPoker = origMP;
  // Verify appliedReqIds blocks duplicate even on terminal roundEnd
  const pz = BC.PUZZLES[7].build(); // 2 tricks left
  let end = pz;
  let lastAction = null;
  let guard = 16;
  while (end.phase === 'play' && guard-- > 0) {
    const legal = BC.getLegalPlays(end, end.turn);
    lastAction = { kind: 'play', seat: end.turn, card: legal[0], reqId: `final_${guard}` };
    end = BC.applyAction(end, lastAction);
  }
  assert.equal(end.phase, 'roundEnd');
  const dupEnd = BC.applyAction(end, lastAction);
  assert.equal(dupEnd, end, '[#15] Terminal duplicate reqId must be ignored before ended check');
  const staleEnd = BC.applyAction(end, { ...lastAction, reqId: 'new_stale', seq: 0 });
  assert.equal(staleEnd, end, '[#15] Terminal stale seq must be ignored before ended check');
}

// Run 1,000-game deterministic stress test
runStressTest(adapter, {
  games: 1000,
  maxActionsPerGame: 120,
  baseSeed: 42,
  allowedStates: ALLOWED_PHASES,
  allowNegativeChips: false,
  maxHeapGrowthMB: 50,
  secretKeys: SECRET_KEYS,
  label: 'belote'
});
