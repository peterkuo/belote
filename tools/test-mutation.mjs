// Gate 4: Isolated Targeted Mutation Testing (12 P0/P1 Mutants -> 100% KILLED)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const PC = require('../poker-cards.js');
const origCoreSrc = readFileSync('belote-core.js', 'utf8');

function loadMutated(source) {
  const ctx = { PokerCards: PC, module: { exports: {} }, console, Math };
  runInNewContext(source, ctx);
  return ctx.module.exports;
}

function testSuite(BC) {
  const deck = BC.buildDeck();
  const hContract = { variant: 'classique', type: 'suit', trumpSuit: 2, bidValue: 82, multiplier: 1 };
  const taContract = { variant: 'coinche', type: 'ta', trumpSuit: null, bidValue: 100, multiplier: 1 };
  const saContract = { variant: 'coinche', type: 'sa', trumpSuit: null, bidValue: 100, multiplier: 1 };

  assert.equal(BC.cardPoints(PC.parseCard('HJ'), hContract), 20);
  assert.equal(BC.cardPoints(PC.parseCard('H9'), hContract), 14);
  assert.equal(BC.cardPoints(PC.parseCard('C10'), hContract), 10);
  assert.equal(BC.sumPoints(deck, hContract) + BC.DIX_DE_DER, 162);
  assert.equal(BC.sumPoints(deck, taContract) + BC.DIX_DE_DER, 162);
  assert.equal(BC.sumPoints(deck, saContract) + BC.DIX_DE_DER, 162);
  assert.ok(BC.trickPower(PC.parseCard('HJ'), hContract, 0) > BC.trickPower(PC.parseCard('H9'), hContract, 0));
  assert.ok(BC.trickPower(PC.parseCard('C10'), hContract, 0) > BC.trickPower(PC.parseCard('CK'), hContract, 0));

  // Mandatory overtrump check
  const p4 = BC.PUZZLES[3].build();
  assert.deepEqual(Array.from(BC.getLegalPlays(p4, 0)).join(','), String(PC.parseCard('HJ')));

  // Master partner rule check (free discard allowed)
  const p5 = BC.PUZZLES[4].build();
  assert.ok(BC.getLegalPlays(p5, 0).includes(PC.parseCard('D10')));

  // Belote preserved on Chute check + actual Belote trigger check via applyPlay
  const p6 = BC.PUZZLES[5].build();
  const afterDK = BC.applyPlay(p6, 0, PC.parseCard('DK'));
  assert.equal(afterDK.belotePoints[0], 20, 'Playing DK must award BELOTE_BONUS=20');
  const ch = BC.scoreRoundOutcome([60, 102], [3, 5], [20, 0], [0, 0], hContract, 0, 0);
  assert.equal(ch.deltas[0], 20);
  assert.equal(ch.deltas[1], 162);

  // Capot check
  const cap = BC.scoreRoundOutcome([162, 0], [8, 0], [0, 0], [0, 0], hContract, 0, 0);
  assert.equal(cap.deltas[0], 252);

  // Litige check
  const lit = BC.scoreRoundOutcome([81, 81], [4, 4], [0, 0], [0, 0], hContract, 0, 0);
  assert.equal(lit.status, 'litige');
  assert.equal(lit.nextLitige, 81);

  // Vision isolation check
  const st = BC.createGameState({ rules: { variant: 'classique' }, dealer: 0, rng: BC.mulberry32(7) });
  const vis = BC.visibleState(st, 0);
  assert.equal(vis.hands[1].length, 0);
}

const MUTANTS = [
  ['M01_trump_jack_points', s => s.replace('10: 20, 8: 14', '10: 18, 8: 14')],
  ['M02_trump_nine_points', s => s.replace('10: 20, 8: 14', '10: 20, 8: 12')],
  ['M03_dix_de_der_bonus', s => s.replace('const DIX_DE_DER = 10;', 'const DIX_DE_DER = 0;')],
  ['M04_belote_bonus_20', s => s.replace('const BELOTE_BONUS = 20;', 'const BELOTE_BONUS = 10;')],
  ['M05_capot_points_252', s => s.replace('const CAPOT_POINTS = 252;', 'const CAPOT_POINTS = 162;')],
  ['M06_ta_points_162', s => s.replace('10: 14, 8: 9, 0: 6', '10: 14, 8: 8, 0: 6')],
  ['M07_sa_points_162', s => s.replace('0: 19, 9: 10', '0: 11, 9: 10')],
  ['M08_ten_beats_king', s => s.replace('10: 3, 11: 4, 12: 5, 9: 6', '10: 3, 11: 4, 12: 6, 9: 5')],
  ['M09_mandatory_overtrump', s => s.replace('return over.length ? over : myTrumps;', 'return myTrumps;')],
  ['M10_master_partner_rule', s => s.replace('if (partnerWinning) {', 'if (false && partnerWinning) {')],
  ['M11_belote_kept_on_chute', s => s.replaceAll('deltas[takerTeam] = belT;', 'deltas[takerTeam] = 0;')],
  ['M12_vision_isolation', s => s.replace('safeHands[s] = (s === v || isEnd) ? state.hands[s].slice() : [];', 'safeHands[s] = state.hands[s].slice();')]
];

// Baseline sanity
testSuite(loadMutated(origCoreSrc));

let killed = 0;
for (const [name, mutate] of MUTANTS) {
  const mutated = mutate(origCoreSrc);
  assert.notEqual(mutated, origCoreSrc, `Mutant ${name} did not alter source`);
  let alive = true;
  try {
    testSuite(loadMutated(mutated));
  } catch {
    alive = false;
    killed++;
  }
  assert.equal(alive, false, `Mutant SURVIVED: ${name}`);
}

console.log(`PASS mutation: ${killed}/${MUTANTS.length} mutants KILLED (100%)`);
