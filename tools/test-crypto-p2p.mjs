// Gate 5: Mental Poker 32-card SRA (Mode A+B Classique 5+1+11 & Coinche 8×4) + P2P Adversarial Tests
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MP = require('../mental-poker.js');
const P2P = require('../p2p-net.js');
const BC = require('../belote-core.js');

const pids = ['S0', 'S1', 'S2', 'S3'];

// 1. P2P namespace & constants
assert.equal(P2P.PEER_PREFIX, 'taione-blt-');
assert.equal(P2P.MAX_SPECTATORS, 8);
assert.equal(P2P.RECONNECT_WINDOW_MS, 90000);
assert.equal(P2P.normalizeRoomCode('ab-3#x9'), 'AB3X');

// 2. Classique Mode A + B: 4×5 private hands + 1 turned candidate + 11 stock = 32 unique cards
{
  const proto = MP.runFullProtocol(pids, { deckSize: 32, handSize: 5 });
  const dealt = proto.dealHands();
  assert.equal(Object.keys(dealt).length, 4);
  const all = [];
  for (const pid of pids) {
    assert.equal(dealt[pid].length, 5);
    all.push(...dealt[pid]);
  }
  const rem = [];
  let flipped;
  while ((flipped = proto.flipNextPublicCard()) !== null) {
    rem.push(flipped.card);
  }
  assert.equal(rem.length, 12, 'Classique stock must contain 1 candidate + 11 cards = 12');
  all.push(...rem);
  assert.equal(all.length, 32);
  assert.equal(new Set(all).size, 32);

  // Proof bundle passes zero-trust verifier
  const proof = proto.buildProofBundle();
  const v = MP.verifyProofBundle(proof);
  assert.equal(v.ok, true, 'Classique proof failed: ' + v.errors.join(', '));
  assert.equal(v.deckOrder.length, 32);

  // Single player cannot decrypt a slot with only 3 of 4 keys
  const slot = 20;
  const threeKeys = proto.participants.slice(0, 3).map(p => p.cardKeys[slot].d);
  assert.throws(() => MP.unsealSlotCard(proto.relockedDeck, slot, threeKeys, MP.buildCardLookup(32)));

  // Tamper tests (3 adversarial mutations)
  const badShuffle = structuredClone(proof);
  badShuffle.shuffleTranscript[1][0] = badShuffle.shuffleTranscript[1][1];
  assert.equal(MP.verifyProofBundle(badShuffle).ok, false, 'Tampered shuffle must fail');

  const badRelock = structuredClone(proof);
  badRelock.relockTranscript[2][3] = badRelock.relockTranscript[2][4];
  assert.equal(MP.verifyProofBundle(badRelock).ok, false, 'Tampered relock must fail');

  const badKey = structuredClone(proof);
  badKey.participants[0].cardKeys[0].d = '3';
  assert.equal(MP.verifyProofBundle(badKey).ok, false, 'Forged key must fail');

  // Key handover bundle when player voluntarily leaves
  const bundle = MP.exportRemainingKeys(proto.participants[1], [20, 21, 22]);
  assert.equal(Object.keys(bundle.keys).length, 3);
  const receiver = MP.createParticipantState('AI1', 32);
  MP.importSeatKeys(receiver, bundle);
  assert.equal(receiver.cardKeys[20].d, proto.participants[1].cardKeys[20].d);
}

// 3. Coinche Mode A: 4×8 direct deal = 32 unique cards
{
  const proto = MP.runFullProtocol(pids, { deckSize: 32, handSize: 8 });
  const dealt = proto.dealHands();
  const all = [];
  for (const pid of pids) {
    assert.equal(dealt[pid].length, 8);
    all.push(...dealt[pid]);
  }
  assert.equal(proto.flipNextPublicCard(), null);
  assert.equal(new Set(all).size, 32);
  assert.equal(MP.verifyProofBundle(proto.buildProofBundle()).ok, true);
}

// 4. Spectator strict filtering (zero hidden hands, zero stock, safe Array.isArray handling)
{
  const st = BC.createGameState({ rules: { variant: 'classique' }, dealer: 0, rng: MP.mulberry32 ? undefined : BC.mulberry32(42) });
  const filtered = P2P.filterForSpectator({ type: 'state_sync', state: st });
  assert.ok(filtered && filtered.state);
  assert.deepEqual(filtered.state.hands, [[], [], [], []]);
  assert.deepEqual(filtered.state.stock, []);
  assert.deepEqual(filtered.state.handCounts, [5, 5, 5, 5]);
  assert.equal(P2P.filterForSpectator({ type: 'mp_hand_private', cards: [1, 2] }), null);
  assert.equal(P2P.filterForSpectator({ type: 'mp_key_handover', keys: {} }), null);
  assert.equal(P2P.filterForSpectator({ type: 'mp_card_key', scope: 'private', d: 'abc' }), null);
}

// 5. At round end, spectators MAY see hands for showdown
{
  const endState = BC.createGameState({ rules: { variant: 'coinche' }, dealer: 0, rng: BC.mulberry32(9) });
  endState.phase = 'roundEnd';
  const filteredEnd = P2P.filterForSpectator({ type: 'state_sync', state: endState });
  assert.equal(filteredEnd.state.hands[0].length, 8);
}

console.log('PASS crypto-p2p: Classique 5+1+11 & Coinche 8x4 SRA verified, 3/3 tampers caught, spectator filter strict');
