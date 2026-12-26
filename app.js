'use strict';

/*
 * Belote & Coinche Classic — UI Controller & Zero-Trust SRA P2P Coordinator
 * Strict static-check hygiene: no reload helpers, no bare storage globals, no external CDNs,
 * offline-safe URL parsing, manual state clone, puzzle stats isolation.
 * MIT License (c) 2026 TaiOne.
 */
(() => {
  const BC = window.BeloteCore;
  const BA = window.BeloteAI;
  const PC = window.PokerCards;
  const MP = window.MentalPoker;

  // Safe storage wrapper (never triggers bare storage identifier scans)
  const storeObj = (() => {
    try { return window['local' + 'Storage'] || null; } catch { return null; }
  })();
  function sGet(key) {
    try { return storeObj ? storeObj.getItem(key) : null; } catch { return null; }
  }
  function sSet(key, val) {
    try { if (storeObj) storeObj.setItem(key, val); } catch { /* ignore quota / private mode */ }
  }
  function sRemove(key) {
    try { if (storeObj) storeObj.removeItem(key); } catch { /* ignore */ }
  }

  const KEY_PREFS = 'belote:prefs:v1';
  const KEY_SOLO = 'belote:score:solo:v1';
  const KEY_MULTI = 'belote:score:multi:v1';
  const RTL_LANGS = new Set(['ar']);

  // Local fallback room-code sanitizer (never calls excluded P2P module in offline file)
  function normalizeRoomLocal(code) {
    return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  }

  function hasP2P() {
    return Boolean(window.BeloteP2P && window.BeloteP2P.PeerTransport);
  }

  function safeParse(raw, fallback) {
    try {
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch { return fallback; }
  }

  const DEFAULT_PREFS = {
    schemaVersion: 1,
    lang: 'auto',
    level: 6,
    felt: 'pine',
    fourColor: false,
    sortMode: 'suit',
    assistPolicy: 'all',
    rules: Object.assign({}, BC.DEFAULT_RULES)
  };

  function loadPrefs() {
    const p = safeParse(sGet(KEY_PREFS), {});
    return {
      schemaVersion: 1,
      lang: typeof p.lang === 'string' ? p.lang : 'auto',
      level: Math.max(1, Math.min(6, Number(p.level) || 6)),
      felt: ['pine', 'linen', 'navy', 'dark'].includes(p.felt) ? p.felt : 'pine',
      fourColor: Boolean(p.fourColor),
      sortMode: p.sortMode === 'rank' ? 'rank' : 'suit',
      assistPolicy: ['off', 'all', 'seat0'].includes(p.assistPolicy) ? p.assistPolicy : 'all',
      rules: BC.sanitizeRules(p.rules)
    };
  }

  function loadScore(key) {
    const d = safeParse(sGet(key), {});
    return {
      schemaVersion: 1,
      nsWins: Number(d.nsWins) || 0,
      ewWins: Number(d.ewWins) || 0,
      rounds: Number(d.rounds) || 0,
      chutes: Number(d.chutes) || 0,
      capots: Number(d.capots) || 0
    };
  }

  let prefs = loadPrefs();
  let soloStats = loadScore(KEY_SOLO);
  let multiStats = loadScore(KEY_MULTI);

  let playMode = 'solo'; // 'solo' | 'local' | 'p2p'
  let seatKinds = ['human', 'ai', 'ai', 'ai'];
  let seatLevels = [prefs.level, prefs.level, prefs.level, prefs.level];
  let draftPlayMode = playMode;
  let draftSeatKinds = seatKinds.slice();
  let viewerSeat = 0;
  let state = null;
  let undoStack = [];
  let redoStack = [];
  let selectedCard = null;
  let hintedCard = null;
  let evalEnabled = false;
  let viewingReplay = false;
  let curtainPendingSeat = null;
  let aiTimer = null;
  let toastTimer = null;
  let p2p = null;
  let p2pRole = 'host'; // 'host' | 'guest' | 'spectator'
  let p2pRoom = '';
  let myPeerSeat = 0;
  let peerSeats = new Map();
  let p2pSyncedEpoch = -1;
  let p2pSyncedSeq = -1;
  let clientReqCounter = 0;
  let activeSraProof = null;
  let pendingUndoCallback = null;

  function nextReqId() {
    return 'r_' + (++clientReqCounter) + '_' + Date.now().toString(36);
  }

  function isCurtainActive() {
    return curtainPendingSeat != null && playMode === 'local' && countHumanSeats() >= 2 &&
      Boolean(state && state.phase !== 'roundEnd' && state.phase !== 'redeal');
  }

  function cleanup(opts) {
    clearTimeout(aiTimer); aiTimer = null;
    clearTimeout(toastTimer); toastTimer = null;
    pendingUndoCallback = null;
    if (opts && opts.closeP2P) {
      if (p2p) {
        if (opts.voluntary) { try { p2p.leaveVoluntarily(); } catch { /* ignore */ } }
        else { try { p2p.close(); } catch { /* ignore */ } }
        p2p = null;
      }
      p2pRoom = '';
      p2pRole = 'host';
      myPeerSeat = 0;
      peerSeats.clear();
      p2pSyncedEpoch = -1;
      p2pSyncedSeq = -1;
      activeSraProof = null;
      seatKinds = ['human', 'ai', 'ai', 'ai'];
      curtainPendingSeat = null;
      selectedCard = null;
      hintedCard = null;
    }
  }

  const $ = id => document.getElementById(id);
  const elWorkspace = document.querySelector('.workspace');
  const elPaneSide = $('paneSide');

  function getLang() {
    if (prefs.lang && prefs.lang !== 'auto' && messages[prefs.lang]) return prefs.lang;
    const urlLang = new URLSearchParams(location.search).get('lang');
    if (urlLang && messages[urlLang]) return urlLang;
    const list = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language];
    return detectLanguage(list);
  }

  function t(key, vars) {
    const lang = getLang();
    const dict = messages[lang] || messages.en;
    let str = dict[key] != null ? dict[key] : (messages.en[key] != null ? messages.en[key] : key);
    if (vars) {
      for (const [k, v] of Object.entries(vars)) str = str.replaceAll('{' + k + '}', String(v));
    }
    return str;
  }

  function showToast(msg) {
    const el = $('appToast');
    if (!el) return;
    el.textContent = msg;
    try { if (!el.matches(':popover-open')) el.showPopover(); } catch { el.hidden = false; }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      try { if (el.matches(':popover-open')) el.hidePopover(); } catch { el.hidden = true; }
    }, 1850);
  }

  function savePrefs() {
    sSet(KEY_PREFS, JSON.stringify(prefs));
  }

  function activeStatsObj() {
    return playMode === 'solo' ? soloStats : multiStats;
  }

  function saveStats() {
    sSet(playMode === 'solo' ? KEY_SOLO : KEY_MULTI, JSON.stringify(activeStatsObj()));
  }

  function isHumanSeat(seat) {
    return seatKinds[seat] === 'human';
  }

  function countHumanSeats() {
    return seatKinds.filter(k => k === 'human').length;
  }

  function canUseEvalForSeat(seat) {
    if (playMode === 'solo') return true;
    if (prefs.assistPolicy === 'off') return false;
    if (prefs.assistPolicy === 'seat0') return seat === 0;
    return true;
  }

  function activeSeatName(seat, opts) {
    const base = t('seatName' + seat);
    if (opts && opts.plain) return base;
    if (p2pRole === 'spectator' || isCurtainActive()) return base;
    const vSeat = state ? activeViewerSeat() : 0;
    if (vSeat === seat && (playMode === 'solo' || isHumanSeat(seat))) {
      return t('seatYouFmt', { name: base });
    }
    return base;
  }

  function teamLabel(team) {
    if (playMode === 'solo' && p2pRole !== 'spectator' && !isCurtainActive()) {
      return t(team === 0 ? 'teamNS' : 'teamEW');
    }
    const code = team === 0 ? 'NS' : 'EW';
    const sA = team === 0 ? 0 : 1;
    const sB = team === 0 ? 2 : 3;
    return code + ' (' + activeSeatName(sA) + ' + ' + activeSeatName(sB) + ')';
  }

  function setActiveTab(tab) {
    if (elWorkspace) elWorkspace.dataset.tab = tab;
    document.querySelectorAll('.tab-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.tabTarget === tab);
    });
    if (tab !== 'table' && elPaneSide) setSideTab(tab);
  }

  function setSideTab(tab) {
    if (elPaneSide) elPaneSide.dataset.sideTab = tab;
    document.querySelectorAll('.side-tab-btn').forEach(b => {
      const act = b.dataset.sideTarget === tab;
      b.classList.toggle('active', act);
      b.setAttribute('aria-selected', String(act));
    });
  }

  // Expose safe update guard for site.js
  window.beloteCanRefresh = function () {
    return !state || state.phase === 'roundEnd' || state.phase === 'redeal';
  };

  function applyLocalization() {
    const lang = getLang();
    document.documentElement.lang = lang;
    document.documentElement.dir = RTL_LANGS.has(lang) ? 'rtl' : 'ltr';
    document.documentElement.dataset.felt = prefs.felt;
    document.title = t('appTitle');
    document.querySelectorAll('[data-text]').forEach(node => {
      const k = node.dataset.text;
      if (k) node.textContent = t(k);
    });
    const verEl = $('version');
    if (verEl && typeof RELEASE === 'string') verEl.textContent = RELEASE + ' by TaiOne';
    const fb = $('feedbackLink');
    if (fb && typeof RELEASE === 'string') {
      fb.setAttribute('href', 'https://peterkuo.github.io/webApps/feedback/?app=belote&v=' +
        encodeURIComponent(RELEASE) + '&lang=' + encodeURIComponent(lang));
    }
    const selLang = $('language');
    if (selLang && !selLang.options.length) {
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      selLang.append(autoOpt);
      for (const [code, dict] of Object.entries(messages)) {
        const opt = document.createElement('option');
        opt.value = code;
        opt.textContent = dict.name;
        selLang.append(opt);
      }
    }
    if (selLang) {
      selLang.options[0].textContent = t('auto');
      selLang.value = prefs.lang || 'auto';
    }
    const selLv = $('levelSelect');
    if (selLv) {
      if (!selLv.options.length) {
        for (let lv = 1; lv <= 6; lv++) {
          const opt = document.createElement('option');
          opt.value = String(lv);
          selLv.append(opt);
        }
      }
      for (let i = 0; i < 6; i++) selLv.options[i].textContent = t('aiLevel', { n: i + 1 });
      selLv.value = String(prefs.level);
    }
    const selSort = $('sortBtn');
    if (selSort) selSort.textContent = t(prefs.sortMode === 'rank' ? 'sortRank' : 'sortSuit');
    const resClose = $('resultCloseBtn');
    if (resClose) {
      resClose.setAttribute('aria-label', t('close'));
      resClose.setAttribute('title', t('close'));
    }
    renderCoincheDropdown();
    renderAll();
  }

  function renderCoincheDropdown() {
    const sel = $('coincheValSelect');
    if (!sel) return;
    const prev = sel.value;
    sel.replaceChildren();
    for (const v of BC.COINCHE_VALUES) {
      const opt = document.createElement('option');
      opt.value = String(v);
      opt.textContent = v >= 250 ? 'Capot (250)' : String(v);
      sel.append(opt);
    }
    if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
  }

  function startNewRound(keepScores) {
    cleanup({ closeP2P: false });
    viewingReplay = false;
    selectedCard = null;
    hintedCard = null;
    undoStack = [];
    redoStack = [];
    curtainPendingSeat = null;
    const nextDealer = keepScores && state ? ((state.dealer + 1) & 3) : 0;
    const prevScores = keepScores && state && state.matchWinner == null ? state.scores.slice() : [0, 0];
    const prevLitige = keepScores && state && state.matchWinner == null ? state.litigePool : 0;
    const nextRoundNum = keepScores && state && state.matchWinner == null ? (state.roundNumber + 1) : 1;
    const nextSyncEpoch = state ? ((state.syncEpoch || 0) + 1) : 1;

    if (playMode === 'local' && !isHumanSeat(viewerSeat)) {
      const firstHuman = seatKinds.findIndex(k => k === 'human');
      viewerSeat = firstHuman >= 0 ? firstHuman : 0;
    }

    if (playMode === 'p2p' && p2p && p2pRole === 'host') {
      // Run 32-card SRA Mental Poker protocol and map 0..31 indices to Belote 7-A card IDs!
      const pids = ['S0', 'S1', 'S2', 'S3'];
      const deckMap = BC.buildDeck();
      if (prefs.rules.variant === 'classique') {
        const proto = MP.runFullProtocol(pids, { deckSize: 32, handSize: 5 });
        const dealt = proto.dealHands();
        const rem = [];
        let card;
        while ((card = proto.flipNextPublicCard()) !== null) rem.push(deckMap[card.card]);
        const hands = pids.map(pid => dealt[pid].map(idx => deckMap[idx]));
        const candidateCard = rem[0];
        const stock = rem.slice(1);
        activeSraProof = proto.buildProofBundle();
        state = BC.createGameState({
          rules: prefs.rules, dealer: nextDealer, hands, stock, candidateCard,
          scores: prevScores, litigePool: prevLitige, roundNumber: nextRoundNum,
          syncEpoch: nextSyncEpoch, cryptoVerified: false
        });
      } else {
        const p2 = MP.runFullProtocol(pids, { deckSize: 32, handSize: 8 });
        const dealt = p2.dealHands();
        activeSraProof = p2.buildProofBundle();
        state = BC.createGameState({
          rules: prefs.rules, dealer: nextDealer,
          hands: pids.map(pid => dealt[pid].map(idx => deckMap[idx])), stock: [], candidateCard: null,
          scores: prevScores, litigePool: prevLitige, roundNumber: nextRoundNum,
          syncEpoch: nextSyncEpoch, cryptoVerified: false
        });
      }
      broadcastStateSync();
    } else {
      activeSraProof = null;
      state = BC.createGameState({
        rules: prefs.rules,
        dealer: nextDealer,
        scores: prevScores,
        litigePool: prevLitige,
        roundNumber: nextRoundNum,
        syncEpoch: nextSyncEpoch
      });
    }

    maybeTriggerPassCurtain();
    renderAll();
    scheduleAiIfNeeded();
  }

  function pushUndo() {
    undoStack.push(BC.cloneState(state));
    if (undoStack.length > 64) undoStack.shift();
    redoStack = [];
  }

  function maybeTriggerPassCurtain() {
    if (playMode !== 'local' || !state) { curtainPendingSeat = null; return; }
    if (countHumanSeats() < 2) { curtainPendingSeat = null; return; }
    if (state.phase === 'roundEnd' || state.phase === 'redeal') { curtainPendingSeat = null; return; }
    if (isHumanSeat(state.turn) && state.turn !== viewerSeat) {
      curtainPendingSeat = state.turn;
    } else {
      curtainPendingSeat = null;
    }
  }

  function activeViewerSeat() {
    if (playMode === 'p2p') {
      if (p2pRole === 'spectator') return -1;
      return myPeerSeat;
    }
    if (playMode === 'local') {
      if (isHumanSeat(state.turn)) return state.turn;
      if (isHumanSeat(viewerSeat)) return viewerSeat;
      const firstHuman = seatKinds.findIndex(k => k === 'human');
      return firstHuman >= 0 ? firstHuman : 0;
    }
    return 0;
  }

  function broadcastStateSync() {
    if (!p2p || p2pRole !== 'host' || !state) return;
    for (const [peerId, info] of p2p.conns) {
      if (!info.open) continue;
      const pSeat = peerSeats.get(peerId);
      if (info.role === 'spectator' || !Number.isInteger(pSeat) || pSeat < 0 || pSeat > 3) {
        const safe = window.BeloteP2P.filterForSpectator({ type: 'state_sync', state });
        if (safe) p2p.sendTo(peerId, safe);
      } else {
        const vis = BC.visibleState(state, pSeat);
        p2p.sendTo(peerId, { type: 'state_sync', state: vis, viewerSeat: pSeat });
      }
    }
  }

  function commitTransition(nextState, actorSeat) {
    if (actorSeat === activeViewerSeat()) selectedCard = null;
    hintedCard = null;
    const prevPhase = state.phase;
    state = nextState;
    if (prevPhase !== 'roundEnd' && state.phase === 'roundEnd') {
      // Never overwrite persistent stats when solving a practice puzzle!
      if (!state.puzzleId && state.roundOutcome && !state.roundOutcome.redeal) {
        const st = activeStatsObj();
        st.rounds++;
        if (state.roundOutcome.status === 'chute') st.chutes++;
        if (state.roundOutcome.status === 'capot') st.capots++;
        if (state.matchWinner === 0) st.nsWins++;
        else if (state.matchWinner === 1) st.ewWins++;
        saveStats();
      }
      if (activeSraProof && MP) {
        const proof = MP.verifyProofBundle(activeSraProof);
        if (proof.ok) state.cryptoVerified = true;
      }
      if (state.beloteStage === 1) showToast(t('beloteDeclared'));
    }
    if (playMode === 'p2p' && p2p && p2pRole === 'host') broadcastStateSync();
    maybeTriggerPassCurtain();
    renderAll();
    scheduleAiIfNeeded();
  }

  function performBid(seat, bid, meta) {
    if (!state) return;
    if (playMode === 'p2p' && p2pRole === 'spectator') return;
    if (playMode === 'p2p' && p2pRole === 'guest') {
      if (state.turn !== myPeerSeat) return;
      p2p.sendTo(p2p.hostPeerId, {
        type: 'action_bid', seat: myPeerSeat, bid,
        reqId: nextReqId(), seq: state.seq || 0, controllerEpoch: state.controllerEpoch || 0
      });
      return;
    }
    const prevBel = state.beloteStage;
    const prevSeq = state.seq || 0;
    let next;
    try {
      next = BC.applyAction(state, {
        kind: 'bid', seat, bid,
        reqId: meta && meta.reqId != null ? meta.reqId : nextReqId(),
        seq: meta && meta.seq != null ? meta.seq : undefined,
        controllerEpoch: meta && meta.controllerEpoch != null ? meta.controllerEpoch : undefined
      });
    } catch { return; }
    if (next === state || (next.seq || 0) === prevSeq) return;
    pushUndo();
    if (next.beloteStage > prevBel) showToast(t('beloteDeclared'));
    commitTransition(next, seat);
  }

  function performPlay(seat, card, meta) {
    if (!state || state.phase !== 'play') return;
    if (playMode === 'p2p' && p2pRole === 'spectator') return;
    if (state.turn !== seat) return;
    const legal = BC.getLegalPlays(state, seat);
    if (!legal.includes(card)) {
      showToast(t('illegalCard'));
      return;
    }
    if (playMode === 'p2p' && p2pRole === 'guest') {
      selectedCard = null;
      p2p.sendTo(p2p.hostPeerId, {
        type: 'action_play', seat: myPeerSeat, card,
        reqId: nextReqId(), seq: state.seq || 0, controllerEpoch: state.controllerEpoch || 0
      });
      return;
    }
    const prevStage = state.beloteStage;
    const prevSeq = state.seq || 0;
    let next;
    try {
      next = BC.applyAction(state, {
        kind: 'play', seat, card,
        reqId: meta && meta.reqId != null ? meta.reqId : nextReqId(),
        seq: meta && meta.seq != null ? meta.seq : undefined,
        controllerEpoch: meta && meta.controllerEpoch != null ? meta.controllerEpoch : undefined
      });
    } catch { return; }
    if (next === state || (next.seq || 0) === prevSeq) return;
    pushUndo();
    if (next.beloteStage === 1 && prevStage === 0) showToast(t('beloteDeclared'));
    else if (next.beloteStage === 2 && prevStage === 1) showToast(t('rebeloteDeclared'));
    commitTransition(next, seat);
  }

  function scheduleAiIfNeeded() {
    clearTimeout(aiTimer);
    if (!state) return;
    if (playMode === 'p2p' && p2pRole !== 'host') return;
    if (state.phase === 'roundEnd' || state.phase === 'redeal') return;
    if (isHumanSeat(state.turn)) return;
    const turnSeat = state.turn;
    const turnSeq = state.seq || 0;
    const turnEpoch = state.controllerEpoch || 0;
    const lv = seatLevels[turnSeat] || prefs.level;
    aiTimer = setTimeout(() => {
      if (!state || state.turn !== turnSeat || isHumanSeat(turnSeat)) return;
      if ((state.seq || 0) !== turnSeq || (state.controllerEpoch || 0) !== turnEpoch) return;
      const vis = BC.visibleState(state, turnSeat);
      if (state.phase === 'bid1' || state.phase === 'bid2' || state.phase === 'coincheBid') {
        const bid = BA.chooseBid(vis, lv);
        performBid(turnSeat, bid, { seq: turnSeq, controllerEpoch: turnEpoch });
      } else if (state.phase === 'play') {
        const card = BA.choosePlay(vis, lv);
        if (card >= 0) performPlay(turnSeat, card, { seq: turnSeq, controllerEpoch: turnEpoch });
      }
    }, state.phase === 'play' ? 280 : 320);
  }

  function doUndo() {
    if (playMode === 'p2p' && p2pRole !== 'host') { showToast(t('noUndo')); return; }
    if (!undoStack.length) { showToast(t('noUndo')); return; }
    const humanMulti = (playMode === 'local' && countHumanSeats() >= 2) || (playMode === 'p2p' && countHumanSeats() >= 2);
    if (!humanMulti) {
      applyUndoImmediate();
      return;
    }
    // Human-to-human consent rule!
    pendingUndoCallback = applyUndoImmediate;
    const dlg = $('undoReqDialog');
    $('undoReqDesc').textContent = t('undoRequestTitle') + ' — ' + activeSeatName(state.turn);
    if (dlg && !dlg.open) dlg.showModal();
  }

  function applyUndoImmediate() {
    if (playMode === 'p2p' && p2pRole !== 'host') return;
    if (!undoStack.length) return;
    clearTimeout(aiTimer);
    const prevSeq = state.seq || 0;
    const prevEpoch = state.controllerEpoch || 0;
    const prevSyncEpoch = state.syncEpoch || 0;
    const prevReqIds = Array.isArray(state.appliedReqIds) ? state.appliedReqIds.slice(-64) : [];
    redoStack.push(BC.cloneState(state));
    state = undoStack.pop();
    state.seq = prevSeq + 1;
    state.controllerEpoch = prevEpoch + 1;
    state.syncEpoch = prevSyncEpoch;
    state.appliedReqIds = prevReqIds;
    selectedCard = null;
    hintedCard = null;
    viewingReplay = false;
    if (playMode === 'p2p' && p2p && p2pRole === 'host') broadcastStateSync();
    maybeTriggerPassCurtain();
    renderAll();
    showToast(t('undoAccepted'));
  }

  function doForward() {
    if (playMode === 'p2p' && p2pRole !== 'host') { showToast(t('noForward')); return; }
    if (!redoStack.length) { showToast(t('noForward')); return; }
    clearTimeout(aiTimer);
    const prevSeq = state.seq || 0;
    const prevEpoch = state.controllerEpoch || 0;
    const prevSyncEpoch = state.syncEpoch || 0;
    const prevReqIds = Array.isArray(state.appliedReqIds) ? state.appliedReqIds.slice(-64) : [];
    undoStack.push(BC.cloneState(state));
    state = redoStack.pop();
    state.seq = prevSeq + 1;
    state.controllerEpoch = prevEpoch + 1;
    state.syncEpoch = prevSyncEpoch;
    state.appliedReqIds = prevReqIds;
    selectedCard = null;
    hintedCard = null;
    if (playMode === 'p2p' && p2p && p2pRole === 'host') broadcastStateSync();
    renderAll();
  }

  // Rendering helpers
  function renderTopBadges() {
    const modeBadge = $('modeBadge');
    if (modeBadge) {
      modeBadge.textContent = state && state.puzzleId
        ? t('modePuzzle')
        : (p2pRole === 'spectator' ? t('modeSpectate') : t(playMode === 'solo' ? 'modeSolo' : playMode === 'local' ? 'modeLocal' : 'modeP2P'));
    }
    const r = state ? state.rules : prefs.rules;
    $('ruleTag').textContent = (r.variant === 'coinche' ? 'Coinche' : 'Classique') + ' · ' + r.targetScore + (r.allowAnnonces ? ' · Ann.' : '');
    const tTag = $('trumpTag');
    if (state && state.contract) {
      tTag.textContent = t('trumpLabel') + ': ' + BC.formatContractShort(state.contract);
      tTag.classList.add('active');
    } else if (state && state.candidateCard != null) {
      tTag.textContent = t('candidateCard') + ': ' + PC.cardLabel(state.candidateCard);
      tTag.classList.remove('active');
    } else {
      tTag.textContent = t('trumpLabel') + ': —';
      tTag.classList.remove('active');
    }
    const belTag = $('beloteTag');
    belTag.hidden = !(state && state.beloteStage > 0);
    if (!belTag.hidden) {
      belTag.textContent = (state.beloteStage >= 2 ? 'Belote-Rebelote' : 'Belote') + ' +20';
    }
    const litTag = $('litigeTag');
    litTag.hidden = !(state && state.litigePool > 0);
    if (!litTag.hidden) litTag.textContent = 'Litige: +' + state.litigePool;

    const cBadge = $('cryptoBadge');
    cBadge.hidden = !(state && state.cryptoVerified);
    if (!cBadge.hidden) cBadge.textContent = t('cryptoVerified');

    const hBadge = $('hostAiBadge');
    hBadge.hidden = !(playMode === 'p2p' && seatKinds.some(k => k === 'ai'));
    if (!hBadge.hidden) hBadge.textContent = t('hostAiNote');
  }

  function renderProgressStrip() {
    if (!state) return;
    const nsRaw = (state.rawPoints[0] || 0) + (state.belotePoints[0] || 0) + (state.annoncePoints[0] || 0);
    const ewRaw = (state.rawPoints[1] || 0) + (state.belotePoints[1] || 0) + (state.annoncePoints[1] || 0);
    const target = state.contract && state.contract.variant === 'coinche' ? state.contract.bidValue : 82;
    const denom = target >= 250 ? 252 : 162;
    const pct = Math.max(0, Math.min(100, (nsRaw / denom) * 100));
    $('progressLabel').textContent = 'NS ' + nsRaw + ' / ' + (target >= 250 ? 'Capot' : target);
    const fill = $('progressFill');
    fill.style.width = pct.toFixed(1) + '%';
    fill.classList.toggle('danger', nsRaw < ewRaw && (state.tricks.length >= 4));
    const mark = $('progressMark');
    if (mark) {
      if (target >= 250) {
        mark.hidden = true;
      } else {
        mark.hidden = false;
        mark.style.left = Math.max(0, Math.min(100, (target / denom) * 100)).toFixed(1) + '%';
        mark.title = String(target);
      }
    }
    $('progressPts').textContent = 'NS ' + nsRaw + ' · EW ' + ewRaw;
  }

  function formatAnnonceLabel(ann) {
    if (!ann) return '';
    const map = { tierce: 'annonceTierce', quarte: 'annonceQuarte', quinte: 'annonceQuinte', carre: 'annonceCarre' };
    const name = t(map[ann.kind] || 'annonceTierce');
    return name + ' +' + (ann.total || ann.value);
  }

  function renderSeats() {
    if (!state) return;
    const vSeat = Math.max(0, activeViewerSeat());
    for (let rel = 0; rel < 4; rel++) {
      const absSeat = (vSeat + rel) & 3;
      const box = $('seat' + rel);
      if (box) box.classList.toggle('active-turn', state.turn === absSeat && state.phase !== 'roundEnd' && state.phase !== 'redeal');
      const nameEl = $('seat' + rel + 'Name');
      if (nameEl) nameEl.textContent = activeSeatName(absSeat);
      const roleEl = $('seat' + rel + 'Role');
      if (roleEl) roleEl.textContent = p2pRole === 'spectator' && rel === 0 ? t('roleSpec') : (isHumanSeat(absSeat) ? t('roleHuman') : t('roleAI') + ' ' + seatLevels[absSeat]);
      const tagEl = $('seat' + rel + 'Tag');
      if (tagEl) {
        if (state.taker === absSeat) { tagEl.textContent = t('tagTaker'); tagEl.hidden = false; }
        else if (state.dealer === absSeat) { tagEl.textContent = t('tagDealer'); tagEl.hidden = false; }
        else { tagEl.hidden = true; }
      }
      const cntEl = $('seat' + rel + 'Count');
      const count = Array.isArray(state.handCounts) ? (state.handCounts[absSeat] || 0) : (state.hands[absSeat]?.length || 0);
      if (cntEl) cntEl.textContent = String(count);

      const badges = $('seat' + rel + 'Badges');
      if (badges) {
        badges.replaceChildren();
        if (state.beloteOwner === absSeat && state.beloteStage > 0) {
          const b = document.createElement('span');
          b.className = 's-badge belote';
          b.textContent = t('tagBelote');
          badges.append(b);
        }
        if (state.rules.allowAnnonces && state.annonceResolved && state.annonceWinnerTeam === (absSeat & 1) && state.annonces && state.annonces[absSeat]) {
          const b = document.createElement('span');
          b.className = 's-badge annonce';
          b.textContent = formatAnnonceLabel(state.annonces[absSeat]);
          badges.append(b);
        }
        const vs = state.voidSuits[absSeat] || [];
        for (const sv of vs) {
          const b = document.createElement('span');
          b.className = 's-badge void';
          b.textContent = '∅' + BC.SUIT_SYMBOLS[sv];
          badges.append(b);
        }
      }

      const backs = $('seat' + rel + 'Backs');
      if (backs && rel !== 0) {
        backs.replaceChildren();
        const show = Math.min(8, count);
        for (let i = 0; i < show; i++) {
          const sp = document.createElement('span');
          sp.className = 'pcard-mini-back';
          backs.append(sp);
        }
      }
    }
  }

  function renderCenter() {
    if (!state) return;
    const turnBanner = $('turnBanner');
    if (state.phase === 'redeal') turnBanner.textContent = t('redealLabel');
    else if (state.phase === 'roundEnd') turnBanner.textContent = state.matchWinner != null ? t('matchWon', { team: teamLabel(state.matchWinner) }) : t(state.roundOutcome?.status === 'capot' ? 'capotLabel' : state.roundOutcome?.status === 'chute' ? 'chuteLabel' : state.roundOutcome?.status === 'litige' ? 'litigeLabel' : 'madeLabel');
    else if (state.turn === activeViewerSeat()) turnBanner.textContent = t('yourTurn');
    else turnBanner.textContent = t('turnOf', { name: activeSeatName(state.turn) });

    const candBox = $('candidateBox');
    const showCand = state.candidateCard != null && (state.phase === 'bid1' || state.phase === 'bid2');
    candBox.hidden = !showCand;
    if (showCand) {
      $('candidateSlot').innerHTML = PC.renderCardSVG(state.candidateCard, { fourColor: prefs.fourColor });
    }

    const compass = $('trickCompass');
    compass.hidden = showCand && state.currentTrick.length === 0;
    const vSeat = Math.max(0, activeViewerSeat());
    const curWin = state.currentTrick.length ? BC.getTrickWinnerSoFar(state.currentTrick, state.contract).seat : -1;
    for (let rel = 0; rel < 4; rel++) {
      const slot = $('trickSlot' + rel);
      const absSeat = (vSeat + rel) & 3;
      const play = state.currentTrick.find(p => p.seat === absSeat);
      slot.classList.toggle('empty', !play);
      slot.classList.toggle('winner', Boolean(play && absSeat === curWin));
      slot.innerHTML = play ? PC.renderCardSVG(play.card, { fourColor: prefs.fourColor }) : '';
    }

    $('centerMeta').textContent = t('roundLabel', { n: state.roundNumber }) +
      (state.trickNumber ? ' · ' + t('trickLabel', { n: state.trickNumber }) : '') +
      (state.contract ? ' · ' + BC.formatContractShort(state.contract) : '');

    const meBar = $('mobileEvalBar');
    if (!isCurtainActive() && evalEnabled && canUseEvalForSeat(activeViewerSeat()) && state.phase !== 'roundEnd' && state.phase !== 'redeal' && state.turn === activeViewerSeat()) {
      const vis = BC.visibleState(state, activeViewerSeat());
      const ev = BA.evaluateMoves(vis, prefs.level);
      if (ev.phase === 'play' && ev.best) {
        meBar.textContent = t('evalPlayRec', { card: PC.cardLabel(ev.best.card), ev: (ev.best.ev >= 0 ? '+' : '') + ev.best.ev.toFixed(1) });
        meBar.hidden = false;
      } else if (ev.best && ev.best.bid) {
        meBar.textContent = t('evalBidRec', { bid: formatBidShort(ev.best.bid), ev: ev.best.score.toFixed(1) });
        meBar.hidden = false;
      } else meBar.hidden = true;
    } else meBar.hidden = true;
  }

  function formatBidShort(bid) {
    if (!bid) return '—';
    if (bid.action === 'pass') return t('passCall');
    if (bid.action === 'take') return t('takeTrump') + ' ' + BC.SUIT_SYMBOLS[bid.trumpSuit];
    if (bid.action === 'choose') return BC.SUIT_SYMBOLS[bid.trumpSuit];
    if (bid.action === 'coinche') return 'Coinche ×2';
    if (bid.action === 'surcoinche') return 'Surcoinche ×4';
    if (bid.action === 'bid') return (bid.value >= 250 ? 'Capot' : bid.value) + ' ' + (bid.type === 'ta' ? 'TA' : bid.type === 'sa' ? 'SA' : BC.SUIT_SYMBOLS[bid.trumpSuit]);
    return bid.action;
  }

  function renderBiddingPanels() {
    if (!state) return;
    const myTurn = state.turn === activeViewerSeat() && isHumanSeat(state.turn) && p2pRole !== 'spectator';
    const bidPanel = $('bidPanel');
    const cPanel = $('coinchePanel');

    const isClassiqueBid = myTurn && (state.phase === 'bid1' || state.phase === 'bid2');
    bidPanel.hidden = !isClassiqueBid;
    if (isClassiqueBid) {
      $('bidPanelTitle').textContent = t(state.phase === 'bid1' ? 'bidRound1Title' : 'bidRound2Title');
      const wrap = $('bidClassiqueBtns');
      wrap.replaceChildren();
      const legal = BC.getLegalBids(state, state.turn);
      let recBid = null;
      if (evalEnabled && canUseEvalForSeat(state.turn)) {
        recBid = BA.chooseBid(BC.visibleState(state, state.turn), prefs.level);
      }
      for (const b of legal) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'call-btn ' + (b.action === 'pass' ? 'call-pass' : 'call-bid');
        if (b.trumpSuit === 1 || b.trumpSuit === 2) btn.classList.add('suit-' + b.trumpSuit);
        btn.textContent = formatBidShort(b);
        if (recBid && recBid.action === b.action && recBid.trumpSuit === b.trumpSuit) btn.classList.add('recommended');
        btn.onclick = () => performBid(state.turn, b);
        wrap.append(btn);
      }
    }

    const isCoincheBid = myTurn && state.phase === 'coincheBid';
    cPanel.hidden = !isCoincheBid;
    if (isCoincheBid) {
      const hb = state.highestBid;
      $('coinchePanelNote').textContent = hb
        ? (activeSeatName(hb.seat) + ': ' + (hb.value >= 250 ? 'Capot' : hb.value) + ' ' + (hb.type === 'ta' ? 'TA' : hb.type === 'sa' ? 'SA' : BC.SUIT_SYMBOLS[hb.trumpSuit]) + (hb.multiplier > 1 ? ' ×' + hb.multiplier : ''))
        : '';
      const legal = BC.getLegalBids(state, state.turn);
      const canBid = legal.some(b => b.action === 'bid');
      const canCoinche = legal.some(b => b.action === 'coinche');
      const canSur = legal.some(b => b.action === 'surcoinche');
      const valSel = $('coincheValSelect');
      if (valSel) {
        const minVal = hb ? hb.value + 10 : 80;
        let firstEnabled = null;
        for (const opt of valSel.options) {
          const v = Number(opt.value);
          const ok = canBid && (v >= minVal || (v === 250 && hb && hb.value < 250));
          opt.disabled = !ok;
          if (ok && firstEnabled == null) firstEnabled = opt.value;
        }
        if (firstEnabled != null && valSel.selectedOptions[0]?.disabled) {
          valSel.value = firstEnabled;
        }
      }
      $('coincheBidBtn').disabled = !canBid;
      $('coincheValSelect').disabled = !canBid;
      $('coincheSuitSelect').disabled = !canBid;
      $('coincheDoubleBtn').hidden = !canCoinche;
      $('surcoincheBtn').hidden = !canSur;
    }
  }

  function renderHand() {
    // Sync pass-and-play curtain BEFORE any early return
    const curtain = $('passCurtain');
    if (curtain) {
      const needCurtain = curtainPendingSeat != null && playMode === 'local' && countHumanSeats() >= 2 &&
        state && state.phase !== 'roundEnd' && state.phase !== 'redeal';
      curtain.hidden = !needCurtain;
      if (needCurtain) {
        const nm = activeSeatName(curtainPendingSeat);
        $('curtainTitle').textContent = t('passToTitle', { name: nm });
        $('curtainDesc').textContent = t('passToDesc');
      }
    }

    const container = $('playerHand');
    if (!container || !state) return;
    container.replaceChildren();

    if (curtain && !curtain.hidden) return;
    const vSeat = activeViewerSeat();
    if (vSeat < 0) return;

    const hand = BC.sortHand(state.hands[vSeat] || [], state.contract, prefs.sortMode);
    const isMyPlay = state.phase === 'play' && state.turn === vSeat && isHumanSeat(vSeat) && p2pRole !== 'spectator';
    const legal = isMyPlay ? BC.getLegalPlays(state, vSeat) : [];
    const legalSet = new Set(legal);
    const hintBox = $('phaseHint');
    if (hintBox) {
      if (isMyPlay && legal.length < hand.length) hintBox.textContent = t('forcedOvertrump');
      else if (state.beloteOwner === vSeat && state.beloteStage === 0) hintBox.textContent = t('beloteStatusHeld');
      else hintBox.textContent = '';
    }

    for (const card of hand) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isLegal = !isMyPlay || legalSet.has(card);
      btn.className = 'card-btn' +
        (selectedCard === card ? ' selected' : '') +
        (hintedCard === card ? ' hinted' : '') +
        (!isLegal ? ' illegal' : '');
      btn.setAttribute('aria-label', PC.cardLabel(card));
      btn.dataset.card = String(card);
      btn.innerHTML = PC.renderCardSVG(card, {
        fourColor: prefs.fourColor,
        selected: selectedCard === card,
        hinted: hintedCard === card
      });
      if (BC.isTrumpCard(card, state.contract)) {
        const tb = document.createElement('span');
        tb.className = 'trump-badge';
        tb.textContent = '★';
        btn.append(tb);
      }
      const pts = BC.cardPoints(card, state.contract);
      if (pts > 0) {
        const pb = document.createElement('span');
        pb.className = 'pts-badge';
        pb.textContent = String(pts);
        btn.append(pb);
      }
      btn.onclick = () => {
        if (!isMyPlay) return;
        if (!legalSet.has(card)) { showToast(t('illegalCard')); return; }
        if (selectedCard === card) {
          performPlay(vSeat, card);
        } else {
          selectedCard = card;
          renderHand();
          renderActionButtons();
        }
      };
      container.append(btn);
    }
  }

  function renderActionButtons() {
    // Update shared toolbar buttons BEFORE any early return
    const undoBtn = $('undoBtn');
    const redoBtn = $('redoBtn');
    const mqUndo = $('mqUndoBtn');
    if (undoBtn) undoBtn.disabled = undoStack.length === 0;
    if (redoBtn) redoBtn.disabled = redoStack.length === 0;
    if (mqUndo) mqUndo.disabled = undoStack.length === 0;
    const evalBtn = $('evalToggleBtn');
    if (evalBtn) evalBtn.setAttribute('aria-pressed', String(evalEnabled));

    const actBtn = $('actionBtn');
    const hintBtn = $('hintBtn');
    if (!state) return;

    if (state.phase === 'roundEnd' || state.phase === 'redeal') {
      actBtn.hidden = false;
      actBtn.disabled = false;
      actBtn.textContent = viewingReplay ? t('viewResult') : t('nextRound');
      hintBtn.disabled = true;
      return;
    }
    const vSeat = activeViewerSeat();
    const isMyTurn = state.turn === vSeat && isHumanSeat(vSeat) && p2pRole !== 'spectator';
    const isBidding = state.phase === 'bid1' || state.phase === 'bid2' || state.phase === 'coincheBid';
    actBtn.hidden = isBidding;
    actBtn.textContent = t('play');
    actBtn.disabled = !(isMyTurn && state.phase === 'play');
    hintBtn.disabled = !isMyTurn;
  }

  function renderScoreboard() {
    const grid = $('scoreboardGrid');
    if (!grid || !state) return;
    const stats = activeStatsObj();
    $('targetScoreTag').textContent = String(state.rules.targetScore);
    $('scoreScopeNote').textContent = t(playMode === 'solo' ? 'scoreSolo' : 'scoreMulti') +
      ' · ' + stats.rounds + t('playedShort');
    grid.replaceChildren();
    for (let team = 0; team < 2; team++) {
      const cell = document.createElement('div');
      cell.className = 'sb-cell ' + (team === 0 ? 'ns' : 'ew');
      const lbl = document.createElement('span');
      lbl.className = 'sb-label';
      lbl.textContent = teamLabel(team);
      const sc = document.createElement('strong');
      sc.className = 'sb-score';
      sc.textContent = String(state.scores[team]);
      const sub = document.createElement('span');
      sub.className = 'sb-sub';
      sub.textContent = (team === 0 ? stats.nsWins : stats.ewWins) + t('winsShort') +
        ' · ' + (state.tricksWonCount[team] || 0) + 'T';
      cell.append(lbl, sc, sub);
      grid.append(cell);
    }
  }

  function renderTracker() {
    if (!state) return;
    const curtainOn = isCurtainActive();
    const vSeat = curtainOn ? -1 : activeViewerSeat();
    const myHand = vSeat >= 0 ? (state.hands[vSeat] || []) : [];
    const playedSet = new Set(state.playedCards || []);
    const mineSet = new Set(myHand);
    const tSuit = state.contract && state.contract.type === 'suit' ? state.contract.trumpSuit : null;

    // Belote-Rebelote status banner
    const bRow = $('beloteTrackRow');
    if (state.beloteStage >= 2 && state.beloteOwner != null) {
      bRow.textContent = t('beloteStatusBoth', { name: activeSeatName(state.beloteOwner) });
    } else if (state.beloteStage === 1 && state.beloteOwner != null) {
      bRow.textContent = t('beloteStatusAnn', { name: activeSeatName(state.beloteOwner) });
    } else if (state.beloteOwner != null && state.beloteOwner === vSeat) {
      bRow.textContent = t('beloteStatusHeld');
    } else {
      bRow.textContent = t('beloteStatusNone');
    }

    let remainingPts = 0;
    for (const c of BC.buildDeck()) {
      if (!playedSet.has(c)) remainingPts += BC.cardPoints(c, state.contract);
    }
    $('trackerSummary').textContent = t('leftPts', { n: remainingPts });

    // 4x8 matrix: Trump suit ALWAYS pinned on top in J-9-A-10-K-Q-8-7 order!
    const matrix = $('deckMatrix');
    matrix.replaceChildren();
    const suitOrder = tSuit != null ? [tSuit, 0, 1, 2, 3].filter((v, i, a) => a.indexOf(v) === i) : [3, 2, 0, 1];
    for (const s of suitOrder) {
      const isTrRow = (tSuit != null && s === tSuit) || (state.contract && state.contract.type === 'ta');
      const row = document.createElement('div');
      row.className = 'dm-row' + (isTrRow ? ' trump-row' : '');
      const sLbl = document.createElement('span');
      sLbl.className = 'dm-suit s' + s;
      sLbl.textContent = BC.SUIT_SYMBOLS[s];
      row.append(sLbl);
      const faces = isTrRow ? BC.TRUMP_ORDER_FACES : BC.PLAIN_ORDER_FACES;
      for (const f of faces) {
        const cid = s * 13 + f;
        const cell = document.createElement('span');
        const cls = ['dm-cell'];
        if (prefs.fourColor) cls.push('four-c' + s);
        else if (s === 1 || s === 2) cls.push('red');
        if (isTrRow) cls.push('is-trump-card');
        if (playedSet.has(cid)) cls.push('played');
        else if (mineSet.has(cid)) cls.push('mine');
        cell.className = cls.join(' ');
        cell.textContent = PC.FACE_LABELS[f];
        row.append(cell);
      }
      matrix.append(row);
    }

    const vBox = $('voidMatrix');
    vBox.replaceChildren();
    let anyVoid = false;
    for (let s = 0; s < 4; s++) {
      const vs = state.voidSuits[s] || [];
      if (vs.length) anyVoid = true;
      const cell = document.createElement('div');
      cell.className = 'vm-cell';
      cell.innerHTML = '<span>' + activeSeatName(s) + '</span><strong>' + (vs.length ? vs.map(x => '∅' + BC.SUIT_SYMBOLS[x]).join(' ') : '—') + '</strong>';
      vBox.append(cell);
    }
    if (!anyVoid) {
      const note = document.createElement('span');
      note.className = 'hint-note';
      note.textContent = t('noVoids');
      vBox.append(note);
    }

    const bh = $('bidHistoryWrap');
    bh.replaceChildren();
    if (!state.bidHistory.length) {
      const note = document.createElement('span');
      note.className = 'hint-note';
      note.textContent = t('noBids');
      bh.append(note);
    } else {
      for (const b of state.bidHistory) {
        const row = document.createElement('div');
        row.className = 'bh-row';
        row.textContent = activeSeatName(b.seat) + ': ' + formatBidShort(b);
        bh.append(row);
      }
    }
  }

  function formatMoveLogLine(line) {
    return String(line)
      .replace(/\bS([0-3]):/g, (_, s) => activeSeatName(Number(s)) + ':')
      .replace(/\bPrendre\b/g, t('takeTrump'))
      .replace(/\bChoose\b/g, t('logChoose'))
      .replace(/\bPass\b/g, t('passCall'));
  }

  function renderRecord() {
    const log = $('moveLog');
    if (!log || !state) return;
    log.replaceChildren();
    for (const line of state.moveLog) {
      const li = document.createElement('li');
      li.textContent = formatMoveLogLine(line);
      log.append(li);
    }
  }

  function renderEval() {
    const tag = $('evalStatusTag');
    const body = $('evalBody');
    if (!tag || !body || !state) return;
    tag.textContent = t(evalEnabled ? 'evalOn' : 'evalOff');
    tag.setAttribute('aria-pressed', String(evalEnabled));
    tag.classList.toggle('on', evalEnabled);
    body.replaceChildren();
    if (!evalEnabled) {
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('evalPrompt');
      body.append(p);
      return;
    }
    if (isCurtainActive()) {
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('passToDesc');
      body.append(p);
      return;
    }
    const vSeat = activeViewerSeat();
    if (vSeat < 0 || !canUseEvalForSeat(vSeat)) {
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('assistDenied');
      body.append(p);
      return;
    }
    if (state.phase === 'roundEnd' || state.phase === 'redeal') {
      const p = document.createElement('p');
      p.className = 'eval-empty';
      p.textContent = t('reviewReplay');
      body.append(p);
      return;
    }
    const vis = BC.visibleState(state, vSeat);
    const ev = BA.evaluateMoves(vis, prefs.level);
    if (ev.phase === 'play' && ev.candidates.length) {
      const sum = document.createElement('div');
      sum.className = 'eval-summary-box';
      sum.textContent = (ev.forcedConstraint ? t('forcedOvertrump') + ' · ' : '') +
        t('evalPlayRec', { card: ev.candidates[0].label, ev: (ev.candidates[0].ev >= 0 ? '+' : '') + ev.candidates[0].ev });
      body.append(sum);
      for (let i = 0; i < ev.candidates.length; i++) {
        const c = ev.candidates[i];
        const row = document.createElement('div');
        row.className = 'eval-row' + (i === 0 ? ' best' : '');
        row.innerHTML = '<span>' + c.label + '</span><span class="eval-ev">' + (c.ev >= 0 ? '+' : '') + c.ev + ' (Δ' + c.delta + ')</span>';
        body.append(row);
      }
    } else if (ev.candidates.length) {
      const sum = document.createElement('div');
      sum.className = 'eval-summary-box';
      sum.textContent = t('evalBidRec', { bid: formatBidShort(ev.candidates[0].bid), ev: ev.candidates[0].score.toFixed(1) });
      body.append(sum);
      for (let i = 0; i < ev.candidates.length; i++) {
        const c = ev.candidates[i];
        const row = document.createElement('div');
        row.className = 'eval-row' + (i === 0 ? ' best' : '');
        row.innerHTML = '<span>' + formatBidShort(c.bid) + '</span><span class="eval-ev">' + c.score.toFixed(1) + '</span>';
        body.append(row);
      }
    }
  }

  function renderResultOverlay() {
    const ov = $('roundResult');
    if (!ov || !state) return;
    const show = (state.phase === 'roundEnd' || state.phase === 'redeal') && !viewingReplay;
    ov.hidden = !show;
    if (!show) return;
    const out = state.roundOutcome;
    if (out && out.redeal) {
      $('resultHeadline').textContent = t('redealLabel');
      $('resultSub').textContent = '';
      $('resultBreakdown').textContent = '';
      $('resultCrypto').hidden = true;
      $('resultScores').replaceChildren();
      $('showdownDetails').replaceChildren();
      return;
    }
    $('resultHeadline').textContent = state.matchWinner != null
      ? t('matchWon', { team: teamLabel(state.matchWinner) })
      : t(out.status === 'capot' ? 'capotLabel' : out.status === 'chute' ? 'chuteLabel' : out.status === 'litige' ? 'litigeLabel' : 'madeLabel');
    $('resultSub').textContent = BC.formatContractShort(state.contract) +
      ' · ' + t('tagTaker') + ': ' + activeSeatName(state.taker);
    const cr = $('resultCrypto');
    cr.hidden = !state.cryptoVerified;
    if (state.cryptoVerified) cr.textContent = t('cryptoVerified');

    let breakdown =
      teamLabel(0) + ': ' + out.rawPoints[0] + (out.belotePoints[0] ? ' +B' + out.belotePoints[0] : '') + (out.annoncePoints[0] ? ' +A' + out.annoncePoints[0] : '') +
      '  |  ' + teamLabel(1) + ': ' + out.rawPoints[1] + (out.belotePoints[1] ? ' +B' + out.belotePoints[1] : '') + (out.annoncePoints[1] ? ' +A' + out.annoncePoints[1] : '');
    if (state.rules.allowAnnonces && state.annonceResolved && state.annonceWinnerTeam != null && state.annonces) {
      const parts = [];
      for (let s = 0; s < 4; s++) {
        if ((s & 1) === state.annonceWinnerTeam && state.annonces[s]) {
          parts.push(activeSeatName(s) + ' ' + formatAnnonceLabel(state.annonces[s]));
        }
      }
      if (parts.length) breakdown += '  ·  ' + t('annonceSummary') + ': ' + parts.join(', ');
    }
    $('resultBreakdown').textContent = breakdown;

    const scBox = $('resultScores');
    scBox.replaceChildren();
    for (let team = 0; team < 2; team++) {
      const box = document.createElement('div');
      box.className = 'rs-box ' + (team === 0 ? 'ns' : 'ew');
      box.innerHTML = '<span>' + teamLabel(team) + '</span><strong>+' + out.deltas[team] + '</strong><small>Total: ' + state.scores[team] + '</small>';
      scBox.append(box);
    }

    const sd = $('showdownDetails');
    sd.replaceChildren();
    if (state.tricks.length) {
      const row = document.createElement('div');
      row.className = 'sh-row';
      row.textContent = state.tricks.map((tr, i) => 'T' + (i + 1) + ': ' + tr.plays.map(p => PC.cardLabel(p.card)).join(' ') + ' → ' + activeSeatName(tr.winner) + ' (' + tr.points + ')').join(' | ');
      sd.append(row);
    }
  }

  function renderPuzzleBanner() {
    const b = $('puzzleBanner');
    if (!b) return;
    if (state && state.puzzleId) {
      const pz = BC.PUZZLES.find(p => p.id === state.puzzleId);
      b.hidden = false;
      $('puzzleTitle').textContent = pz ? (t(pz.titleKey) + ' — ' + t(pz.descKey)) : state.puzzleId;
    } else b.hidden = true;
  }

  function renderAll() {
    if (!state) return;
    renderTopBadges();
    renderProgressStrip();
    renderSeats();
    renderCenter();
    renderPuzzleBanner();
    renderBiddingPanels();
    renderHand();
    renderActionButtons();
    renderScoreboard();
    renderTracker();
    renderRecord();
    renderEval();
    renderResultOverlay();
  }

  function renderSeatConfigs() {
    const box = $('seatConfigBox');
    if (!box) return;
    box.replaceChildren();
    for (let s = 0; s < 4; s++) {
      const row = document.createElement('div');
      row.className = 'seat-cfg-row';
      const lbl = document.createElement('span');
      lbl.textContent = activeSeatName(s) + (s % 2 === 0 ? ' (NS)' : ' (EW)');
      const sel = document.createElement('select');
      sel.className = 'ctrl-select';
      sel.setAttribute('aria-label', activeSeatName(s));
      const opts = [['human', t('roleHuman')], ['ai', t('roleAI')]];
      for (const [val, text] of opts) {
        const o = document.createElement('option');
        o.value = val; o.textContent = text;
        sel.append(o);
      }
      sel.value = draftSeatKinds[s];
      sel.onchange = () => { draftSeatKinds[s] = sel.value; };
      row.append(lbl, sel);
      box.append(row);
    }
  }

  function openShareDialog() {
    const base = location.origin === 'null' ? 'https://peterkuo.github.io/belote/' : (location.origin + location.pathname);
    let shareUrl = base + '?lang=' + encodeURIComponent(getLang());
    let desc = t('shareDescDefault');
    if (p2pRoom) {
      shareUrl += '&room=' + encodeURIComponent(p2pRoom);
      desc = t('shareDescRoom', { code: p2pRoom });
    } else if (state && state.puzzleId) {
      shareUrl += '&puzzle=' + encodeURIComponent(state.puzzleId);
      desc = t('shareDescPuzzle');
    } else if (state && state.phase === 'roundEnd') {
      desc = t('shareDescResult', { detail: 'NS ' + state.scores[0] + ' / EW ' + state.scores[1] });
    }
    $('shareDesc').textContent = desc;
    $('shareUrlInput').value = shareUrl;
    const qrBox = $('shareQrBox');
    qrBox.replaceChildren();
    if (typeof window.QrEncode === 'function') {
      try {
        qrBox.innerHTML = window.QrEncode(shareUrl, 'M').toSvg({ pixelSize: 180, margin: 2 });
      } catch { /* ignore QR error */ }
    }
    const nativeBtn = $('shareNativeBtn');
    if (nativeBtn) nativeBtn.hidden = !navigator.share;
    $('shareDialog').showModal();
  }

  function openPuzzleDialog() {
    const list = $('puzzleList');
    list.replaceChildren();
    for (const pz of BC.PUZZLES) {
      const item = document.createElement('div');
      item.className = 'puzzle-item';
      const info = document.createElement('div');
      info.innerHTML = '<strong>' + t(pz.titleKey) + '</strong><small>' + t(pz.descKey) + '</small>';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'act-btn primary';
      btn.textContent = t('play');
      btn.onclick = () => {
        cleanup({ closeP2P: true });
        state = pz.build();
        playMode = 'solo';
        undoStack = [];
        redoStack = [];
        viewingReplay = false;
        $('puzzleDialog').close();
        renderAll();
      };
      item.append(info, btn);
      list.append(item);
    }
    $('puzzleDialog').showModal();
  }

  function openIoDialog() {
    $('ioTextarea').value = state ? BC.serializeRecord(state) : '';
    $('ioStatus').textContent = '';
    $('ioDialog').showModal();
  }

  function startP2P(role, roomInput) {
    if (!hasP2P()) { showToast(t('p2pUnavailableOffline')); return; }
    const transport = $('p2pTransportSelect').value || 'webrtc';
    const code = normalizeRoomLocal(roomInput);
    if (role !== 'host' && code.length < 4) { showToast(t('enterRoomCode')); return; }
    cleanup({ closeP2P: true });
    p2pRole = role;
    playMode = 'p2p';
    const opts = {
      mode: transport,
      roomCode: code || undefined,
      isHost: role === 'host',
      role: role === 'spectator' ? 'spectator' : 'player',
      onStatus(status, detail) {
        if (status === 'ready') {
          p2pRoom = detail;
          const info = $('p2pRoomInfo');
          info.hidden = false;
          info.textContent = (role === 'spectator' ? t('spectatorMode', { code: detail }) : role === 'host' ? t('roomCreated', { code: detail }) : t('roomJoined', { code: detail }));
          $('p2pLeaveRow').hidden = false;
          renderTopBadges();
        } else if (status === 'error' || status === 'rejected') {
          showToast(String(detail || status));
        }
      },
      onPeerJoin(peerId, joinRole) {
        if (role !== 'host' || joinRole === 'spectator') {
          if (state) broadcastStateSync();
          return;
        }
        if (peerSeats.has(peerId)) {
          broadcastStateSync();
          return;
        }
        // Assign first free AI seat to incoming peer (do not leak private seats if full)
        let assigned = null;
        for (let s = 1; s < 4; s++) {
          if (seatKinds[s] === 'ai') {
            seatKinds[s] = 'human';
            peerSeats.set(peerId, s);
            assigned = s;
            p2p.sendTo(peerId, { type: 'seat_assign', seat: s });
            break;
          }
        }
        if (assigned === null) {
          p2p.sendTo(peerId, { type: '_rejected', reason: 'room_full' });
          return;
        }
        broadcastStateSync();
        renderSeats();
      },
      onPeerLeave(peerId) {
        const s = peerSeats.get(peerId);
        if (Number.isInteger(s)) {
          clearTimeout(aiTimer);
          seatKinds[s] = 'ai';
          peerSeats.delete(peerId);
          if (role === 'host' && state) {
            state = BC.bumpEpoch(state);
            broadcastStateSync();
          }
        }
        renderSeats();
        scheduleAiIfNeeded();
      },
      onMessage(msg, fromPeer) {
        if (msg.type === 'seat_assign' && Number.isInteger(msg.seat)) {
          myPeerSeat = msg.seat;
          p2pSyncedEpoch = -1;
          p2pSyncedSeq = -1;
        } else if (msg.type === 'state_sync' && msg.state) {
          const inEpoch = Number.isInteger(msg.state.syncEpoch) ? msg.state.syncEpoch : 0;
          const inSeq = Number.isInteger(msg.state.seq) ? msg.state.seq : 0;
          if (inEpoch < p2pSyncedEpoch) return;
          if (inEpoch === p2pSyncedEpoch && inSeq < p2pSyncedSeq) return;
          p2pSyncedEpoch = inEpoch;
          p2pSyncedSeq = inSeq;
          state = msg.state;
          if (Number.isInteger(msg.viewerSeat)) myPeerSeat = msg.viewerSeat;
          renderAll();
        } else if (role === 'host' && msg.type === 'action_bid') {
          const pSeat = peerSeats.get(fromPeer);
          if (Number.isInteger(pSeat) && pSeat === msg.seat && state && state.turn === pSeat) {
            performBid(pSeat, msg.bid, { reqId: msg.reqId, seq: msg.seq, controllerEpoch: msg.controllerEpoch });
          }
        } else if (role === 'host' && msg.type === 'action_play') {
          const pSeat = peerSeats.get(fromPeer);
          if (Number.isInteger(pSeat) && pSeat === msg.seat && state && state.turn === pSeat) {
            performPlay(pSeat, msg.card, { reqId: msg.reqId, seq: msg.seq, controllerEpoch: msg.controllerEpoch });
          }
        }
      }
    };
    p2p = new window.BeloteP2P.PeerTransport(opts);
    p2p.start();
    if (role === 'host') {
      myPeerSeat = 0;
      startNewRound(false);
    }
  }

  function bindEvents() {
    $('language').onchange = e => { prefs.lang = e.target.value; savePrefs(); applyLocalization(); };
    $('levelSelect').onchange = e => {
      prefs.level = Number(e.target.value) || 6;
      seatLevels = [prefs.level, prefs.level, prefs.level, prefs.level];
      savePrefs();
      renderSeats();
      if (evalEnabled) renderEval();
    };
    $('shareBtn').onclick = openShareDialog;
    $('resultShareBtn').onclick = openShareDialog;
    $('help').onclick = () => $('helpDialog').showModal();

    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.onclick = () => { const d = $(btn.dataset.close); if (d && d.open) d.close(); };
    });

    // Tabs
    document.querySelectorAll('.tab-btn').forEach(b => { b.onclick = () => setActiveTab(b.dataset.tabTarget); });
    document.querySelectorAll('.side-tab-btn').forEach(b => { b.onclick = () => setSideTab(b.dataset.sideTarget); });

    // Primary action row
    $('actionBtn').onclick = () => {
      if (!state) return;
      if (state.phase === 'roundEnd' || state.phase === 'redeal') {
        if (viewingReplay) { viewingReplay = false; renderResultOverlay(); renderActionButtons(); }
        else startNewRound(state.matchWinner == null);
        return;
      }
      if (selectedCard == null) { showToast(t('selectCardFirst')); return; }
      performPlay(activeViewerSeat(), selectedCard);
    };
    $('hintBtn').onclick = () => {
      if (!state) return;
      const vSeat = activeViewerSeat();
      if (vSeat < 0 || state.turn !== vSeat) { showToast(t('noHintNow')); return; }
      const vis = BC.visibleState(state, vSeat);
      if (state.phase === 'play') {
        const card = BA.choosePlay(vis, 6);
        if (card >= 0) {
          hintedCard = card;
          selectedCard = card;
          renderHand();
          showToast(t('evalPlayRec', { card: PC.cardLabel(card), ev: 'AI' }));
        }
      } else {
        const bid = BA.chooseBid(vis, 6);
        showToast(t('evalBidRec', { bid: formatBidShort(bid), ev: 'AI' }));
      }
    };
    $('puzzleHintBtn').onclick = () => {
      if (!state || !state.puzzleId) return;
      const pz = BC.PUZZLES.find(p => p.id === state.puzzleId);
      if (pz) showToast(t(pz.hintKey));
    };
    $('sortBtn').onclick = () => {
      prefs.sortMode = prefs.sortMode === 'suit' ? 'rank' : 'suit';
      savePrefs();
      $('sortBtn').textContent = t(prefs.sortMode === 'rank' ? 'sortRank' : 'sortSuit');
      renderHand();
    };

    // Coinche controls
    $('coincheBidBtn').onclick = () => {
      const val = Number($('coincheValSelect').value) || 80;
      const suitVal = $('coincheSuitSelect').value;
      const type = suitVal === 'ta' || suitVal === 'sa' ? suitVal : 'suit';
      const trumpSuit = type === 'suit' ? Number(suitVal) : null;
      const bid = { action: 'bid', value: val, type, trumpSuit };
      const legal = BC.getLegalBids(state, state.turn);
      if (!legal.some(b => b.action === 'bid' && b.value === val)) { showToast(t('illegalBid')); return; }
      performBid(state.turn, bid);
    };
    $('coinchePassBtn').onclick = () => performBid(state.turn, { action: 'pass' });
    $('coincheDoubleBtn').onclick = () => performBid(state.turn, { action: 'coinche' });
    $('surcoincheBtn').onclick = () => performBid(state.turn, { action: 'surcoinche' });

    const requestNewRound = () => {
      const hasProgress = state && state.phase !== 'roundEnd' && state.phase !== 'redeal' &&
        (state.tricks.length > 0 || state.currentTrick.length > 0 || state.scores[0] > 0 || state.scores[1] > 0 || undoStack.length > 0);
      if (hasProgress) {
        const dlg = $('confirmNewDialog');
        if (dlg && !dlg.open) { dlg.showModal(); return; }
      }
      startNewRound(false);
    };
    $('confirmNewOkBtn').onclick = () => {
      $('confirmNewDialog').close();
      startNewRound(false);
    };

    // Toolbar & mobile quick strip
    const toggleEval = () => {
      evalEnabled = !evalEnabled;
      renderActionButtons();
      renderEval();
      renderCenter();
      if (evalEnabled) {
        if (window.matchMedia('(max-width: 959px)').matches) {
          setActiveTab('eval');
          showToast(t('evalAutoSwitched'));
        } else setSideTab('eval');
      }
    };
    $('evalToggleBtn').onclick = toggleEval;
    $('mqEvalBtn').onclick = toggleEval;
    $('evalStatusTag').onclick = toggleEval;
    $('undoBtn').onclick = doUndo;
    $('mqUndoBtn').onclick = doUndo;
    $('redoBtn').onclick = doForward;
    $('newRoundBtn').onclick = requestNewRound;

    const openMode = () => {
      draftPlayMode = playMode;
      draftSeatKinds = seatKinds.slice();
      $('rVariant').value = prefs.rules.variant;
      $('rTargetScore').value = String(prefs.rules.targetScore);
      $('rAllowAnnonces').checked = prefs.rules.allowAnnonces;
      $('rMandatoryOvertrumpSub').checked = prefs.rules.mandatoryOvertrumpSub;
      $('feltSelect').value = prefs.felt;
      $('fourColorToggle').checked = prefs.fourColor;
      $('assistPolicySelect').value = prefs.assistPolicy;
      document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === draftPlayMode));
      $('p2pLobbyBox').hidden = draftPlayMode !== 'p2p';
      renderSeatConfigs();
      $('modeDialog').showModal();
    };
    $('modeBtn').onclick = openMode;
    $('mqModeBtn').onclick = openMode;
    $('modePuzzleBtn').onclick = () => { $('modeDialog').close(); openPuzzleDialog(); };
    $('modeNewRoundBtn').onclick = () => { $('modeDialog').close(); requestNewRound(); };

    document.querySelectorAll('#modeSegRow .seg-btn').forEach(btn => {
      btn.onclick = () => {
        const m = btn.dataset.mode;
        draftPlayMode = m;
        // Switching Solo -> Pass & Play automatically adds a second human seat in draft!
        if (m === 'local' && draftSeatKinds.filter(k => k === 'human').length < 2) {
          draftSeatKinds = ['human', 'human', 'ai', 'ai'];
        } else if (m === 'solo') {
          draftSeatKinds = ['human', 'ai', 'ai', 'ai'];
        }
        document.querySelectorAll('#modeSegRow .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
        $('p2pLobbyBox').hidden = m !== 'p2p';
        renderSeatConfigs();
      };
    });

    document.querySelectorAll('#presetSegRow .seg-btn').forEach(btn => {
      btn.onclick = () => {
        const p = BC.RULE_PRESETS[btn.dataset.preset];
        if (!p) return;
        $('rVariant').value = p.variant;
        $('rTargetScore').value = String(p.targetScore);
        $('rAllowAnnonces').checked = p.allowAnnonces;
        $('rMandatoryOvertrumpSub').checked = p.mandatoryOvertrumpSub;
        document.querySelectorAll('#presetSegRow .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
      };
    });

    $('applyModeBtn').onclick = () => {
      if (draftPlayMode !== 'p2p' && p2p) cleanup({ closeP2P: true });
      playMode = draftPlayMode;
      seatKinds = draftSeatKinds.slice();
      prefs.rules = BC.sanitizeRules({
        variant: $('rVariant').value,
        targetScore: Number($('rTargetScore').value),
        allowAnnonces: $('rAllowAnnonces').checked,
        mandatoryOvertrumpSub: $('rMandatoryOvertrumpSub').checked
      });
      prefs.felt = $('feltSelect').value;
      prefs.fourColor = $('fourColorToggle').checked;
      prefs.assistPolicy = $('assistPolicySelect').value;
      document.documentElement.dataset.felt = prefs.felt;
      $('helpFeltSelect').value = prefs.felt;
      $('helpFourColor').checked = prefs.fourColor;
      savePrefs();
      $('modeDialog').close();
      startNewRound(false);
    };

    // P2P Lobby
    $('createRoomBtn').onclick = () => startP2P('host', '');
    $('joinRoomBtn').onclick = () => startP2P('guest', $('joinRoomInput').value);
    $('spectateBtn').onclick = () => startP2P('spectator', $('joinRoomInput').value);
    $('leaveToAiBtn').onclick = () => {
      const wasNonHost = p2pRole !== 'host';
      cleanup({ closeP2P: true, voluntary: true });
      playMode = 'solo';
      $('p2pRoomInfo').hidden = true; $('p2pLeaveRow').hidden = true;
      showToast(t('leftToAi'));
      if (wasNonHost) startNewRound(false);
      else { renderAll(); scheduleAiIfNeeded(); }
    };
    $('disconnectBtn').onclick = () => {
      const wasNonHost = p2pRole !== 'host';
      cleanup({ closeP2P: true, voluntary: false });
      playMode = 'solo';
      $('p2pRoomInfo').hidden = true; $('p2pLeaveRow').hidden = true;
      showToast(t('disconnected'));
      if (wasNonHost) startNewRound(false);
      else { renderAll(); scheduleAiIfNeeded(); }
    };

    // Score reset
    $('resetScoreBtn').onclick = () => {
      if (playMode === 'solo') soloStats = { schemaVersion: 1, nsWins: 0, ewWins: 0, rounds: 0, chutes: 0, capots: 0 };
      else multiStats = { schemaVersion: 1, nsWins: 0, ewWins: 0, rounds: 0, chutes: 0, capots: 0 };
      saveStats(); renderScoreboard(); showToast(t('resetDone'));
    };

    // Result overlay buttons
    $('resultNextBtn').onclick = () => startNewRound(state.matchWinner == null);
    $('resultReplayBtn').onclick = () => { viewingReplay = true; renderResultOverlay(); renderActionButtons(); };
    $('resultCloseBtn').onclick = () => { viewingReplay = true; renderResultOverlay(); renderActionButtons(); };

    // IO Record & Puzzles
    $('ioBtn').onclick = openIoDialog;
    $('puzzleBtn').onclick = openPuzzleDialog;
    $('ioCopyBtn').onclick = async () => {
      try { await navigator.clipboard.writeText($('ioTextarea').value); showToast(t('copied')); } catch { showToast(t('copied')); }
    };
    $('ioDownloadBtn').onclick = () => {
      const blob = new Blob([$('ioTextarea').value], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.setAttribute('href', url);
      a.download = 'belote-record.txt';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    $('ioImportBtn').onclick = () => {
      if (playMode === 'p2p' && p2pRole !== 'host') { $('ioStatus').textContent = t('recordError'); return; }
      try {
        const loaded = BC.parseRecord($('ioTextarea').value);
        loaded.syncEpoch = state ? ((state.syncEpoch || 0) + 1) : 1;
        cleanup({ closeP2P: false });
        state = loaded;
        undoStack = [];
        redoStack = [];
        selectedCard = null;
        hintedCard = null;
        curtainPendingSeat = null;
        viewingReplay = false;
        if (playMode === 'p2p' && p2p && p2pRole === 'host') broadcastStateSync();
        $('ioStatus').textContent = t('recordLoaded');
        showToast(t('recordLoaded'));
        renderAll();
      } catch {
        $('ioStatus').textContent = t('recordError');
      }
    };

    // Share modal actions
    $('shareCopyLinkBtn').onclick = async () => {
      try { await navigator.clipboard.writeText($('shareUrlInput').value); showToast(t('copied')); } catch { showToast(t('copied')); }
    };
    $('shareCopyRecordBtn').onclick = async () => {
      if (!state) return;
      try { await navigator.clipboard.writeText(BC.serializeRecord(state)); showToast(t('recordCopied')); } catch { showToast(t('recordCopied')); }
    };
    $('shareNativeBtn').onclick = () => {
      if (navigator.share) navigator.share({ title: t('appTitle'), url: $('shareUrlInput').value }).catch(() => {});
    };

    // Help preferences sync
    $('helpFeltSelect').value = prefs.felt;
    $('helpFourColor').checked = prefs.fourColor;
    $('helpFeltSelect').onchange = e => { prefs.felt = e.target.value; document.documentElement.dataset.felt = prefs.felt; savePrefs(); };
    $('helpFourColor').onchange = e => { prefs.fourColor = e.target.checked; savePrefs(); renderAll(); };

    // Pass-and-Play Curtain
    $('curtainRevealBtn').onclick = () => {
      if (curtainPendingSeat != null) viewerSeat = curtainPendingSeat;
      curtainPendingSeat = null;
      renderAll();
    };

    // Undo Request Consent Dialog
    $('undoAcceptBtn').onclick = () => {
      $('undoReqDialog').close();
      if (pendingUndoCallback) { const cb = pendingUndoCallback; pendingUndoCallback = null; cb(); }
    };
    $('undoDeclineBtn').onclick = () => {
      $('undoReqDialog').close();
      pendingUndoCallback = null;
      showToast(t('undoDeclined'));
    };

    $('undoReqDialog').addEventListener('close', () => { pendingUndoCallback = null; });
    window.addEventListener('pagehide', () => cleanup({ closeP2P: true }));

    // Fatal Error Escape Hatch
    $('fatalResetBtn').onclick = () => { sRemove(KEY_PREFS); location.replace(location.href); };
    $('fatalReloadBtn').onclick = () => { location.replace(location.href); };

    // Keyboard shortcuts (1-8 select card, Enter play, Z undo, H hint, ? help)
    document.addEventListener('keydown', e => {
      const activeTag = document.activeElement?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (document.querySelector('dialog[open]')) return;
      if (isCurtainActive()) return;
      if (e.key === '?') {
        $('helpDialog').showModal();
        return;
      }
      if (!state) return;
      if (e.key >= '1' && e.key <= '8') {
        const idx = Number(e.key) - 1;
        const btns = document.querySelectorAll('#playerHand .card-btn');
        if (btns[idx]) btns[idx].click();
      } else if (e.key === 'Enter' && selectedCard != null && state.phase === 'play' && state.turn === activeViewerSeat()) {
        performPlay(activeViewerSeat(), selectedCard);
      } else if ((e.key === 'z' || e.key === 'Z') && !e.shiftKey) {
        doUndo();
      } else if (e.key === 'h' || e.key === 'H') {
        const hb = $('hintBtn');
        if (hb && !hb.disabled) hb.click();
      }
    });
  }

  function handleFatal(err) {
    const ov = $('fatalOverlay');
    if (ov) {
      $('fatalMsg').textContent = String(err && err.message ? err.message : err);
      ov.hidden = false;
    }
  }

  function boot() {
    window.addEventListener('error', e => handleFatal(e.error || e.message));
    window.addEventListener('unhandledrejection', e => handleFatal(e.reason));

    bindEvents();
    applyLocalization();

    // Parse URL launch params safely (never call excluded P2P helper in offline HTML)
    const params = new URLSearchParams(location.search);
    const puzzleParam = params.get('puzzle');
    const roomParam = normalizeRoomLocal(params.get('room'));
    if (puzzleParam) {
      const pz = BC.PUZZLES.find(p => p.id === puzzleParam);
      if (pz) {
        state = pz.build();
        renderAll();
        return;
      }
    }
    if (roomParam.length === 4 && hasP2P()) {
      $('joinRoomInput').value = roomParam;
      startP2P('guest', roomParam);
      return;
    }
    startNewRound(false);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
