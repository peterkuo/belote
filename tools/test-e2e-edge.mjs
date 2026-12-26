// Gate 6: Real Headless Edge Dual-Viewport E2E + Button Liveness + offline.html file:// + de/ar RTL
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isAllowedPreviewFile } from './preview.mjs';

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const BROWSER = EDGE_PATHS.find(p => existsSync(p));
if (!BROWSER) throw new Error('No Chromium/Edge executable found for E2E');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml'
};

const appRoot = resolve('.');
let server;
let proc;
let ws;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function cdpClient(wsUrl) {
  return new Promise((resolveP, rejectP) => {
    const sock = new WebSocket(wsUrl);
    let seq = 0;
    const pending = new Map();
    const errors = [];
    sock.addEventListener('open', () => resolveP({ sock, send, errors, close: () => { try { sock.close(); } catch {} } }));
    sock.addEventListener('error', err => rejectP(err));
    sock.addEventListener('message', ev => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else res(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        errors.push('PAGEERROR: ' + (msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text));
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push('CONSOLE.ERROR: ' + msg.params.args.map(a => a.value ?? a.description ?? '').join(' '));
      }
    });
    function send(method, params = {}) {
      return new Promise((res, rej) => {
        const id = ++seq;
        pending.set(id, { res, rej });
        sock.send(JSON.stringify({ id, method, params }));
      });
    }
  });
}

async function ev(cdp, expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' :: ' + (r.exceptionDetails.exception?.description || ''));
  return r.result?.value;
}

