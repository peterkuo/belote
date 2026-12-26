/*
 * Belote & Coinche (Contree) Classic — Official FFB 32-Card Engine (Pure JS, Zero Deps)
 *   - 32 cards: 7, 8, 9, 10, J, Q, K, A x 4 suits (mapped to PokerCards IDs 0..51)
 *   - Exact 162-point system across Classique, Single-Trump Coinche, Tout Atout (TA), and Sans Atout (SA)
 *   - Mandatory Overtrump (Monter) + Master Partner (no forced trump on partner's winning trick)
 *   - Belote-Rebelote (+20, always kept even on Chute), Dix de Der (+10), Capot (252), Litige (81-81)
 *   - Optional Annonces (Tierce +20 / Quarte +50 / Quinte +100 / Carre +100..200)
 *   - BELOTE-RECORD v1 serialization (with initial scores, litigePool, rules, bids, tricks)
 *   - 10 classic tactical puzzles (each strictly conserving 32 unique cards & 162 points)
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const PC = root.PokerCards || (typeof require === 'function' ? require('./poker-cards.js') : null);
  const BELOTE_FACES = [6, 7, 8, 9, 10, 11, 12, 0]; // 7, 8, 9, 10, J, Q, K, A
  const TRUMP_ORDER_FACES = [10, 8, 0, 9, 12, 11, 7, 6]; // J, 9, A, 10, K, Q, 8, 7 (strongest -> weakest)
  const PLAIN_ORDER_FACES = [0, 9, 12, 11, 10, 8, 7, 6]; // A, 10, K, Q, J, 9, 8, 7 (strongest -> weakest)
  const SEQ_ORDER_FACES = [6, 7, 8, 9, 10, 11, 12, 0]; // Natural sequence for Annonces: 7-8-9-10-J-Q-K-A

  const TRUMP_POINTS = { 10: 20, 8: 14, 0: 11, 9: 10, 12: 4, 11: 3, 7: 0, 6: 0 }; // sum = 62
  const PLAIN_POINTS = { 0: 11, 9: 10, 12: 4, 11: 3, 10: 2, 8: 0, 7: 0, 6: 0 };  // sum = 30
  // Official FFB exact 162-point scales for Coinche TA (38*4 + 10 = 162) & SA (38*4 + 10 = 162)
  const TA_POINTS = { 10: 14, 8: 9, 0: 6, 9: 5, 12: 3, 11: 1, 7: 0, 6: 0 };      // sum = 38
  const SA_POINTS = { 0: 19, 9: 10, 12: 4, 11: 3, 10: 2, 8: 0, 7: 0, 6: 0 };     // sum = 38

  const TRUMP_RANK = { 6: 0, 7: 1, 11: 2, 12: 3, 9: 4, 0: 5, 8: 6, 10: 7 };
  const PLAIN_RANK = { 6: 0, 7: 1, 8: 2, 10: 3, 11: 4, 12: 5, 9: 6, 0: 7 };
  const SEQ_RANK = { 6: 0, 7: 1, 8: 2, 9: 3, 10: 4, 11: 5, 12: 6, 0: 7 };

  const COINCHE_VALUES = [80, 90, 100, 110, 120, 130, 140, 150, 160, 250];
  const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'];
  const DIX_DE_DER = 10;
  const BELOTE_BONUS = 20;
  const CAPOT_POINTS = 252;

  const DEFAULT_RULES = Object.freeze({
    variant: 'classique',           // 'classique' | 'coinche'
    targetScore: 1000,              // 500 | 1000 | 1500
    allowAnnonces: false,           // Tierce/Quarte/Quinte/Carre toggle
    mandatoryOvertrumpSub: false    // Stricter regional rule: overtrump even when freely trumping partner
  });

  const RULE_PRESETS = Object.freeze({
    classique: { variant: 'classique', targetScore: 1000, allowAnnonces: false, mandatoryOvertrumpSub: false },
    coinche: { variant: 'coinche', targetScore: 1000, allowAnnonces: false, mandatoryOvertrumpSub: false },
    annonces: { variant: 'classique', targetScore: 1000, allowAnnonces: true, mandatoryOvertrumpSub: false }
  });

  function normZero(n) { return n === 0 ? 0 : n; }
  function safeNonNegInt(v, fallback) {
    if (typeof v === 'boolean' || v === null || v === '') return fallback;
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return normZero(Math.max(0, Math.trunc(n)));
  }
  function suitOf(card) { return (card / 13) | 0; }
  function faceOf(card) { return card % 13; }
  function teamOf(seat) { return seat & 1; } // 0 = NS (seats 0,2), 1 = EW (seats 1,3)
  function partnerOf(seat) { return (seat + 2) & 3; }

  function sanitizeRules(rules) {
    const r = rules || {};
    const variant = r.variant === 'coinche' ? 'coinche' : 'classique';
    const rawTarget = Number(r.targetScore);
    const targetScore = [500, 1000, 1500].includes(rawTarget) ? rawTarget : 1000;
    return {
      variant,
      targetScore,
      allowAnnonces: Boolean(r.allowAnnonces),
      mandatoryOvertrumpSub: Boolean(r.mandatoryOvertrumpSub)
    };
  }

  function buildDeck() {
    const deck = [];
    for (let s = 0; s < 4; s++) {
      for (const f of BELOTE_FACES) {
        deck.push(s * 13 + f);
      }
    }
    return deck;
  }

  function cardPoints(card, contract) {
    const f = faceOf(card);
    if (!contract) return PLAIN_POINTS[f] || 0;
    if (contract.type === 'ta') return TA_POINTS[f] || 0;
    if (contract.type === 'sa') return SA_POINTS[f] || 0;
    return suitOf(card) === contract.trumpSuit ? (TRUMP_POINTS[f] || 0) : (PLAIN_POINTS[f] || 0);
  }

  function isTrumpCard(card, contract) {
    if (!contract || contract.type === 'sa') return false;
    if (contract.type === 'ta') return true;
    return suitOf(card) === contract.trumpSuit;
  }

  function cardOrderRank(card, isTrump) {
    const f = faceOf(card);
    return isTrump ? (TRUMP_RANK[f] ?? 0) : (PLAIN_RANK[f] ?? 0);
  }

  function trickPower(card, contract, leadSuit) {
    const s = suitOf(card);
    const f = faceOf(card);
    if (!contract || contract.type === 'sa') {
      return s === leadSuit ? (PLAIN_RANK[f] ?? 0) : -1;
    }
    if (contract.type === 'ta') {
      return s === leadSuit ? (TRUMP_RANK[f] ?? 0) : -1;
    }
    if (s === contract.trumpSuit) return 100 + (TRUMP_RANK[f] ?? 0);
    if (s === leadSuit) return PLAIN_RANK[f] ?? 0;
    return -1;
  }

  function sumPoints(cards, contract) {
    let total = 0;
    for (let i = 0; i < cards.length; i++) total += cardPoints(cards[i], contract);
    return total;
  }

  function formatContractShort(contract) {
    if (!contract) return '—';
    const base = contract.type === 'ta' ? 'TA' : contract.type === 'sa' ? 'SA' : SUIT_SYMBOLS[contract.trumpSuit];
    const mult = contract.multiplier > 1 ? (' ×' + contract.multiplier) : '';
    if (contract.variant === 'coinche' || contract.bidValue) {
      const val = contract.bidValue >= 250 ? 'Capot' : String(contract.bidValue);
      return val + ' ' + base + mult;
    }
    return base;
  }

  function mulberry32(seed) {
    let a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffleDeck(deck, rng) {
    const out = deck.slice();
    const r = rng || Math.random;
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const tmp = out[i]; out[i] = out[j]; out[j] = tmp;
    }
    return out;
  }

  function sortHand(hand, contract, mode) {
    const out = hand.slice();
    const sortMode = mode || 'suit';
    out.sort((a, b) => {
      const sa = suitOf(a), sb = suitOf(b);
      const ta = isTrumpCard(a, contract), tb = isTrumpCard(b, contract);
      if (sortMode === 'rank') {
        const ra = cardOrderRank(a, ta), rb = cardOrderRank(b, tb);
        if (ta !== tb) return tb - ta;
        if (ra !== rb) return rb - ra;
        return sa - sb;
      }
      // Put trump suit first, then alternating colors for readability (S, H, C, D)
      if (contract && contract.type === 'suit' && ta !== tb) return tb - ta;
      const suitOrder = [0, 1, 3, 2]; // C, D, S, H
      if (sa !== sb) return suitOrder[sa] - suitOrder[sb];
      return cardOrderRank(b, tb) - cardOrderRank(a, ta);
    });
    return out;
  }

  // Deep manual state clone (zero JSON round-trip overhead & preserves exact types)
  function cloneState(st) {
    return {
      rules: {
        variant: st.rules.variant,
        targetScore: st.rules.targetScore,
        allowAnnonces: st.rules.allowAnnonces,
        mandatoryOvertrumpSub: st.rules.mandatoryOvertrumpSub
      },
      phase: st.phase,
      roundNumber: st.roundNumber,
      dealer: st.dealer,
      turn: st.turn,
      hands: [st.hands[0].slice(), st.hands[1].slice(), st.hands[2].slice(), st.hands[3].slice()],
      handCounts: st.handCounts ? st.handCounts.slice() : [st.hands[0].length, st.hands[1].length, st.hands[2].length, st.hands[3].length],
      stock: st.stock ? st.stock.slice() : [],
      candidateCard: st.candidateCard != null ? st.candidateCard : null,
      bidRound: st.bidRound || 1,
      bidHistory: st.bidHistory ? st.bidHistory.map(b => Object.assign({}, b)) : [],
      passCount: st.passCount || 0,
      highestBid: st.highestBid ? Object.assign({}, st.highestBid) : null,
      contract: st.contract ? Object.assign({}, st.contract) : null,
      taker: st.taker != null ? st.taker : null,
      trickNumber: st.trickNumber || 0,
      currentTrick: st.currentTrick ? st.currentTrick.map(t => ({ seat: t.seat, card: t.card })) : [],
      tricks: st.tricks ? st.tricks.map(tr => ({
        leader: tr.leader,
        winner: tr.winner,
        points: tr.points,
        plays: tr.plays.map(p => ({ seat: p.seat, card: p.card }))
      })) : [],
      tricksWonCount: st.tricksWonCount ? st.tricksWonCount.slice() : [0, 0],
      rawPoints: st.rawPoints ? st.rawPoints.slice() : [0, 0],
      lastTrickWinner: st.lastTrickWinner != null ? st.lastTrickWinner : null,
      voidSuits: st.voidSuits ? [st.voidSuits[0].slice(), st.voidSuits[1].slice(), st.voidSuits[2].slice(), st.voidSuits[3].slice()] : [[], [], [], []],
      playedCards: st.playedCards ? st.playedCards.slice() : [],
      beloteOwner: st.beloteOwner != null ? st.beloteOwner : null,
      beloteSuit: st.beloteSuit != null ? st.beloteSuit : null,
      beloteStage: st.beloteStage || 0, // 0 none, 1 Belote announced, 2 Rebelote announced
      belotePoints: st.belotePoints ? st.belotePoints.slice() : [0, 0],
      annonces: st.annonces ? st.annonces.map(a => a ? Object.assign({}, a, { cards: a.cards.slice() }) : null) : [null, null, null, null],
      annonceWinnerTeam: st.annonceWinnerTeam != null ? st.annonceWinnerTeam : null,
      annoncePoints: st.annoncePoints ? st.annoncePoints.slice() : [0, 0],
      annonceResolved: Boolean(st.annonceResolved),
      scores: st.scores ? st.scores.slice() : [0, 0],
      litigePool: st.litigePool || 0,
      roundOutcome: st.roundOutcome ? Object.assign({}, st.roundOutcome, {
        deltas: st.roundOutcome.deltas ? st.roundOutcome.deltas.slice() : [0, 0],
        rawPoints: st.roundOutcome.rawPoints ? st.roundOutcome.rawPoints.slice() : [0, 0],
        belotePoints: st.roundOutcome.belotePoints ? st.roundOutcome.belotePoints.slice() : [0, 0],
        annoncePoints: st.roundOutcome.annoncePoints ? st.roundOutcome.annoncePoints.slice() : [0, 0],
        totalPoints: st.roundOutcome.totalPoints ? st.roundOutcome.totalPoints.slice() : [0, 0]
      }) : null,
      moveLog: st.moveLog ? st.moveLog.slice() : [],
      initialDeal: st.initialDeal ? {
        dealer: st.initialDeal.dealer,
        hands: st.initialDeal.hands.map(h => h.slice()),
        stock: st.initialDeal.stock.slice(),
        candidateCard: st.initialDeal.candidateCard,
        initialScores: st.initialDeal.initialScores ? st.initialDeal.initialScores.slice() : [0, 0],
        initialLitige: st.initialDeal.initialLitige || 0
      } : null,
      puzzleId: st.puzzleId || null,
      cryptoVerified: Boolean(st.cryptoVerified),
      matchWinner: st.matchWinner != null ? st.matchWinner : null,
      seed: st.seed != null ? st.seed : null,
      seq: Number.isInteger(st.seq) ? st.seq : 0,
      controllerEpoch: Number.isInteger(st.controllerEpoch) ? st.controllerEpoch : 0,
      syncEpoch: Number.isInteger(st.syncEpoch) ? st.syncEpoch : 0,
      appliedReqIds: Array.isArray(st.appliedReqIds) ? st.appliedReqIds.slice(-64) : []
    };
  }

  function createGameState(opts) {
    const o = opts || {};
    const rules = sanitizeRules(o.rules);
    const dealer = Number.isInteger(o.dealer) ? (o.dealer & 3) : 0;
    const seed = o.seed != null && Number.isFinite(Number(o.seed)) ? (Number(o.seed) >>> 0) : ((Math.random() * 0xffffffff) >>> 0);
    const rng = o.rng || mulberry32(seed);
    const initialScores = Array.isArray(o.scores) ? [safeNonNegInt(o.scores[0], 0), safeNonNegInt(o.scores[1], 0)] : [0, 0];
    const initialLitige = safeNonNegInt(o.litigePool, 0);

    let hands = [[], [], [], []];
    let stock = [];
    let candidateCard = null;

    if (Array.isArray(o.hands) && o.hands.length === 4) {
      hands = o.hands.map(h => h.slice());
      stock = Array.isArray(o.stock) ? o.stock.slice() : [];
      candidateCard = o.candidateCard != null ? o.candidateCard : null;
    } else {
      const deck = Array.isArray(o.deck) && o.deck.length === 32 ? o.deck.slice() : shuffleDeck(buildDeck(), rng);
      if (rules.variant === 'classique') {
        // Deal 5 cards per player (20 cards) + flip 21st card as candidate trump + 11 cards remain in stock
        let idx = 0;
        for (let r = 0; r < 5; r++) {
          for (let s = 0; s < 4; s++) {
            const seat = (dealer + 1 + s) & 3;
            hands[seat].push(deck[idx++]);
          }
        }
        candidateCard = deck[idx++];
        stock = deck.slice(idx); // exactly 11 cards
      } else {
        // Coinche: deal all 8 cards per player directly (32 cards)
        let idx = 0;
        for (let r = 0; r < 8; r++) {
          for (let s = 0; s < 4; s++) {
            const seat = (dealer + 1 + s) & 3;
            hands[seat].push(deck[idx++]);
          }
        }
      }
    }

    const firstTurn = (dealer + 1) & 3;
    return {
      rules,
      phase: rules.variant === 'classique' ? 'bid1' : 'coincheBid',
      roundNumber: o.roundNumber || 1,
      dealer,
      turn: firstTurn,
      hands,
      handCounts: hands.map(h => h.length),
      stock,
      candidateCard,
      bidRound: 1,
      bidHistory: [],
      passCount: 0,
      highestBid: null,
      contract: null,
      taker: null,
      trickNumber: 0,
      currentTrick: [],
      tricks: [],
      tricksWonCount: [0, 0],
      rawPoints: [0, 0],
      lastTrickWinner: null,
      voidSuits: [[], [], [], []],
      playedCards: [],
      beloteOwner: null,
      beloteSuit: null,
      beloteStage: 0,
      belotePoints: [0, 0],
      annonces: [null, null, null, null],
      annonceWinnerTeam: null,
      annoncePoints: [0, 0],
      annonceResolved: false,
      scores: initialScores,
      litigePool: initialLitige,
      roundOutcome: null,
      moveLog: [],
      initialDeal: {
        dealer,
        hands: hands.map(h => h.slice()),
        stock: stock.slice(),
        candidateCard,
        initialScores: initialScores.slice(),
        initialLitige
      },
      puzzleId: null,
      cryptoVerified: Boolean(o.cryptoVerified),
      matchWinner: null,
      seed,
      seq: 0,
      controllerEpoch: 0,
      syncEpoch: Number.isInteger(o.syncEpoch) ? o.syncEpoch : 0,
      appliedReqIds: []
    };
  }

  // Detect Belote-Rebelote (K & Q of trump suit held by same player)
  function detectBelote(hands, contract) {
    if (!contract || contract.type === 'sa') return { owner: null, suit: null };
    const suitsToCheck = contract.type === 'ta' ? [0, 1, 2, 3] : [contract.trumpSuit];
    for (let s = 0; s < 4; s++) {
      for (const suit of suitsToCheck) {
        const k = suit * 13 + 12;
        const q = suit * 13 + 11;
        if (hands[s].includes(k) && hands[s].includes(q)) {
          return { owner: s, suit };
        }
      }
    }
    return { owner: null, suit: null };
  }

  // Detect best Annonce in one 8-card hand (optional rule)
  function detectHandAnnonces(hand, contract) {
    const found = [];
    // Carre (4 of a kind)
    const byFace = {};
    for (const c of hand) {
      const f = faceOf(c);
      if (!byFace[f]) byFace[f] = [];
      byFace[f].push(c);
    }
    for (const [fStr, cards] of Object.entries(byFace)) {
      if (cards.length === 4) {
        const f = Number(fStr);
        let pts = 0;
        if (f === 10) pts = 200; // 4 Jacks
        else if (f === 8) pts = 150; // 4 Nines
        else if (f === 0 || f === 9 || f === 12 || f === 11) pts = 100; // 4 A/10/K/Q
        if (pts > 0) {
          found.push({ kind: 'carre', value: pts, highRank: SEQ_RANK[f], isTrump: false, cards: cards.slice() });
        }
      }
    }
    // Runs (Tierce=3/+20, Quarte=4/+50, Quinte=5+/+100) in natural sequence 7-8-9-10-J-Q-K-A
    for (let suit = 0; suit < 4; suit++) {
      const suited = hand.filter(c => suitOf(c) === suit)
        .sort((a, b) => SEQ_RANK[faceOf(a)] - SEQ_RANK[faceOf(b)]);
      let run = [];
      for (let i = 0; i < suited.length; i++) {
        if (!run.length || SEQ_RANK[faceOf(suited[i])] === SEQ_RANK[faceOf(run[run.length - 1])] + 1) {
          run.push(suited[i]);
        } else {
          if (run.length >= 3) {
            const pts = run.length >= 5 ? 100 : run.length === 4 ? 50 : 20;
            found.push({
              kind: run.length >= 5 ? 'quinte' : run.length === 4 ? 'quarte' : 'tierce',
              value: pts,
              highRank: SEQ_RANK[faceOf(run[run.length - 1])],
              isTrump: contract && contract.type === 'suit' && suit === contract.trumpSuit,
              cards: run.slice()
            });
          }
          run = [suited[i]];
        }
      }
      if (run.length >= 3) {
        const pts = run.length >= 5 ? 100 : run.length === 4 ? 50 : 20;
        found.push({
          kind: run.length >= 5 ? 'quinte' : run.length === 4 ? 'quarte' : 'tierce',
          value: pts,
          highRank: SEQ_RANK[faceOf(run[run.length - 1])],
          isTrump: contract && contract.type === 'suit' && suit === contract.trumpSuit,
          cards: run.slice()
        });
      }
    }
    if (!found.length) return null;
    found.sort((a, b) => {
      if (b.value !== a.value) return b.value - a.value;
      if (b.highRank !== a.highRank) return b.highRank - a.highRank;
      return (b.isTrump ? 1 : 0) - (a.isTrump ? 1 : 0);
    });
    return { best: found[0], total: found.reduce((s, x) => s + x.value, 0), all: found };
  }

  function resolveAnnonces(st) {
    if (!st.rules.allowAnnonces || st.annonceResolved) return;
    st.annonceResolved = true;
    const perSeat = [0, 1, 2, 3].map(s => detectHandAnnonces(st.hands[s], st.contract));
    st.annonces = perSeat.map(x => x ? Object.assign({}, x.best, { total: x.total }) : null);
    let bestTeam = null;
    let bestEntry = null;
    let tied = false;
    for (let s = 0; s < 4; s++) {
      if (!perSeat[s]) continue;
      const b = perSeat[s].best;
      const t = teamOf(s);
      if (!bestEntry) {
        bestEntry = b; bestTeam = t; tied = false;
      } else {
        const cmp = (b.value - bestEntry.value) || (b.highRank - bestEntry.highRank) || ((b.isTrump ? 1 : 0) - (bestEntry.isTrump ? 1 : 0));
        if (cmp > 0) {
          bestEntry = b; bestTeam = t; tied = false;
        } else if (cmp === 0 && t !== bestTeam) {
          tied = true;
        }
      }
    }
    if (bestTeam !== null && !tied) {
      st.annonceWinnerTeam = bestTeam;
      let sumTeam = 0;
      for (let s = 0; s < 4; s++) {
        if (teamOf(s) === bestTeam && perSeat[s]) sumTeam += perSeat[s].total;
      }
      st.annoncePoints = [0, 0];
      st.annoncePoints[bestTeam] = sumTeam;
    } else {
      st.annonceWinnerTeam = null;
      st.annoncePoints = [0, 0];
    }
  }

  // Finalize Classique deal after a player takes the trump: taker gets candidateCard, then fill remaining 11 cards to 8 each
  function completeClassiqueDeal(st, takerSeat, trumpSuit) {
    const taker = takerSeat & 3;
    st.taker = taker;
    st.contract = {
      variant: 'classique',
      type: 'suit',
      trumpSuit,
      bidValue: 82,
      multiplier: 1,
      coinchedBy: null,
      surcoinchedBy: null
    };
    if (st.candidateCard != null) {
      st.hands[taker].push(st.candidateCard);
      st.candidateCard = null;
    }
    let idx = 0;
    for (let i = 0; i < 4; i++) {
      const seat = (st.dealer + 1 + i) & 3;
      const need = 8 - st.hands[seat].length;
      for (let k = 0; k < need && idx < st.stock.length; k++) {
        st.hands[seat].push(st.stock[idx++]);
      }
    }
    st.stock = [];
    st.handCounts = st.hands.map(h => h.length);
    const bel = detectBelote(st.hands, st.contract);
    st.beloteOwner = bel.owner;
    st.beloteSuit = bel.suit;
    st.beloteStage = 0;
    st.belotePoints = [0, 0];
    st.phase = 'play';
    st.trickNumber = 1;
    st.turn = (st.dealer + 1) & 3;
    st.currentTrick = [];
    if (st.rules.allowAnnonces) resolveAnnonces(st);
  }

  function getLegalBids(state, seat) {
    if (seat !== state.turn) return [];
    if (state.phase === 'bid1') {
      return [
        { action: 'pass' },
        { action: 'take', trumpSuit: suitOf(state.candidateCard) }
      ];
    }
    if (state.phase === 'bid2') {
      const banned = suitOf(state.candidateCard);
      const out = [{ action: 'pass' }];
      for (let s = 0; s < 4; s++) {
        if (s !== banned) out.push({ action: 'choose', trumpSuit: s });
      }
      return out;
    }
    if (state.phase === 'coincheBid') {
      const out = [{ action: 'pass' }];
      const hb = state.highestBid;
      const myTeam = teamOf(seat);
      if (hb && hb.multiplier === 4) return out;
      if (hb && hb.multiplier === 2) {
        if (teamOf(hb.seat) === myTeam) out.push({ action: 'surcoinche' });
        return out;
      }
      if (hb && hb.multiplier === 1 && teamOf(hb.seat) !== myTeam) {
        out.push({ action: 'coinche' });
      }
      const minVal = hb ? hb.value + 10 : 80;
      const types = [
        { type: 'suit', trumpSuit: 0 },
        { type: 'suit', trumpSuit: 1 },
        { type: 'suit', trumpSuit: 2 },
        { type: 'suit', trumpSuit: 3 },
        { type: 'ta', trumpSuit: null },
        { type: 'sa', trumpSuit: null }
      ];
      for (const v of COINCHE_VALUES) {
        if (v < minVal && !(v === 250 && hb && hb.value < 250)) continue;
        for (const tp of types) {
          out.push({ action: 'bid', value: v, type: tp.type, trumpSuit: tp.trumpSuit });
        }
      }
      return out;
    }
    return [];
  }

  function applyBid(state, seat, bid) {
    const st = cloneState(state);
    if (!bid || typeof bid !== 'object') throw new Error('Invalid bid action');
    if (!Number.isInteger(seat) || seat !== st.turn) throw new Error('Not seat turn to bid');
    if (st.phase === 'bid1') {
      if (bid.action !== 'take' && bid.action !== 'pass') throw new Error('Invalid bid action');
      st.bidHistory.push({ round: 1, seat, action: bid.action, trumpSuit: bid.action === 'take' ? suitOf(st.candidateCard) : null });
      if (bid.action === 'take') {
        const ts = suitOf(st.candidateCard);
        st.moveLog.push(`S${seat}: Prendre ${SUIT_SYMBOLS[ts]}`);
        completeClassiqueDeal(st, seat, ts);
        st.seq = (st.seq || 0) + 1;
        return st;
      }
      st.moveLog.push(`S${seat}: Pass`);
      st.passCount++;
      if (st.passCount >= 4) {
        st.phase = 'bid2';
        st.bidRound = 2;
        st.passCount = 0;
        st.turn = (st.dealer + 1) & 3;
      } else {
        st.turn = (seat + 1) & 3;
      }
      st.seq = (st.seq || 0) + 1;
      return st;
    }
    if (st.phase === 'bid2') {
      const banned = suitOf(st.candidateCard);
      if (bid.action === 'choose') {
        if (!Number.isInteger(bid.trumpSuit) || bid.trumpSuit === banned || bid.trumpSuit < 0 || bid.trumpSuit > 3) {
          throw new Error('Invalid round-2 trump suit');
        }
        st.bidHistory.push({ round: 2, seat, action: 'choose', trumpSuit: bid.trumpSuit });
        st.moveLog.push(`S${seat}: Choose ${SUIT_SYMBOLS[bid.trumpSuit]}`);
        completeClassiqueDeal(st, seat, bid.trumpSuit);
        st.seq = (st.seq || 0) + 1;
        return st;
      }
      if (bid.action !== 'pass') throw new Error('Invalid bid action');
      st.bidHistory.push({ round: 2, seat, action: 'pass', trumpSuit: null });
      st.moveLog.push(`S${seat}: Pass`);
      st.passCount++;
      if (st.passCount >= 4) {
        st.phase = 'redeal';
        st.roundOutcome = { redeal: true, deltas: [0, 0], rawPoints: [0, 0], belotePoints: [0, 0], annoncePoints: [0, 0], totalPoints: [0, 0] };
      } else {
        st.turn = (seat + 1) & 3;
      }
      st.seq = (st.seq || 0) + 1;
      return st;
    }
    if (st.phase === 'coincheBid') {
      if (bid.action === 'pass') {
        st.bidHistory.push({ seat, action: 'pass' });
        st.moveLog.push(`S${seat}: Pass`);
        st.passCount++;
        const needed = st.highestBid ? 3 : 4;
        if (st.highestBid && st.highestBid.multiplier === 2 && st.passCount >= 2) {
          // Declaring team declined to Surcoinche
          finalizeCoincheAuction(st);
        } else if (st.passCount >= needed) {
          if (!st.highestBid) {
            st.phase = 'redeal';
            st.roundOutcome = { redeal: true, deltas: [0, 0], rawPoints: [0, 0], belotePoints: [0, 0], annoncePoints: [0, 0], totalPoints: [0, 0] };
          } else {
            finalizeCoincheAuction(st);
          }
        } else if (st.highestBid && st.highestBid.multiplier === 2) {
          // Let declaring team's partner respond before finalizing
          st.turn = partnerOf(seat);
        } else {
          st.turn = (seat + 1) & 3;
        }
        st.seq = (st.seq || 0) + 1;
        return st;
      }
      if (bid.action === 'bid') {
        if (st.highestBid && (st.highestBid.multiplier > 1 || bid.value <= st.highestBid.value)) {
          throw new Error('Coinche bid must exceed current bid');
        }
        if (!COINCHE_VALUES.includes(bid.value)) throw new Error('Invalid Coinche bid value');
        const tp = bid.type === 'ta' || bid.type === 'sa' ? bid.type : 'suit';
        const ts = tp === 'suit' ? bid.trumpSuit : null;
        if (tp === 'suit' && (!Number.isInteger(ts) || ts < 0 || ts > 3)) {
          throw new Error('Invalid Coinche trump suit');
        }
        st.highestBid = { seat, value: bid.value, type: tp, trumpSuit: ts, multiplier: 1, coinchedBy: null, surcoinchedBy: null };
        st.bidHistory.push({ seat, action: 'bid', value: bid.value, type: tp, trumpSuit: ts });
        st.moveLog.push(`S${seat}: ${bid.value >= 250 ? 'Capot' : bid.value} ${tp === 'ta' ? 'TA' : tp === 'sa' ? 'SA' : SUIT_SYMBOLS[ts]}`);
        st.passCount = 0;
        st.turn = (seat + 1) & 3;
        st.seq = (st.seq || 0) + 1;
        return st;
      }
      if (bid.action === 'coinche') {
        if (!st.highestBid || st.highestBid.multiplier !== 1 || teamOf(st.highestBid.seat) === teamOf(seat)) {
          throw new Error('Illegal Coinche');
        }
        st.highestBid.multiplier = 2;
        st.highestBid.coinchedBy = seat;
        st.bidHistory.push({ seat, action: 'coinche' });
        st.moveLog.push(`S${seat}: Coinche (×2)`);
        st.passCount = 0;
        // Let declaring team respond (first member on declaring team)
        st.turn = st.highestBid.seat;
        st.seq = (st.seq || 0) + 1;
        return st;
      }
      if (bid.action === 'surcoinche') {
        if (!st.highestBid || st.highestBid.multiplier !== 2 || teamOf(st.highestBid.seat) !== teamOf(seat)) {
          throw new Error('Illegal Surcoinche');
        }
        st.highestBid.multiplier = 4;
        st.highestBid.surcoinchedBy = seat;
        st.bidHistory.push({ seat, action: 'surcoinche' });
        st.moveLog.push(`S${seat}: Surcoinche (×4)`);
        finalizeCoincheAuction(st);
        st.seq = (st.seq || 0) + 1;
        return st;
      }
    }
    throw new Error('Invalid bid action');
  }

  function finalizeCoincheAuction(st) {
    const hb = st.highestBid;
    st.taker = hb.seat;
    st.contract = {
      variant: 'coinche',
      type: hb.type,
      trumpSuit: hb.trumpSuit,
      bidValue: hb.value,
      multiplier: hb.multiplier,
      coinchedBy: hb.coinchedBy,
      surcoinchedBy: hb.surcoinchedBy
    };
    const bel = detectBelote(st.hands, st.contract);
    st.beloteOwner = bel.owner;
    st.beloteSuit = bel.suit;
    st.beloteStage = 0;
    st.belotePoints = [0, 0];
    st.phase = 'play';
    st.trickNumber = 1;
    st.turn = (st.dealer + 1) & 3;
    st.currentTrick = [];
    if (st.rules.allowAnnonces) resolveAnnonces(st);
  }

  function getTrickWinnerSoFar(trick, contract) {
    if (!trick.length) return { seat: -1, card: -1, power: -999, hasTrump: false, bestTrumpRank: -1 };
    const leadSuit = suitOf(trick[0].card);
    let bestSeat = trick[0].seat;
    let bestCard = trick[0].card;
    let bestPow = trickPower(trick[0].card, contract, leadSuit);
    let hasTrump = isTrumpCard(trick[0].card, contract);
    let bestTrumpRank = hasTrump ? TRUMP_RANK[faceOf(trick[0].card)] : -1;
    for (let i = 1; i < trick.length; i++) {
      const p = trick[i];
      const pw = trickPower(p.card, contract, leadSuit);
      if (pw > bestPow) {
        bestPow = pw; bestSeat = p.seat; bestCard = p.card;
      }
      if (isTrumpCard(p.card, contract) && (contract.type !== 'ta' || suitOf(p.card) === leadSuit)) {
        const tr = TRUMP_RANK[faceOf(p.card)];
        hasTrump = true;
        if (tr > bestTrumpRank) bestTrumpRank = tr;
      }
    }
    return { seat: bestSeat, card: bestCard, power: bestPow, hasTrump, bestTrumpRank };
  }

  // Official FFB Belote Legal Plays:
  //   1. Must follow lead suit.
  //   2. If lead suit is trump (or in TA any lead suit), must overtrump (monter) if holding a higher trump.
  //   3. If void in lead suit (suit-trump mode):
  //      - Partner currently winning: free discard (no forced trump!). Optional strict rule enforces overtrump only if choosing trump.
  //      - Opponent currently winning: MUST trump; if trump already played, MUST overtrump if possible (else play lower trump).
  function getLegalPlays(state, seat) {
    if (state.phase !== 'play') return [];
    const s = seat != null ? seat : state.turn;
    const hand = state.hands[s];
    if (!hand || !hand.length) return [];
    const trick = state.currentTrick;
    if (!trick.length) return hand.slice();

    const contract = state.contract;
    const leadSuit = suitOf(trick[0].card);
    const ofLead = hand.filter(c => suitOf(c) === leadSuit);
    const status = getTrickWinnerSoFar(trick, contract);

    // Sans Atout: pure follow suit
    if (!contract || contract.type === 'sa') {
      return ofLead.length ? ofLead : hand.slice();
    }

    // Tout Atout: every led suit acts as trump -> follow & must overtrump led suit if possible
    if (contract.type === 'ta') {
      if (!ofLead.length) return hand.slice();
      const over = ofLead.filter(c => TRUMP_RANK[faceOf(c)] > status.bestTrumpRank);
      return over.length ? over : ofLead;
    }

    // Single-trump suit contract
    const tSuit = contract.trumpSuit;
    if (leadSuit === tSuit) {
      if (!ofLead.length) return hand.slice();
      const over = ofLead.filter(c => TRUMP_RANK[faceOf(c)] > status.bestTrumpRank);
      return over.length ? over : ofLead;
    }

    // Non-trump led: must follow suit if held
    if (ofLead.length) return ofLead;

    // Void in led suit
    const myTrumps = hand.filter(c => suitOf(c) === tSuit);
    const nonTrumps = hand.filter(c => suitOf(c) !== tSuit);
    const partnerWinning = status.seat >= 0 && teamOf(status.seat) === teamOf(s);

    if (partnerWinning) {
      // Master Partner rule: free to discard or trump
      if (state.rules.mandatoryOvertrumpSub && status.hasTrump && myTrumps.length) {
        const over = myTrumps.filter(c => TRUMP_RANK[faceOf(c)] > status.bestTrumpRank);
        if (over.length) return nonTrumps.concat(over);
      }
      return hand.slice();
    }

    // Opponent currently winning: MUST trump if holding any trump
    if (!myTrumps.length) return hand.slice();
    if (!status.hasTrump) return myTrumps;
    const over = myTrumps.filter(c => TRUMP_RANK[faceOf(c)] > status.bestTrumpRank);
    return over.length ? over : myTrumps;
  }

  function applyPlay(state, seat, card) {
    const st = cloneState(state);
    if (st.phase !== 'play') throw new Error('Not in play phase');
    if (seat !== st.turn) throw new Error('Not seat turn');
    const legal = getLegalPlays(st, seat);
    if (!legal.includes(card)) throw new Error('Illegal play: ' + card);

    const hand = st.hands[seat];
    const idx = hand.indexOf(card);
    hand.splice(idx, 1);
    st.handCounts[seat] = hand.length;
    st.playedCards.push(card);

    // Track observed void suits for fair AI deduction
    if (st.currentTrick.length > 0) {
      const leadSuit = suitOf(st.currentTrick[0].card);
      if (suitOf(card) !== leadSuit) {
        if (!st.voidSuits[seat].includes(leadSuit)) st.voidSuits[seat].push(leadSuit);
        // Also void in trump if opponent was winning and player didn't trump
        if (st.contract.type === 'suit' && suitOf(card) !== st.contract.trumpSuit) {
          const cur = getTrickWinnerSoFar(st.currentTrick, st.contract);
          if (teamOf(cur.seat) !== teamOf(seat) && !st.voidSuits[seat].includes(st.contract.trumpSuit)) {
            st.voidSuits[seat].push(st.contract.trumpSuit);
          }
        }
      }
    }

    // Belote / Rebelote announcement when owner plays trump K or Q
    let announced = '';
    if (st.beloteOwner === seat && st.beloteSuit != null && suitOf(card) === st.beloteSuit) {
      const f = faceOf(card);
      if (f === 11 || f === 12) {
        st.beloteStage++;
        if (st.beloteStage === 1) {
          announced = 'Belote';
          st.belotePoints[teamOf(seat)] = BELOTE_BONUS;
        } else if (st.beloteStage === 2) {
          announced = 'Rebelote';
          st.belotePoints[teamOf(seat)] = BELOTE_BONUS;
        }
      }
    }

    st.currentTrick.push({ seat, card });
    const label = PC ? PC.cardLabel(card) : String(card);
    st.moveLog.push(`T${st.trickNumber} S${seat}: ${label}${announced ? ' (' + announced + '!)' : ''}`);

    if (st.currentTrick.length < 4) {
      st.turn = (seat + 1) & 3;
      st.seq = (st.seq || 0) + 1;
      return st;
    }

    // Resolve completed trick
    const leadSeat = st.currentTrick[0].seat;
    const winInfo = getTrickWinnerSoFar(st.currentTrick, st.contract);
    const winner = winInfo.seat;
    const winTeam = teamOf(winner);
    let pts = 0;
    for (const p of st.currentTrick) pts += cardPoints(p.card, st.contract);
    const isLastTrick = st.trickNumber >= 8;
    if (isLastTrick) pts += DIX_DE_DER;

    st.tricks.push({
      leader: leadSeat,
      winner,
      points: pts,
      plays: st.currentTrick.map(p => ({ seat: p.seat, card: p.card }))
    });
    st.tricksWonCount[winTeam]++;
    st.rawPoints[winTeam] += pts;
    st.lastTrickWinner = winner;
    st.currentTrick = [];

    if (isLastTrick || st.handCounts[winner] === 0) {
      finalizeRound(st);
    } else {
      st.trickNumber++;
      st.turn = winner;
    }
    st.seq = (st.seq || 0) + 1;
    return st;
  }

  // Unified idempotent / seq-ordered / epoch-guarded action dispatcher (guards run BEFORE phase checks)
  function applyAction(state, action) {
    if (!state || !action || typeof action !== 'object') return state;
    const reqId = action.reqId != null ? String(action.reqId) : null;
    if (reqId && Array.isArray(state.appliedReqIds) && state.appliedReqIds.includes(reqId)) {
      return state;
    }
    if (action.seq != null) {
      if (!Number.isInteger(action.seq) || action.seq < (state.seq || 0)) return state;
    }
    if (action.controllerEpoch != null) {
      if (!Number.isInteger(action.controllerEpoch) || action.controllerEpoch < (state.controllerEpoch || 0)) return state;
    }
    if (state.phase === 'roundEnd' || state.phase === 'redeal') {
      throw new Error('Round already ended');
    }
    const seat = action.seat != null ? action.seat : state.turn;
    if (!Number.isInteger(seat) || seat < 0 || seat > 3) {
      throw new Error('Invalid actor seat');
    }
    let next;
    if (action.kind === 'bid') {
      next = applyBid(state, seat, action.bid);
    } else if (action.kind === 'play') {
      next = applyPlay(state, seat, action.card);
    } else {
      throw new Error('Unknown action kind');
    }
    if (reqId) {
      next.appliedReqIds = (Array.isArray(state.appliedReqIds) ? state.appliedReqIds.slice(-63) : []).concat([reqId]);
    }
    return next;
  }

  function bumpEpoch(state) {
    const st = cloneState(state);
    st.controllerEpoch = (st.controllerEpoch || 0) + 1;
    st.seq = (st.seq || 0) + 1;
    return st;
  }

  function scoreRoundOutcome(rawPoints, tricksWonCount, belotePoints, annoncePoints, contract, taker, litigePool) {
    const takerTeam = teamOf(taker);
    const defTeam = 1 - takerTeam;
    const rawT = rawPoints[takerTeam];
    const rawD = rawPoints[defTeam];
    const belT = belotePoints[takerTeam];
    const belD = belotePoints[defTeam];
    const annT = annoncePoints[takerTeam];
    const annD = annoncePoints[defTeam];
    const allAnn = annT + annD;
    const isCapotTaker = tricksWonCount[takerTeam] === 8;
    const isCapotDef = tricksWonCount[defTeam] === 8;

    const deltas = [0, 0];
    let nextLitige = litigePool || 0;
    let status = 'made'; // 'made' | 'chute' | 'litige' | 'capot'

    if (contract.variant === 'coinche') {
      const val = contract.bidValue;
      const mult = contract.multiplier || 1;
      const totalT = rawT + belT + annT;
      const totalD = rawD + belD + annD;
      const needCapot = val >= 250;
      const made = needCapot ? isCapotTaker : (totalT >= val && totalT > totalD);

      if (made) {
        status = isCapotTaker ? 'capot' : 'made';
        if (mult > 1) {
          const base = needCapot ? 250 : 162;
          deltas[takerTeam] = (base + val) * mult + belT + annT;
          deltas[defTeam] = belD;
        } else {
          const baseT = isCapotTaker ? CAPOT_POINTS : rawT;
          deltas[takerTeam] = baseT + val + belT + annT;
          deltas[defTeam] = isCapotTaker ? belD : (rawD + belD);
        }
      } else {
        status = isCapotDef ? 'capot' : 'chute';
        const base = needCapot ? 250 : 162;
        deltas[defTeam] = (base + val) * mult + belD + allAnn;
        deltas[takerTeam] = belT; // Belote-Rebelote always preserved!
      }
      deltas[0] = normZero(deltas[0]);
      deltas[1] = normZero(deltas[1]);
      return {
        status,
        made,
        takerTeam,
        defTeam,
        isCapotTaker,
        isCapotDef,
        deltas,
        rawPoints: rawPoints.slice(),
        belotePoints: belotePoints.slice(),
        annoncePoints: annoncePoints.slice(),
        totalPoints: [rawPoints[0] + belotePoints[0] + annoncePoints[0], rawPoints[1] + belotePoints[1] + annoncePoints[1]],
        litigeAwarded: 0,
        nextLitige: 0
      };
    }

    // Classique FFB Belote scoring
    const totalT = rawT + belT + annT;
    const totalD = rawD + belD + annD;

    if (isCapotTaker) {
      status = 'capot';
      deltas[takerTeam] = CAPOT_POINTS + belT + annT + nextLitige;
      deltas[defTeam] = belD;
      const litigeAwarded = nextLitige;
      nextLitige = 0;
      return {
        status, made: true, takerTeam, defTeam, isCapotTaker: true, isCapotDef: false,
        deltas, rawPoints: rawPoints.slice(), belotePoints: belotePoints.slice(), annoncePoints: annoncePoints.slice(),
        totalPoints: [rawPoints[0] + belotePoints[0] + annoncePoints[0], rawPoints[1] + belotePoints[1] + annoncePoints[1]],
        litigeAwarded, nextLitige
      };
    }

    if (isCapotDef) {
      status = 'chute';
      deltas[defTeam] = CAPOT_POINTS + belD + allAnn + nextLitige;
      deltas[takerTeam] = belT; // Belote preserved!
      const litigeAwarded = nextLitige;
      nextLitige = 0;
      return {
        status, made: false, takerTeam, defTeam, isCapotTaker: false, isCapotDef: true,
        deltas, rawPoints: rawPoints.slice(), belotePoints: belotePoints.slice(), annoncePoints: annoncePoints.slice(),
        totalPoints: [rawPoints[0] + belotePoints[0] + annoncePoints[0], rawPoints[1] + belotePoints[1] + annoncePoints[1]],
        litigeAwarded, nextLitige
      };
    }

    if (totalT > totalD) {
      status = 'made';
      const litigeAwarded = nextLitige;
      deltas[takerTeam] = totalT + litigeAwarded;
      deltas[defTeam] = totalD;
      nextLitige = 0;
      return {
        status, made: true, takerTeam, defTeam, isCapotTaker: false, isCapotDef: false,
        deltas, rawPoints: rawPoints.slice(), belotePoints: belotePoints.slice(), annoncePoints: annoncePoints.slice(),
        totalPoints: [rawPoints[0] + belotePoints[0] + annoncePoints[0], rawPoints[1] + belotePoints[1] + annoncePoints[1]],
        litigeAwarded, nextLitige
      };
    }

    if (totalT === totalD) {
      // Litige (81-81 tie): defenders score immediately, taker's share goes to litigePool
      status = 'litige';
      deltas[defTeam] = totalD;
      deltas[takerTeam] = belT; // Keep Belote points safely
      nextLitige = nextLitige + (totalT - belT);
      return {
        status, made: false, takerTeam, defTeam, isCapotTaker: false, isCapotDef: false,
        deltas, rawPoints: rawPoints.slice(), belotePoints: belotePoints.slice(), annoncePoints: annoncePoints.slice(),
        totalPoints: [rawPoints[0] + belotePoints[0] + annoncePoints[0], rawPoints[1] + belotePoints[1] + annoncePoints[1]],
        litigeAwarded: 0, nextLitige
      };
    }

    // Chute / Dedans: defenders take all 162 + all annonces + litigePool; taker keeps ONLY Belote!
    status = 'chute';
    const litigeAwarded = nextLitige;
    deltas[defTeam] = 162 + belD + allAnn + litigeAwarded;
    deltas[takerTeam] = belT;
    nextLitige = 0;
    return {
      status, made: false, takerTeam, defTeam, isCapotTaker: false, isCapotDef: false,
      deltas, rawPoints: rawPoints.slice(), belotePoints: belotePoints.slice(), annoncePoints: annoncePoints.slice(),
      totalPoints: [rawPoints[0] + belotePoints[0] + annoncePoints[0], rawPoints[1] + belotePoints[1] + annoncePoints[1]],
      litigeAwarded, nextLitige
    };
  }

  function finalizeRound(st) {
    const out = scoreRoundOutcome(
      st.rawPoints, st.tricksWonCount, st.belotePoints, st.annoncePoints,
      st.contract, st.taker, st.litigePool
    );
    st.roundOutcome = out;
    st.scores[0] = normZero(st.scores[0] + out.deltas[0]);
    st.scores[1] = normZero(st.scores[1] + out.deltas[1]);
    st.litigePool = out.nextLitige;
    st.phase = 'roundEnd';
    if (st.scores[0] >= st.rules.targetScore || st.scores[1] >= st.rules.targetScore) {
      if (st.scores[0] !== st.scores[1]) {
        st.matchWinner = st.scores[0] > st.scores[1] ? 0 : 1;
      }
    }
  }

  // Strict vision isolation: NEVER leak other seats' hidden hands, seed, initialDeal, or undealt stock
  function visibleState(state, viewerSeat) {
    const v = Number.isInteger(viewerSeat) && viewerSeat >= 0 && viewerSeat <= 3 ? viewerSeat : -1;
    const isEnd = state.phase === 'roundEnd' || state.phase === 'redeal';
    const safeHands = [[], [], [], []];
    for (let s = 0; s < 4; s++) {
      safeHands[s] = (s === v || isEnd) ? state.hands[s].slice() : [];
    }
    const safeAnnonces = Array.isArray(state.annonces)
      ? state.annonces.map((a, s) => {
          if (!a) return null;
          if (isEnd || s === v) return Object.assign({}, a, { cards: Array.isArray(a.cards) ? a.cards.slice() : [] });
          if (state.annonceResolved && state.annonceWinnerTeam === teamOf(s)) {
            return { kind: a.kind, value: a.value, total: a.total, highRank: a.highRank, isTrump: a.isTrump, cards: [] };
          }
          return null;
        })
      : [null, null, null, null];
    return {
      rules: Object.assign({}, state.rules),
      phase: state.phase,
      roundNumber: state.roundNumber,
      dealer: state.dealer,
      turn: state.turn,
      viewerSeat: v,
      hands: safeHands,
      handCounts: state.handCounts ? state.handCounts.slice() : state.hands.map(h => h.length),
      stockCount: state.stock ? state.stock.length : 0,
      candidateCard: state.candidateCard != null ? state.candidateCard : null,
      bidRound: state.bidRound,
      bidHistory: state.bidHistory.map(b => Object.assign({}, b)),
      highestBid: state.highestBid ? Object.assign({}, state.highestBid) : null,
      contract: state.contract ? Object.assign({}, state.contract) : null,
      taker: state.taker,
      trickNumber: state.trickNumber,
      currentTrick: state.currentTrick.map(t => ({ seat: t.seat, card: t.card })),
      tricks: state.tricks.map(tr => ({
        leader: tr.leader, winner: tr.winner, points: tr.points,
        plays: tr.plays.map(p => ({ seat: p.seat, card: p.card }))
      })),
      tricksWonCount: state.tricksWonCount.slice(),
      rawPoints: state.rawPoints.slice(),
      lastTrickWinner: state.lastTrickWinner != null ? state.lastTrickWinner : null,
      voidSuits: state.voidSuits.map(vs => vs.slice()),
      playedCards: state.playedCards.slice(),
      beloteOwner: state.beloteStage > 0 || isEnd ? state.beloteOwner : (state.beloteOwner === v ? v : null),
      beloteSuit: state.beloteStage > 0 || isEnd ? state.beloteSuit : (state.beloteOwner === v ? state.beloteSuit : null),
      beloteStage: state.beloteStage,
      belotePoints: state.belotePoints.slice(),
      annonces: safeAnnonces,
      annonceWinnerTeam: state.annonceWinnerTeam != null ? state.annonceWinnerTeam : null,
      annoncePoints: state.annoncePoints.slice(),
      annonceResolved: Boolean(state.annonceResolved),
      scores: state.scores.slice(),
      litigePool: state.litigePool,
      roundOutcome: state.roundOutcome ? Object.assign({}, state.roundOutcome, {
        deltas: state.roundOutcome.deltas ? state.roundOutcome.deltas.slice() : [0, 0],
        rawPoints: state.roundOutcome.rawPoints ? state.roundOutcome.rawPoints.slice() : [0, 0],
        belotePoints: state.roundOutcome.belotePoints ? state.roundOutcome.belotePoints.slice() : [0, 0],
        annoncePoints: state.roundOutcome.annoncePoints ? state.roundOutcome.annoncePoints.slice() : [0, 0],
        totalPoints: state.roundOutcome.totalPoints ? state.roundOutcome.totalPoints.slice() : [0, 0]
      }) : null,
      moveLog: Array.isArray(state.moveLog) ? state.moveLog.slice() : [],
      puzzleId: state.puzzleId || null,
      cryptoVerified: Boolean(state.cryptoVerified),
      matchWinner: state.matchWinner != null ? state.matchWinner : null,
      seq: Number.isInteger(state.seq) ? state.seq : 0,
      controllerEpoch: Number.isInteger(state.controllerEpoch) ? state.controllerEpoch : 0,
      syncEpoch: Number.isInteger(state.syncEpoch) ? state.syncEpoch : 0
    };
  }

  function serializeRecord(state) {
    const code = c => PC ? PC.cardCode(c) : String(c);
    const deal = state.initialDeal;
    const payload = {
      format: 'BELOTE-RECORD',
      version: 1,
      rules: state.rules,
      dealer: deal ? deal.dealer : state.dealer,
      initialScores: deal ? deal.initialScores : [0, 0],
      initialLitige: deal ? deal.initialLitige : 0,
      hands: deal ? deal.hands.map(h => h.map(code)) : state.hands.map(h => h.map(code)),
      stock: deal ? deal.stock.map(code) : [],
      candidateCard: deal && deal.candidateCard != null ? code(deal.candidateCard) : null,
      bids: state.bidHistory,
      plays: state.tricks.flatMap(tr => tr.plays.map(p => ({ s: p.seat, c: code(p.card) })))
        .concat(state.currentTrick.map(p => ({ s: p.seat, c: code(p.card) })))
    };
    return 'BELOTE-RECORD v1\n' + JSON.stringify(payload, null, 2);
  }

  function parseRecord(text) {
    if (typeof text !== 'string') throw new Error('Empty record');
    const trimmed = text.trim();
    const lines = trimmed.split(/\r?\n/);
    if (!lines[0].startsWith('BELOTE-RECORD v1')) throw new Error('Expected BELOTE-RECORD v1 header');
    const jsonText = lines.slice(1).join('\n').trim();
    let data;
    try {
      data = JSON.parse(jsonText);
    } catch {
      throw new Error('Malformed BELOTE-RECORD JSON');
    }
    const decode = s => {
      const id = PC ? PC.parseCard(s) : Number(s);
      if (!Number.isInteger(id) || id < 0 || id > 51) throw new Error('Invalid card code: ' + s);
      return id;
    };
    if (!data || !Array.isArray(data.hands) || data.hands.length !== 4) {
      throw new Error('Invalid BELOTE-RECORD hands');
    }
    const hands = data.hands.map(h => h.map(decode));
    const stock = Array.isArray(data.stock) ? data.stock.map(decode) : [];
    const candidateCard = data.candidateCard != null ? decode(data.candidateCard) : null;
    let st = createGameState({
      rules: sanitizeRules(data.rules),
      dealer: Number.isInteger(data.dealer) ? data.dealer : 0,
      hands,
      stock,
      candidateCard,
      scores: Array.isArray(data.initialScores) ? data.initialScores : [0, 0],
      litigePool: safeNonNegInt(data.initialLitige, 0)
    });
    if (Array.isArray(data.bids)) {
      for (const b of data.bids) {
        if (st.phase === 'play' || st.phase === 'roundEnd' || st.phase === 'redeal') break;
        st = applyBid(st, b.seat, b);
      }
    }
    if (Array.isArray(data.plays)) {
      for (const p of data.plays) {
        if (st.phase !== 'play') break;
        st = applyPlay(st, p.s, decode(p.c));
      }
    }
    return st;
  }

  // Helper to construct a 100% card-conserving, 162-point-exact puzzle state
  function makePlayPuzzle(def) {
    const parse = c => PC.parseCard(c);
    const rules = sanitizeRules(def.rules || { variant: 'classique', targetScore: 1000, allowAnnonces: false });
    const contract = Object.assign({ variant: rules.variant, bidValue: rules.variant === 'coinche' ? 100 : 82, multiplier: 1, coinchedBy: null, surcoinchedBy: null }, def.contract);
    const hands = def.hands.map(h => h.map(parse));
    const currentTrick = (def.currentTrick || []).map(t => ({ seat: t.seat, card: parse(t.card) }));

    // Build exact remaining playedCards so total deck === 32 unique cards and points sum === 162
    const used = new Set();
    for (const h of hands) for (const c of h) used.add(c);
    for (const t of currentTrick) used.add(t.card);
    const remCards = buildDeck().filter(c => !used.has(c));
    const playedTricksCount = Math.floor(remCards.length / 4);
    const tricks = [];
    let rawNS = 0, rawEW = 0;
    const nsTricksTarget = def.nsTricksWon != null ? def.nsTricksWon : Math.ceil(playedTricksCount / 2);
    for (let i = 0; i < playedTricksCount; i++) {
      const slice = remCards.slice(i * 4, i * 4 + 4);
      const winTeam = i < nsTricksTarget ? 0 : 1;
      const pts = sumPoints(slice, contract);
      if (winTeam === 0) rawNS += pts; else rawEW += pts;
      tricks.push({
        leader: winTeam,
        winner: winTeam,
        points: pts,
        plays: slice.map((card, k) => ({ seat: k, card }))
      });
    }
    if (def.overrideRaw) {
      rawNS = def.overrideRaw[0];
      rawEW = def.overrideRaw[1];
    }

    const bel = detectBelote(hands, contract);
    const st = {
      rules,
      phase: 'play',
      roundNumber: 1,
      dealer: 3,
      turn: def.turn != null ? def.turn : 0,
      hands,
      handCounts: hands.map(h => h.length),
      stock: [],
      candidateCard: null,
      bidRound: 1,
      bidHistory: [],
      passCount: 0,
      highestBid: rules.variant === 'coinche' ? { seat: def.taker || 0, value: contract.bidValue, type: contract.type, trumpSuit: contract.trumpSuit, multiplier: contract.multiplier } : null,
      contract,
      taker: def.taker != null ? def.taker : 0,
      trickNumber: playedTricksCount + 1,
      currentTrick,
      tricks,
      tricksWonCount: [nsTricksTarget, playedTricksCount - nsTricksTarget],
      rawPoints: [rawNS, rawEW],
      lastTrickWinner: tricks.length ? tricks[tricks.length - 1].winner : null,
      voidSuits: def.voidSuits ? def.voidSuits.map(x => x.slice()) : [[], [], [], []],
      playedCards: remCards.concat(currentTrick.map(t => t.card)),
      beloteOwner: def.beloteOwner != null ? def.beloteOwner : bel.owner,
      beloteSuit: def.beloteSuit != null ? def.beloteSuit : bel.suit,
      beloteStage: def.beloteStage || 0,
      belotePoints: def.belotePoints ? def.belotePoints.slice() : [0, 0],
      annonces: [null, null, null, null],
      annonceWinnerTeam: null,
      annoncePoints: [0, 0],
      annonceResolved: true,
      scores: [0, 0],
      litigePool: 0,
      roundOutcome: null,
      moveLog: [],
      initialDeal: null,
      puzzleId: def.id,
      cryptoVerified: false,
      matchWinner: null,
      seed: 100,
      seq: 0,
      controllerEpoch: 0,
      syncEpoch: 0,
      appliedReqIds: []
    };
    return st;
  }

  function makeBidPuzzle(def) {
    const parse = c => PC.parseCard(c);
    const rules = sanitizeRules(def.rules || { variant: 'classique', targetScore: 1000 });
    const hands = def.hands.map(h => h.map(parse));
    const candidateCard = def.candidateCard ? parse(def.candidateCard) : null;
    const used = new Set();
    for (const h of hands) for (const c of h) used.add(c);
    if (candidateCard != null) used.add(candidateCard);
    const stock = buildDeck().filter(c => !used.has(c));
    const st = createGameState({
      rules,
      dealer: 3,
      hands,
      stock,
      candidateCard,
      scores: [0, 0]
    });
    st.phase = def.phase || 'bid1';
    st.bidRound = def.phase === 'bid2' ? 2 : 1;
    st.turn = 0;
    if (def.highestBid) {
      st.highestBid = Object.assign({}, def.highestBid);
      st.passCount = 0;
    }
    st.puzzleId = def.id;
    return st;
  }

  // 10 Classic Belote & Coinche Tactical Puzzles (strictly 32 unique cards, 162 pts conservation)
  const PUZZLES = [
    {
      id: 'p01-take-j9',
      titleKey: 'pz1Title',
      descKey: 'pz1Desc',
      hintKey: 'pz1Hint',
      build: () => makeBidPuzzle({
        id: 'p01-take-j9',
        phase: 'bid1',
        candidateCard: 'H9',
        hands: [
          ['HJ', 'HA', 'H10', 'SA', 'CA'],
          ['S10', 'SK', 'SQ', 'D8', 'C7'],
          ['HK', 'H8', 'S9', 'DA', 'C10'],
          ['HQ', 'H7', 'D10', 'CK', 'C8']
        ]
      })
    },
    {
      id: 'p02-pass-weak',
      titleKey: 'pz2Title',
      descKey: 'pz2Desc',
      hintKey: 'pz2Hint',
      build: () => makeBidPuzzle({
        id: 'p02-pass-weak',
        phase: 'bid1',
        candidateCard: 'C7',
        hands: [
          ['D7', 'D8', 'H7', 'H8', 'S7'],
          ['CJ', 'C9', 'CA', 'SA', 'DA'],
          ['CK', 'CQ', 'S10', 'H10', 'D10'],
          ['C10', 'C8', 'SK', 'HK', 'DK']
        ]
      })
    },
    {
      id: 'p03-round2-spades',
      titleKey: 'pz3Title',
      descKey: 'pz3Desc',
      hintKey: 'pz3Hint',
      build: () => makeBidPuzzle({
        id: 'p03-round2-spades',
        phase: 'bid2',
        candidateCard: 'D7',
        hands: [
          ['SJ', 'S9', 'SA', 'SQ', 'CA'],
          ['H10', 'HK', 'C9', 'C8', 'D8'],
          ['S10', 'SK', 'HA', 'CK', 'D9'],
          ['S8', 'S7', 'H8', 'C7', 'D10']
        ]
      })
    },
    {
      id: 'p04-must-overtrump',
      titleKey: 'pz4Title',
      descKey: 'pz4Desc',
      hintKey: 'pz4Hint',
      build: () => makePlayPuzzle({
        id: 'p04-must-overtrump',
        contract: { type: 'suit', trumpSuit: 2 },
        taker: 0,
        turn: 0,
        nsTricksWon: 2,
        currentTrick: [{ seat: 2, card: 'C7' }, { seat: 3, card: 'H8' }],
        hands: [
          ['HJ', 'H7', 'SA', 'S10'],
          ['H9', 'HQ', 'D9', 'D8'],
          ['H10', 'HK', 'SK'],
          ['HA', 'S9', 'D10']
        ]
      })
    },
    {
      id: 'p05-partner-schmiere',
      titleKey: 'pz5Title',
      descKey: 'pz5Desc',
      hintKey: 'pz5Hint',
      build: () => makePlayPuzzle({
        id: 'p05-partner-schmiere',
        contract: { type: 'suit', trumpSuit: 3 },
        taker: 0,
        turn: 0,
        nsTricksWon: 2,
        currentTrick: [{ seat: 1, card: 'C8' }, { seat: 2, card: 'SJ' }, { seat: 3, card: 'C7' }],
        hands: [
          ['D10', 'D7', 'S7', 'H8'],
          ['HA', 'H10', 'DA'],
          ['S9', 'SQ', 'H7'],
          ['S10', 'SK', 'D9']
        ]
      })
    },
    {
      id: 'p06-belote-keep',
      titleKey: 'pz6Title',
      descKey: 'pz6Desc',
      hintKey: 'pz6Hint',
      build: () => makePlayPuzzle({
        id: 'p06-belote-keep',
        contract: { type: 'suit', trumpSuit: 1 },
        taker: 0,
        turn: 0,
        nsTricksWon: 2,
        currentTrick: [],
        hands: [
          ['DK', 'DQ', 'SA', 'C7'],
          ['DJ', 'D9', 'DA', 'D10'],
          ['S10', 'SK', 'C8', 'C9'],
          ['D8', 'D7', 'HA', 'H10']
        ]
      })
    },
    {
      id: 'p07-draw-trumps',
      titleKey: 'pz7Title',
      descKey: 'pz7Desc',
      hintKey: 'pz7Hint',
      build: () => makePlayPuzzle({
        id: 'p07-draw-trumps',
        contract: { type: 'suit', trumpSuit: 0 },
        taker: 0,
        turn: 0,
        nsTricksWon: 2,
        currentTrick: [],
        hands: [
          ['CJ', 'C9', 'DA', 'D10'],
          ['C10', 'CQ', 'S7', 'H7'],
          ['CA', 'CK', 'DK', 'DQ'],
          ['C8', 'C7', 'S8', 'H8']
        ]
      })
    },
    {
      id: 'p08-dix-de-der',
      titleKey: 'pz8Title',
      descKey: 'pz8Desc',
      hintKey: 'pz8Hint',
      build: () => makePlayPuzzle({
        id: 'p08-dix-de-der',
        contract: { type: 'suit', trumpSuit: 2 },
        taker: 0,
        turn: 0,
        nsTricksWon: 4,
        currentTrick: [],
        hands: [
          ['SA', 'C7'],
          ['S10', 'CK'],
          ['H7', 'C8'],
          ['SK', 'C9']
        ]
      })
    },
    {
      id: 'p09-coinche-double',
      titleKey: 'pz9Title',
      descKey: 'pz9Desc',
      hintKey: 'pz9Hint',
      build: () => makeBidPuzzle({
        id: 'p09-coinche-double',
        rules: { variant: 'coinche', targetScore: 1000 },
        phase: 'coincheBid',
        highestBid: { seat: 3, value: 120, type: 'suit', trumpSuit: 2, multiplier: 1, coinchedBy: null, surcoinchedBy: null },
        hands: [
          ['HJ', 'H9', 'HA', 'SA', 'CA', 'DA', 'H10', 'S10'],
          ['HK', 'HQ', 'S9', 'SK', 'C10', 'CK', 'D10', 'DK'],
          ['H8', 'S8', 'C9', 'CQ', 'D9', 'DQ', 'C8', 'D8'],
          ['H7', 'S7', 'SQ', 'C7', 'D7', 'SJ', 'CJ', 'DJ']
        ]
      })
    },
    {
      id: 'p10-endgame-exact',
      titleKey: 'pz10Title',
      descKey: 'pz10Desc',
      hintKey: 'pz10Hint',
      build: () => makePlayPuzzle({
        id: 'p10-endgame-exact',
        contract: { type: 'suit', trumpSuit: 3 },
        taker: 0,
        turn: 0,
        nsTricksWon: 2,
        currentTrick: [],
        hands: [
          ['SJ', 'DA', 'D10', 'C7'],
          ['S9', 'S10', 'HA', 'H10'],
          ['S8', 'SK', 'H7', 'C8'],
          ['S7', 'SA', 'H8', 'C9']
        ]
      })
    }
  ];

  const api = {
    BELOTE_FACES,
    TRUMP_ORDER_FACES,
    PLAIN_ORDER_FACES,
    SEQ_ORDER_FACES,
    TRUMP_POINTS,
    PLAIN_POINTS,
    TA_POINTS,
    SA_POINTS,
    TRUMP_RANK,
    PLAIN_RANK,
    SEQ_RANK,
    COINCHE_VALUES,
    SUIT_SYMBOLS,
    DIX_DE_DER,
    BELOTE_BONUS,
    CAPOT_POINTS,
    DEFAULT_RULES,
    RULE_PRESETS,
    normZero,
    suitOf,
    faceOf,
    teamOf,
    partnerOf,
    sanitizeRules,
    buildDeck,
    cardPoints,
    isTrumpCard,
    cardOrderRank,
    trickPower,
    sumPoints,
    formatContractShort,
    mulberry32,
    shuffleDeck,
    sortHand,
    cloneState,
    createGameState,
    detectBelote,
    detectHandAnnonces,
    getLegalBids,
    applyBid,
    getTrickWinnerSoFar,
    getLegalPlays,
    applyPlay,
    applyAction,
    bumpEpoch,
    scoreRoundOutcome,
    visibleState,
    sanitizeStateForPlayer: visibleState,
    serializeRecord,
    parseRecord,
    PUZZLES
  };

  root.BeloteCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
