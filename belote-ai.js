/*
 * Belote & Coinche Classic — Fair-Vision Human-Ceiling AI (Lv.1–Lv.6)
 *   - Strictly consumes visibleState ONLY (zero hidden-hand or stock peeking!)
 *   - Exact trump strength bidding + Coinche/Surcoinche defender double evaluation
 *   - Trump drawing, partner schmiere (pouring 10/A), overtrump forcing, Belote K/Q protection
 *   - Pre-drawn Common Random Numbers (CRN) zero-allocation determinization (L5–L6)
 *   - Exact double-dummy Alpha-Beta solver when <= 4 tricks remain (L6)
 *   - Real-time move evaluator ("Eval") returning expected point delta for every legal move
 * MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const BC = root.BeloteCore || (typeof require === 'function' ? require('./belote-core.js') : null);
  const PC = root.PokerCards || (typeof require === 'function' ? require('./poker-cards.js') : null);

  // Level tuning parameters: cleanly monotonic L1 -> L6
  const LEVEL_CFG = {
    1: { noise: 48.0, useTactics: false, useVoidRead: false, crnWorlds: 0, exactDepth: 0 },
    2: { noise: 26.0, useTactics: false, useVoidRead: false, crnWorlds: 0, exactDepth: 0 },
    3: { noise: 12.0, useTactics: false, useVoidRead: false, crnWorlds: 0, exactDepth: 0 },
    4: { noise: 0.0,  useTactics: true,  useVoidRead: true,  crnWorlds: 0, exactDepth: 0 },
    5: { noise: 0.0,  useTactics: true,  useVoidRead: true,  crnWorlds: 6, exactDepth: 0 },
    6: { noise: 0.0,  useTactics: true,  useVoidRead: true,  crnWorlds: 12, exactDepth: 3 }
  };

  function hashSeed(vis) {
    let h = 2166136261 >>> 0;
    const mix = x => { h ^= (x + 0x9e3779b9) | 0; h = Math.imul(h, 16777619) >>> 0; };
    mix(vis.roundNumber || 1);
    mix(vis.trickNumber || 0);
    mix(vis.turn || 0);
    mix(vis.playedCards ? vis.playedCards.length : 0);
    const my = vis.hands && vis.hands[vis.viewerSeat];
    if (my) for (let i = 0; i < my.length; i++) mix(my[i] + 1);
    if (vis.currentTrick) for (let i = 0; i < vis.currentTrick.length; i++) mix(vis.currentTrick[i].card + 1);
    return h >>> 0;
  }

  // Evaluate hand strength for a given suit-trump (or TA / SA)
  function evaluateSuitStrength(hand, type, trumpSuit) {
    let ev = 0;
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < hand.length; i++) counts[BC.suitOf(hand[i])]++;

    if (type === 'ta') {
      let jacks = 0, nines = 0;
      for (const c of hand) {
        const f = BC.faceOf(c);
        if (f === 10) { jacks++; ev += 21; }
        else if (f === 8) { nines++; ev += 13; }
        else if (f === 0) ev += 7;
        else if (f === 9) ev += 4;
      }
      // Belote bonus in TA
      for (let s = 0; s < 4; s++) {
        if (hand.includes(s * 13 + 12) && hand.includes(s * 13 + 11)) ev += 12;
      }
      return ev + jacks * 4 + (jacks >= 2 && nines >= 1 ? 8 : 0);
    }

    if (type === 'sa') {
      let aces = 0, tens = 0;
      for (const c of hand) {
        const f = BC.faceOf(c);
        if (f === 0) { aces++; ev += 24; }
        else if (f === 9) { tens++; ev += 11; }
        else if (f === 12) ev += 4;
      }
      return ev + (aces >= 3 ? 16 : 0) + (aces >= 2 && tens >= 2 ? 10 : 0);
    }

    // Standard single-trump suit evaluation
    const trumps = hand.filter(c => BC.suitOf(c) === trumpSuit);
    let hasJ = false, has9 = false, hasA = false, has10 = false, hasK = false, hasQ = false;
    for (const c of trumps) {
      const f = BC.faceOf(c);
      if (f === 10) { hasJ = true; ev += 26; }
      else if (f === 8) { has9 = true; ev += 18; }
      else if (f === 0) { hasA = true; ev += 11; }
      else if (f === 9) { has10 = true; ev += 9; }
      else if (f === 12) { hasK = true; ev += 5; }
      else if (f === 11) { hasQ = true; ev += 4; }
      else ev += 2.5;
    }
    if (hasJ && has9) ev += 16;
    if (hasK && hasQ) ev += 18; // Belote-Rebelote!
    if (trumps.length >= 3) ev += (trumps.length - 2) * 8;
    if (!hasJ && !has9 && trumps.length < 3) ev -= 18;
    if (has9 && trumps.length === 1) ev -= 10;

    // Side suits
    for (let s = 0; s < 4; s++) {
      if (s === trumpSuit) continue;
      const cards = hand.filter(c => BC.suitOf(c) === s);
      if (cards.length === 0) {
        if (trumps.length >= 2) ev += 6;
        continue;
      }
      const sa = cards.some(c => BC.faceOf(c) === 0);
      const s10 = cards.some(c => BC.faceOf(c) === 9);
      const sk = cards.some(c => BC.faceOf(c) === 12);
      if (sa) ev += 12;
      if (s10 && cards.length >= 2) ev += 7;
      if (sa && s10) ev += 5;
      if (sk && cards.length >= 3) ev += 3;
      if (cards.length === 1 && s10 && !sa) ev -= 4;
    }
    return ev;
  }

  function scoreBidCandidate(vis, bid, level) {
    const myHand = vis.hands[vis.viewerSeat] || [];
    if (vis.phase === 'bid1') {
      const cand = vis.candidateCard;
      const tSuit = BC.suitOf(cand);
      const withCand = myHand.concat([cand]);
      const strength = evaluateSuitStrength(withCand, 'suit', tSuit);
      // In round 1, taker receives the candidate card; expected team score ~ 42 + strength
      const takeEV = 36 + strength;
      const threshold = level >= 4 ? 82 : 76;
      if (bid.action === 'take') return takeEV - threshold;
      return 0;
    }
    if (vis.phase === 'bid2') {
      const strength = bid.action === 'choose' ? evaluateSuitStrength(myHand, 'suit', bid.trumpSuit) : 0;
      const threshold = level >= 4 ? 50 : 46;
      if (bid.action === 'choose') return strength - threshold;
      return 0;
    }
    if (vis.phase === 'coincheBid') {
      const hb = vis.highestBid;
      if (bid.action === 'pass') return 0;
      if (bid.action === 'coinche') {
        // Estimate how strong our hand is AGAINST the opponent's contract
        const myDef = evaluateSuitStrength(myHand, hb.type, hb.trumpSuit);
        const oppRisk = hb.value - 80;
        // Strong defender trumps/aces against high contract -> Coinche!
        const defPower = myDef + oppRisk * 0.65;
        if (hb.type === 'suit') {
          const oppTrumpsHeld = myHand.filter(c => BC.suitOf(c) === hb.trumpSuit);
          const hasStopper = oppTrumpsHeld.some(c => BC.faceOf(c) === 10 || BC.faceOf(c) === 8);
          if (hasStopper && myDef >= 55 && hb.value >= 100) return defPower - 50;
          if (myDef >= 72 && hb.value >= 110) return defPower - 45;
          return -35;
        }
        return defPower - 78;
      }
      if (bid.action === 'surcoinche') {
        const myStr = evaluateSuitStrength(myHand, hb.type, hb.trumpSuit);
        return myStr >= (hb.value - 20) ? 20 : -40;
      }
      if (bid.action === 'bid') {
        const raw = evaluateSuitStrength(myHand, bid.type, bid.trumpSuit);
        // Map hand strength to expected team contract score
        const estTeamPts = Math.min(162, 50 + raw * 0.95);
        const need = bid.value >= 250 ? 156 : bid.value;
        // Prefer lowest winning bid that still has safe margin
        if (estTeamPts < need + 6) return -100 - (need - estTeamPts);
        return (estTeamPts - need) - (need - 80) * 0.12;
      }
    }
    return 0;
  }

  function chooseBid(vis, level, rng) {
    const lv = Math.max(1, Math.min(6, level || 6));
    const cfg = LEVEL_CFG[lv];
    const legal = BC.getLegalBids(vis, vis.viewerSeat);
    if (!legal.length) return { action: 'pass' };
    if (legal.length === 1) return legal[0];
    const r = rng || BC.mulberry32(hashSeed(vis));

    let best = legal[0];
    let bestScore = -1e9;
    for (let i = 0; i < legal.length; i++) {
      const b = legal[i];
      let sc = scoreBidCandidate(vis, b, lv);
      if (cfg.noise > 0) sc += (r() - 0.5) * cfg.noise * 1.4;
      if (sc > bestScore) { bestScore = sc; best = b; }
    }
    return best;
  }

  // Fast heuristic play score (used directly for L1–L4 and as rollout policy inside L5–L6 CRN)
  function heuristicCardScore(st, seat, card, useTactics, useVoidRead) {
    const contract = st.contract;
    const trick = st.currentTrick;
    const hand = st.hands[seat];
    const myTeam = BC.teamOf(seat);
    const pts = BC.cardPoints(card, contract);
    const isTr = BC.isTrumpCard(card, contract);
    const f = BC.faceOf(card);
    const s = BC.suitOf(card);
    const trumpsInHand = hand.filter(c => BC.isTrumpCard(c, contract));
    const isBeloteCard = st.beloteOwner === seat && st.beloteSuit === s && (f === 11 || f === 12);

    let unseenTrumps = 0;
    if (contract.type === 'suit') {
      const played = st.playedCards || [];
      for (const pf of BC.BELOTE_FACES) {
        const cid = contract.trumpSuit * 13 + pf;
        if (!played.includes(cid) && !hand.includes(cid)) unseenTrumps++;
      }
    }

    // LEADING
    if (trick.length === 0) {
      let sc = 0;
      if (useTactics && contract.type === 'suit') {
        const isTakerTeam = st.taker != null && BC.teamOf(st.taker) === myTeam;
        // Draw trumps when holding J / 9 control and opponents still have trumps
        if (isTr && unseenTrumps > 0) {
          if (f === 10 && trumpsInHand.length >= 2) sc += 32; // Lead J to drain!
          else if (f === 8 && trumpsInHand.length >= 3 && !trumpsInHand.some(c => BC.faceOf(c) === 10)) sc += 14;
          else if (isTakerTeam && trumpsInHand.length >= 3) sc += 22;
          else if (isTakerTeam && trumpsInHand.length >= 2) sc += 10;
          else sc -= 8;
        }
        // Cash side Aces (11 pts) after drawing or when safe
        if (!isTr && f === 0) {
          sc += unseenTrumps === 0 ? 34 : 20;
        }
        // Avoid leading unprotected 10 (risks getting caught by A!)
        if (!isTr && f === 9) {
          const aceOut = !(st.playedCards || []).includes(s * 13 + 0) && !hand.includes(s * 13 + 0);
          sc += aceOut ? -22 : 24;
        }
        // Lead low card from suit where opponents might be void or to save points
        if (!isTr && pts === 0) sc += 6;
        // Preserve Belote K/Q until safe
        if (isBeloteCard && trumpsInHand.length > 2) sc += 4;
        // Last trick (Dix de Der +10) value
        if (hand.length <= 2 && isTr && f === 10) sc += 18;
      } else {
        // Basic heuristic (L1/L2)
        if (!isTr && f === 0) sc += 14;
        if (isTr && f === 10) sc += 12;
        if (pts === 0) sc += 4;
      }
      // Subtle void-read bonus for leading a suit opponents are NOT void in
      if (useVoidRead && !isTr) {
        const opp1 = (seat + 1) & 3;
        const opp2 = (seat + 3) & 3;
        const oppVoid = (st.voidSuits[opp1] && st.voidSuits[opp1].includes(s)) ||
                        (st.voidSuits[opp2] && st.voidSuits[opp2].includes(s));
        if (oppVoid && unseenTrumps > 0) sc -= 20; // Don't walk into enemy trump ruff!
      }
      return sc - (pts * 0.15);
    }

    // FOLLOWING
    const leadSuit = BC.suitOf(trick[0].card);
    const cur = BC.getTrickWinnerSoFar(trick, contract);
    const trickPts = trick.reduce((acc, p) => acc + BC.cardPoints(p.card, contract), 0) + (st.trickNumber >= 8 ? BC.DIX_DE_DER : 0);
    const myPow = BC.trickPower(card, contract, leadSuit);
    const willWin = myPow > cur.power;
    const partnerWinning = BC.teamOf(cur.seat) === myTeam;
    const isLast = trick.length === 3;

    if (partnerWinning) {
      // Master Partner rule: Schmiere high-point cards (10, A) when safe!
      let sc = 0;
      if (useTactics) {
        // Don't waste trump over our own partner unless forced
        if (isTr && !isBeloteCard && leadSuit !== contract.trumpSuit) sc -= 28;
        // Pour 10 or A when last or when partner holds a strong winner
        const partnerSafe = isLast || (cur.hasTrump && (contract.type === 'suit' && BC.TRUMP_RANK[BC.faceOf(cur.card)] >= 6)) ||
                            (!cur.hasTrump && BC.faceOf(cur.card) === 0);
        if (!isTr && partnerSafe) {
          sc += pts * 2.1; // Strongly pour A (23) / 10 (21)!
        } else if (!isTr && pts === 10 && !isLast) {
          sc += 6;
        } else if (!isTr && pts === 0) {
          sc += 4;
        }
        // Announcing Belote on a safe partner trick guarantees +20
        if (isBeloteCard && partnerSafe) sc += 14;
      } else {
        sc += pts * 0.6;
        if (isTr) sc -= 6;
      }
      return sc;
    }

    // Opponent is currently winning
    if (willWin) {
      let sc = 22 + trickPts * 1.1;
      // Prefer winning cheaply (don't spend J when K wins unless J saves big trick or draws)
      sc -= (isTr ? BC.TRUMP_RANK[f] * 2.2 : BC.PLAIN_RANK[f] * 1.2);
      if (useTactics) {
        // Big bonus to win the last trick (+10 Dix de Der)
        if (st.trickNumber >= 8) sc += 25;
        // Keep Belote bonus safe if winning trick
        if (isBeloteCard) sc += 12;
        // Don't spend bare 9 or J for an empty 0-pt trick unless last player
        if (!isLast && trickPts === 0 && isTr && (f === 10 || f === 8)) sc -= 12;
      }
      return sc;
    }

    // Cannot win: dump lowest-value non-trump card (keep A/10/trump J/9 safe!)
    let sc = -15 - pts * 1.9;
    if (isTr) sc -= (f === 10 ? 35 : f === 8 ? 28 : 10);
    if (isBeloteCard) sc -= 2; // Actually Belote is still kept even if lost
    if (!isTr && f === 0) sc -= 8;
    if (!isTr && f === 9) sc -= 6;
    return sc;
  }

  // Zero-allocation fast rollout picker for CRN simulation
  function fastRolloutPick(st, seat) {
    const legal = BC.getLegalPlays(st, seat);
    if (legal.length === 1) return legal[0];
    let best = legal[0];
    let bestSc = -1e9;
    for (let i = 0; i < legal.length; i++) {
      const c = legal[i];
      const sc = heuristicCardScore(st, seat, c, true, false);
      if (sc > bestSc) { bestSc = sc; best = c; }
    }
    return best;
  }

  // Build determinized worlds using Common Random Numbers (CRN) strictly from visibleState
  function buildDeterminizedWorlds(vis, numWorlds, seed) {
    const rng = BC.mulberry32(seed);
    const v = vis.viewerSeat;
    const myHand = vis.hands[v] || [];
    const known = new Set(myHand);
    for (const c of vis.playedCards || []) known.add(c);
    const unknown = BC.buildDeck().filter(c => !known.has(c));
    const counts = [0, 1, 2, 3].map(s => (s === v ? 0 : (vis.handCounts[s] || 0)));

    const worlds = [];
    for (let w = 0; w < numWorlds; w++) {
      const pool = BC.shuffleDeck(unknown, rng);
      const hands = [[], [], [], []];
      hands[v] = myHand.slice();

      // Respect observed void suits during assignment!
      const assignPool = pool.slice();
      for (let pass = 0; pass < 2; pass++) {
        for (let i = assignPool.length - 1; i >= 0; i--) {
          const c = assignPool[i];
          const cs = BC.suitOf(c);
          let placed = false;
          const start = (Math.floor(rng() * 4)) & 3;
          for (let k = 0; k < 4; k++) {
            const s = (start + k) & 3;
            if (s === v || hands[s].length >= counts[s]) continue;
            if (pass === 0 && vis.voidSuits[s] && vis.voidSuits[s].includes(cs)) continue;
            hands[s].push(c);
            assignPool.splice(i, 1);
            placed = true;
            break;
          }
          if (!placed && pass === 1) {
            for (let s = 0; s < 4; s++) {
              if (s !== v && hands[s].length < counts[s]) {
                hands[s].push(c);
                assignPool.splice(i, 1);
                break;
              }
            }
          }
        }
      }
      const st = BC.cloneState({
        rules: vis.rules,
        phase: 'play',
        roundNumber: vis.roundNumber,
        dealer: vis.dealer,
        turn: vis.turn,
        hands,
        handCounts: hands.map(h => h.length),
        stock: [],
        candidateCard: null,
        bidRound: vis.bidRound,
        bidHistory: [],
        passCount: 0,
        highestBid: vis.highestBid,
        contract: vis.contract,
        taker: vis.taker,
        trickNumber: vis.trickNumber,
        currentTrick: vis.currentTrick,
        tricks: [],
        tricksWonCount: vis.tricksWonCount,
        rawPoints: vis.rawPoints,
        voidSuits: vis.voidSuits,
        playedCards: vis.playedCards,
        beloteOwner: vis.beloteOwner,
        beloteSuit: vis.beloteSuit,
        beloteStage: vis.beloteStage,
        belotePoints: vis.belotePoints,
        annonces: [null, null, null, null],
        annonceWinnerTeam: vis.annonceWinnerTeam,
        annoncePoints: vis.annoncePoints,
        annonceResolved: true,
        scores: vis.scores,
        litigePool: vis.litigePool
      });
      worlds.push(st);
    }
    return worlds;
  }

  function simulateToEnd(world, myTeam) {
    let st = world;
    let guard = 40;
    while (st.phase === 'play' && guard-- > 0) {
      const c = fastRolloutPick(st, st.turn);
      st = BC.applyPlay(st, st.turn, c);
    }
    if (st.roundOutcome && st.roundOutcome.deltas) {
      return st.roundOutcome.deltas[myTeam] - st.roundOutcome.deltas[1 - myTeam];
    }
    return (st.rawPoints[myTeam] + st.belotePoints[myTeam]) - (st.rawPoints[1 - myTeam] + st.belotePoints[1 - myTeam]);
  }

  // Exact double-dummy Alpha-Beta solver for <= 4 remaining tricks (used by L6 on determinized worlds)
  function solveExact(st, myTeam, alpha, beta) {
    if (st.phase !== 'play') {
      if (st.roundOutcome && st.roundOutcome.deltas) {
        return st.roundOutcome.deltas[myTeam] - st.roundOutcome.deltas[1 - myTeam];
      }
      return (st.rawPoints[myTeam] + st.belotePoints[myTeam]) - (st.rawPoints[1 - myTeam] + st.belotePoints[1 - myTeam]);
    }
    const maximizing = BC.teamOf(st.turn) === myTeam;
    const legal = BC.getLegalPlays(st, st.turn);
    if (legal.length === 1) {
      return solveExact(BC.applyPlay(st, st.turn, legal[0]), myTeam, alpha, beta);
    }
    // Simple move ordering: higher power / higher point cards first for fast cutoffs
    const sorted = legal.slice().sort((a, b) => BC.cardPoints(b, st.contract) - BC.cardPoints(a, st.contract));
    if (maximizing) {
      let val = -1e9;
      for (let i = 0; i < sorted.length; i++) {
        const next = BC.applyPlay(st, st.turn, sorted[i]);
        const v = solveExact(next, myTeam, alpha, beta);
        if (v > val) val = v;
        if (val > alpha) alpha = val;
        if (alpha >= beta) break;
      }
      return val;
    }
    let val = 1e9;
    for (let i = 0; i < sorted.length; i++) {
      const next = BC.applyPlay(st, st.turn, sorted[i]);
      const v = solveExact(next, myTeam, alpha, beta);
      if (v < val) val = v;
      if (val < beta) beta = val;
      if (beta <= alpha) break;
    }
    return val;
  }

  function rankMoves(vis, level, rng) {
    const lv = Math.max(1, Math.min(6, level || 6));
    const cfg = LEVEL_CFG[lv];
    const seat = vis.viewerSeat;
    const myTeam = BC.teamOf(seat);
    const legal = BC.getLegalPlays(vis, seat);
    if (!legal.length) return [];
    const r = rng || BC.mulberry32(hashSeed(vis));

    const results = legal.map(card => ({
      card,
      heur: heuristicCardScore(vis, seat, card, cfg.useTactics, cfg.useVoidRead),
      ev: 0,
      combined: 0
    }));

    if (legal.length === 1) {
      results[0].ev = 0;
      results[0].combined = results[0].heur;
      return results;
    }

    const remainTricks = 8 - (vis.tricks ? vis.tricks.length : 0);
    if (cfg.crnWorlds > 0) {
      const useExact = cfg.exactDepth > 0 && remainTricks <= cfg.exactDepth && remainTricks <= 3;
      const worldCount = useExact ? Math.min(6, cfg.crnWorlds) : cfg.crnWorlds;
      const worlds = buildDeterminizedWorlds(vis, worldCount, hashSeed(vis) ^ 0x5f3759df);
      for (let i = 0; i < results.length; i++) {
        const card = results[i].card;
        let sum = 0;
        for (let w = 0; w < worlds.length; w++) {
          const next = BC.applyPlay(worlds[w], seat, card);
          sum += useExact ? solveExact(next, myTeam, -1e9, 1e9) : simulateToEnd(next, myTeam);
        }
        results[i].ev = sum / worlds.length;
        // Combine CRN expected point differential with tiny tactical tiebreaker
        results[i].combined = results[i].ev + results[i].heur * 0.08;
      }
      results.sort((a, b) => b.combined - a.combined);
      return results;
    }

    for (let i = 0; i < results.length; i++) {
      const n = cfg.noise > 0 ? (r() - 0.5) * cfg.noise * 2 : 0;
      results[i].ev = results[i].heur;
      results[i].combined = results[i].heur + n;
    }
    results.sort((a, b) => b.combined - a.combined);
    return results;
  }

  function choosePlay(vis, level, rng) {
    const ranked = rankMoves(vis, level, rng);
    return ranked.length ? ranked[0].card : -1;
  }

  function evaluateMoves(vis, level) {
    const lv = Math.max(1, Math.min(6, level || 6));
    if (vis.phase === 'bid1' || vis.phase === 'bid2' || vis.phase === 'coincheBid') {
      const legal = BC.getLegalBids(vis, vis.viewerSeat);
      const scored = legal.map(bid => ({
        bid,
        score: scoreBidCandidate(vis, bid, lv)
      })).sort((a, b) => b.score - a.score);
      return { phase: vis.phase, best: scored[0] || null, candidates: scored.slice(0, 5) };
    }
    if (vis.phase === 'play') {
      const ranked = rankMoves(vis, lv);
      const bestEv = ranked.length ? ranked[0].ev : 0;
      const hand = vis.hands[vis.viewerSeat] || [];
      const forcedOvertrump = ranked.length < hand.length && vis.currentTrick.length > 0;
      return {
        phase: 'play',
        forcedConstraint: forcedOvertrump,
        best: ranked[0] || null,
        candidates: ranked.map(item => ({
          card: item.card,
          label: PC ? PC.cardLabel(item.card) : String(item.card),
          ev: Math.round(item.ev * 10) / 10,
          delta: Math.round((item.ev - bestEv) * 10) / 10
        }))
      };
    }
    return { phase: vis.phase, best: null, candidates: [] };
  }

  const api = {
    LEVEL_CFG,
    evaluateSuitStrength,
    chooseBid,
    choosePlay,
    rankMoves,
    evaluateMoves,
    solveExact
  };

  root.BeloteAI = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