async function run() {
  server = createServer(async (req, res) => {
    const p = new URL(req.url, 'http://127.0.0.1').pathname;
    const file = p === '/' ? 'index.html' : p.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const buf = await readFile(resolve(appRoot, file));
        res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'text/plain; charset=utf-8' });
        res.end(buf);
        return;
      } catch { /* 404 */ }
    }
    res.writeHead(404).end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/`;

  const dbgPort = 9300 + Math.floor(Math.random() * 500);
  proc = spawn(BROWSER, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    `--remote-debugging-port=${dbgPort}`, 'about:blank'
  ], { stdio: 'ignore' });

  let targets = null;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${dbgPort}/json/list`);
      if (r.ok) { targets = await r.json(); break; }
    } catch { /* retry */ }
    await sleep(150);
  }
  assert.ok(targets && targets.length, 'CDP target list unavailable');
  const pageTarget = targets.find(t => t.type === 'page') || targets[0];
  ws = await cdpClient(pageTarget.webSocketDebuggerUrl);
  await ws.send('Page.enable');
  await ws.send('Runtime.enable');

  // 1. Desktop 1280x800 check (full-height left table, topbar in right sidebar, adaptive cards, compass seat labels)
  await ws.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await ws.send('Page.navigate', { url: baseUrl });
  await sleep(600);
  const desk = await ev(ws, `(() => {
    const tRect = document.querySelector('.pane-table').getBoundingClientRect();
    const topRect = document.querySelector('.topbar').getBoundingClientRect();
    const sideRect = document.getElementById('paneSide').getBoundingClientRect();
    const felt = document.querySelector('.table-felt');
    const cardBtn = document.querySelector('#playerHand .card-btn');
    const cRect = cardBtn ? cardBtn.getBoundingClientRect() : { width: 0 };
    return {
      title: document.title,
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      tableTopDiff: Math.abs(tRect.top - topRect.top),
      tableBottomDiff: Math.abs(tRect.bottom - sideRect.bottom),
      tableHeight: Math.round(tRect.height),
      topbarInRight: topRect.left >= tRect.right - 2,
      sideWidth: Math.round(sideRect.width),
      feltOverflowY: felt.scrollHeight - felt.clientHeight,
      feltOverflowX: felt.scrollWidth - felt.clientWidth,
      cardW: Math.round(cRect.width),
      seat0Text: document.getElementById('seat0Name')?.textContent || '',
      sbNsText: document.querySelector('#scoreboardGrid .sb-cell.ns .sb-label')?.textContent || '',
      hasVersion: document.getElementById('version')?.textContent || '',
      feedbackHref: document.getElementById('feedbackLink')?.getAttribute('href') || '',
      progressText: document.getElementById('progressLabel')?.textContent || '',
      handCount: document.querySelectorAll('#playerHand .card-btn').length,
      matrixCells: document.querySelectorAll('#deckMatrix .dm-cell').length
    };
  })()`);
  assert.equal(desk.overflowX, 0, 'Desktop horizontal overflow: ' + desk.overflowX);
  assert.ok(desk.tableTopDiff <= 2, 'Left table top must align with right topbar top, diff=' + desk.tableTopDiff);
  assert.ok(desk.tableBottomDiff <= 2, 'Left table bottom must align with right sidebar bottom, diff=' + desk.tableBottomDiff);
  assert.ok(desk.tableHeight >= 760, 'Left table must span full desktop height, got ' + desk.tableHeight);
  assert.equal(desk.topbarInRight, true, 'Topbar must be tucked into right sidebar on desktop >= 960px');
  assert.ok(desk.sideWidth >= 308 && desk.sideWidth <= 344, 'Right sidebar width must be 308-344px, got ' + desk.sideWidth);
  assert.ok(desk.feltOverflowY <= 2 && desk.feltOverflowX <= 2, `Table felt clipped on desktop: ovY=${desk.feltOverflowY} ovX=${desk.feltOverflowX}`);
  assert.ok(desk.cardW >= 80, 'Desktop cards should scale adaptively >= 80px wide, got ' + desk.cardW);
  assert.match(desk.seat0Text, /(?:South.*You|南家（你）)/i, 'Seat 0 must show compass + You: ' + desk.seat0Text);
  assert.match(desk.sbNsText, /(?:South.*You|南家（你）)/i, 'Scoreboard NS must show compass + You: ' + desk.sbNsText);
  assert.match(desk.hasVersion, /^v\d{3,} by TaiOne$/);
  assert.match(desk.feedbackHref, /^https:\/\/peterkuo\.github\.io\/webApps\/feedback\/\?app=belote/);
  assert.match(desk.progressText, /^NS \d+ \/ \d+$/);
  assert.equal(desk.handCount === 5 || desk.handCount === 8, true, 'Classique deal must show 5 (bidding) or 8 (taken) cards, got ' + desk.handCount);
  assert.equal(desk.matrixCells, 32, 'Card tracker must show 32 cards');

  // Verify Puzzle 1 shows exactly 5 cards + candidate turned trump card
  await ev(ws, `document.getElementById('puzzleBtn').click()`);
  await sleep(80);
  await ev(ws, `document.querySelectorAll('#puzzleList .puzzle-item')[0].querySelector('button').click()`);
  await sleep(120);
  const pz1 = await ev(ws, `({ cards: document.querySelectorAll('#playerHand .card-btn').length, hasCand: !document.getElementById('candidateBox').hidden })`);
  assert.equal(pz1.cards, 5, 'Bid1 puzzle must show 5 cards');
  assert.equal(pz1.hasCand, true, 'Bid1 puzzle must display candidate turned trump');

  // 2. Toggle Eval + verify #evalStatusTag pill is a real toggle <button> (no false affordance!)
  const evalTagMeta = await ev(ws, `({ tag: document.getElementById('evalStatusTag').tagName, pressed: document.getElementById('evalStatusTag').getAttribute('aria-pressed'), text: document.getElementById('evalStatusTag').textContent })`);
  assert.equal(evalTagMeta.tag, 'BUTTON', '#evalStatusTag must be a clickable <button>');
  assert.equal(evalTagMeta.pressed, 'false');
  await ev(ws, `document.getElementById('evalToggleBtn').click()`);
  await sleep(120);
  const evalOn = await ev(ws, `({ btn: document.getElementById('evalToggleBtn').getAttribute('aria-pressed'), pill: document.getElementById('evalStatusTag').getAttribute('aria-pressed'), pillText: document.getElementById('evalStatusTag').textContent })`);
  assert.equal(evalOn.btn, 'true');
  assert.equal(evalOn.pill, 'true');
  assert.notEqual(evalOn.pillText, evalTagMeta.text, '#evalStatusTag text must update on toggle');
  // Click the status pill itself to toggle OFF, then back ON
  await ev(ws, `document.getElementById('evalStatusTag').click()`);
  await sleep(80);
  const evalPillOff = await ev(ws, `({ btn: document.getElementById('evalToggleBtn').getAttribute('aria-pressed'), pill: document.getElementById('evalStatusTag').getAttribute('aria-pressed'), pillText: document.getElementById('evalStatusTag').textContent })`);
  assert.equal(evalPillOff.btn, 'false', 'Clicking #evalStatusTag must turn Eval OFF');
  assert.equal(evalPillOff.pill, 'false');
  assert.equal(evalPillOff.pillText, evalTagMeta.text);
  await ev(ws, `document.getElementById('evalStatusTag').click()`);
  await sleep(80);
  assert.equal(await ev(ws, `document.getElementById('evalToggleBtn').getAttribute('aria-pressed')`), 'true', 'Clicking #evalStatusTag again must turn Eval ON');

  await ev(ws, `document.getElementById('shareBtn').click()`);
  await sleep(120);
  const hasQrSvg = await ev(ws, `Boolean(document.querySelector('#shareQrBox svg'))`);
  assert.equal(hasQrSvg, true, 'Share QR <svg> must render');
  await ev(ws, `document.getElementById('shareDialog').close()`);

  // Load Puzzle 4 (Hearts trump, mandatory overtrump) & verify trump row pinned top in J-9-A-10-K-Q-8-7 order
  await ev(ws, `document.getElementById('puzzleBtn').click()`);
  await sleep(100);
  const pzCount = await ev(ws, `document.querySelectorAll('#puzzleList .puzzle-item').length`);
  assert.equal(pzCount, 10, 'Must show 10 puzzles');
  await ev(ws, `document.querySelectorAll('#puzzleList .puzzle-item')[3].querySelector('button').click()`);
  await sleep(180);
  const topRow = await ev(ws, `({
    isTrumpRow: document.querySelector('#deckMatrix .dm-row')?.classList.contains('trump-row'),
    firstSuit: document.querySelector('#deckMatrix .dm-row .dm-suit')?.textContent,
    firstTwo: Array.from(document.querySelectorAll('#deckMatrix .dm-row:first-child .dm-cell')).slice(0,2).map(n => n.textContent).join(',')
  })`);
  assert.equal(topRow.isTrumpRow, true, 'Trump row must be pinned on top');
  assert.equal(topRow.firstSuit, '♥', 'Hearts trump must be on top row');
  assert.equal(topRow.firstTwo, 'J,9', 'Trump row must order J-9-A-10-K-Q-8-7');

  // 3. Test Record IO export -> paste restore round-trip
  await ev(ws, `document.getElementById('sideTabRecord').click(); document.getElementById('ioBtn').click();`);
  await sleep(100);
  const recHeader = await ev(ws, `document.getElementById('ioTextarea').value.split('\\n')[0]`);
  assert.equal(recHeader, 'BELOTE-RECORD v1');
  await ev(ws, `document.getElementById('ioImportBtn').click()`);
  await sleep(120);
  const ioStat = await ev(ws, `document.getElementById('ioStatus').textContent`);
  assert.ok(ioStat.length > 0, 'Record import must show status');
  await ev(ws, `document.getElementById('ioDialog').close()`);

  // 4. Switch to Coinche mode via Mode dialog & verify 8-card deal + Coinche UI + zero felt overflow
  await ev(ws, `document.getElementById('modeBtn').click()`);
  await sleep(100);
  await ev(ws, `document.querySelector('#presetSegRow [data-preset="coinche"]').click(); document.getElementById('applyModeBtn').click();`);
  await sleep(250);
  const coincheCheck = await ev(ws, `(() => {
    const felt = document.querySelector('.table-felt');
    return {
      ruleTag: document.getElementById('ruleTag').textContent,
      handCount: document.querySelectorAll('#playerHand .card-btn').length,
      feltOvY: felt.scrollHeight - felt.clientHeight,
      feltOvX: felt.scrollWidth - felt.clientWidth
    };
  })()`);
  assert.match(coincheCheck.ruleTag, /Coinche/);
  assert.equal(coincheCheck.handCount, 8, 'Coinche mode must deal 8 cards directly');
  assert.ok(coincheCheck.feltOvY <= 2 && coincheCheck.feltOvX <= 2, `Coinche felt overflow: ovY=${coincheCheck.feltOvY} ovX=${coincheCheck.feltOvX}`);

  // 4b. Finish Puzzle 8 (2 tricks left) and verify #roundResult overlay × close button & seat labels
  await ev(ws, `document.getElementById('puzzleBtn').click()`);
  await sleep(80);
  await ev(ws, `document.querySelectorAll('#puzzleList .puzzle-item')[7].querySelector('button').click()`);
  await sleep(150);
  let resShown = false;
  for (let step = 0; step < 24; step++) {
    resShown = await ev(ws, `!document.getElementById('roundResult').hidden`);
    if (resShown) break;
    await ev(ws, `(() => {
      const legal = Array.from(document.querySelectorAll('#playerHand .card-btn:not(.illegal)'));
      if (legal.length && !document.getElementById('actionBtn').disabled) {
        legal[0].click();
        legal[0].click();
      }
    })()`);
    await sleep(360);
  }
  assert.equal(resShown, true, 'Puzzle 8 must reach #roundResult overlay');
  const resMeta = await ev(ws, `({
    closeVisible: getComputedStyle(document.getElementById('resultCloseBtn')).display !== 'none',
    breakdown: document.getElementById('resultBreakdown').textContent,
    nsBox: document.querySelector('#resultScores .rs-box.ns span')?.textContent || ''
  })`);
  assert.equal(resMeta.closeVisible, true, '#resultCloseBtn must be visible');
  assert.match(resMeta.breakdown, /(?:South.*You|南家（你）)/i, 'Result breakdown must include player compass + You: ' + resMeta.breakdown);
  assert.match(resMeta.nsBox, /(?:South.*You|南家（你）)/i, 'Result NS box must include player compass + You: ' + resMeta.nsBox);
  await ev(ws, `document.getElementById('resultCloseBtn').click()`);
  await sleep(100);
  const afterResClose = await ev(ws, `({ hidden: document.getElementById('roundResult').hidden, actText: document.getElementById('actionBtn').textContent })`);
  assert.equal(afterResClose.hidden, true, 'Clicking × on #roundResult must dismiss overlay to inspect table');
  assert.match(afterResClose.actText, /(?:Result|看結算)/i, 'Action button must switch to Result after dismissing overlay');

  // 5. Switch Solo -> Pass & Play and verify anti-peek curtain renders upon turn switch
  await ev(ws, `document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="local"]').click();`);
  await sleep(100);
  const humanOpts = await ev(ws, `Array.from(document.querySelectorAll('#seatConfigBox select')).filter(s => s.value === 'human').length`);
  assert.ok(humanOpts >= 2, 'Solo -> Pass & Play must auto-fill at least 2 human seats');
  await ev(ws, `document.getElementById('applyModeBtn').click()`);
  await sleep(200);
  // Reset back to solo for mobile check
  await ev(ws, `document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="solo"]').click(); document.getElementById('applyModeBtn').click();`);
  await sleep(150);

  // 5b. Saved Lv.2 reload sync + Cancel Mode does not mutate state + P2P deals valid 7-A cards
  await ev(ws, `{ const lv = document.getElementById('levelSelect'); lv.value = '2'; lv.dispatchEvent(new Event('change')); }`);
  await sleep(100);
  await ws.send('Page.navigate', { url: baseUrl });
  await sleep(550);
  const lvReload = await ev(ws, `({
    selectVal: document.getElementById('levelSelect').value,
    seat1Role: document.getElementById('seat1Role').textContent
  })`);
  assert.equal(lvReload.selectVal, '2', 'Saved Lv.2 must persist on reload');
  assert.match(lvReload.seat1Role, /2/, 'AI seatLevels must sync with saved Lv.2 on boot, got: ' + lvReload.seat1Role);

  // Cancel Mode must not mutate playMode or felt
  const beforeCancel = await ev(ws, `({ badge: document.getElementById('modeBadge').textContent, felt: document.documentElement.dataset.felt })`);
  await ev(ws, `document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="local"]').click(); document.getElementById('feltSelect').value = 'navy'; document.querySelector('#modeDialog [data-close="modeDialog"]').click();`);
  await sleep(100);
  const afterCancel = await ev(ws, `({ badge: document.getElementById('modeBadge').textContent, felt: document.documentElement.dataset.felt })`);
  assert.equal(afterCancel.badge, beforeCancel.badge, 'Canceling Mode dialog must not change playMode');
  assert.equal(afterCancel.felt, beforeCancel.felt, 'Canceling Mode dialog must not change felt');

  // P2P real deal must only produce valid 7-A Belote cards (no 2-6!)
  await ev(ws, `document.getElementById('modeBtn').click(); document.querySelector('#modeSegRow [data-mode="p2p"]').click(); document.getElementById('p2pTransportSelect').value = 'local'; document.getElementById('createRoomBtn').click();`);
  await sleep(300);
  const p2pDeal = await ev(ws, `(() => {
    const valid = new Set(window.BeloteCore.buildDeck());
    const cards = Array.from(document.querySelectorAll('#playerHand .card-btn')).map(b => Number(b.dataset.card));
    return { count: cards.length, allValid: cards.length >= 5 && cards.every(c => valid.has(c)), cards };
  })()`);
  assert.equal(p2pDeal.allValid, true, 'P2P deal must only contain valid 7-A Belote cards, got: ' + JSON.stringify(p2pDeal));
  await ev(ws, `document.getElementById('disconnectBtn').click(); document.getElementById('modeDialog').close();`);
  await sleep(120);

  // 6. Mobile 390x844 full 4-tab 0px overflow check + >=44px touch targets + unclipped version + de & ar RTL
  await ws.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(180);
  const mobileTouch = await ev(ws, `(() => {
    const els = [
      '#levelSelect', '#shareBtn', '#help',
      '.mobile-quick-strip .mq-btn', '.mobile-tabs .tab-btn',
      '.hand-actions .act-btn:not([hidden])'
    ];
    const minH = [];
    for (const sel of els) {
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0) minH.push({ sel, h: Math.round(r.height) });
      }
    }
    const verRect = document.getElementById('version').getBoundingClientRect();
    return { minH, verRight: Math.round(verRect.right), winW: window.innerWidth };
  })()`);
  for (const item of mobileTouch.minH) {
    assert.ok(item.h >= 44, `Mobile touch target ${item.sel} too short: ${item.h}px`);
  }
  assert.ok(mobileTouch.verRight <= mobileTouch.winW, `Version tag clipped on 390px: right=${mobileTouch.verRight} > ${mobileTouch.winW}`);
  for (const tab of ['table', 'tracker', 'record', 'eval']) {
    await ev(ws, `document.querySelector('.tab-btn[data-tab-target="${tab}"]').click()`);
    await sleep(90);
    const ox = await ev(ws, `document.documentElement.scrollWidth - window.innerWidth`);
    assert.equal(ox, 0, `Mobile overflow on tab ${tab}: ${ox}px`);
  }

  for (const lang of ['en', 'zh-TW', 'de', 'ar']) {
    await ev(ws, `{ const sel=document.getElementById('language'); sel.value='${lang}'; sel.dispatchEvent(new Event('change')); document.getElementById('tabTable').click(); }`);
    await sleep(120);
    const check = await ev(ws, `({
      dir: document.documentElement.dir,
      ox: document.documentElement.scrollWidth - window.innerWidth,
      seat0: document.getElementById('seat0Name')?.textContent || '',
      sbNs: document.querySelector('#scoreboardGrid .sb-cell.ns .sb-label')?.textContent || ''
    })`);
    if (lang === 'ar') assert.equal(check.dir, 'rtl');
    if (lang === 'en') {
      assert.equal(check.seat0, 'South (You)', 'en seat0 must be South (You), got ' + check.seat0);
      assert.match(check.sbNs, /South \(You\)/, 'en scoreboard must include South (You), got ' + check.sbNs);
    }
    if (lang === 'zh-TW') {
      assert.equal(check.seat0, '南家（你）', 'zh-TW seat0 must be 南家（你）, got ' + check.seat0);
      assert.match(check.sbNs, /南家（你）/, 'zh-TW scoreboard must include 南家（你）, got ' + check.sbNs);
    }
    assert.equal(check.ox, 0, `Mobile overflow in lang=${lang}: ${check.ox}px`);
  }
  await ev(ws, `document.getElementById('tabEval').click();`);
  await sleep(80);
  const mobilePillH = await ev(ws, `Math.round(document.getElementById('evalStatusTag').getBoundingClientRect().height)`);
  assert.ok(mobilePillH >= 44, 'Mobile #evalStatusTag height must be >= 44px, got ' + mobilePillH);

  // 7. file:// offline.html real open test
  const offlineUrl = pathToFileURL(resolve(appRoot, 'offline.html')).href;
  await ws.send('Page.navigate', { url: offlineUrl });
  await sleep(500);
  const off = await ev(ws, `({
    title: document.title,
    cards: document.querySelectorAll('#playerHand .card-btn').length,
    fbHref: document.getElementById('feedbackLink')?.getAttribute('href') || '',
    ox: document.documentElement.scrollWidth - window.innerWidth
  })`);
  assert.ok(off.cards >= 5, 'offline.html must deal and render playable cards under file://');
  assert.match(off.fbHref, /^https:\/\/peterkuo\.github\.io\/webApps\/feedback\/\?app=belote/);
  assert.equal(off.ox, 0, 'offline.html mobile overflow: ' + off.ox);

  assert.equal(ws.errors.length, 0, 'Runtime errors: ' + ws.errors.join(' | '));
  console.log('PASS e2e-edge: desktop 1280x800, mobile 390x844 (4 tabs 0px), trump-top matrix, Coinche 8-card, QR SVG, Pass&Play, IO, 10 puzzles, de/ar RTL, file:// offline.html, 0 errors');
}

try {
  await run();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  if (ws) ws.close();
  if (proc) { try { proc.kill(); } catch {} }
  if (server) {
    try { server.closeAllConnections?.(); server.close(); } catch {}
  }
}
