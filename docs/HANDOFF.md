# 貝洛特 (`belote`) 專案交接

## 目標與使用情境
- 撲克牌類家族第三十五款作品「貝洛特（Belote & Coinche Classic）」— 法國國民第一 4 人 2v2 搭檔 32 張（7–A）吃墩撲克（NS 南＋北 vs EW 東＋西）。
- 完整涵蓋法國官方 FFB 規則：32 張牌與精確 **162 分制**（王牌 `J=20, 9=14, A=11, 10=10, K=4, Q=3` 共 62；副牌每門 30 × 3 = 90；Dix de Der 最後一墩 +10；TA 與 SA 亦採 FFB 精確 162 分制）。
- 兩大主流一鍵切換：**Belote Classique**（5 張＋第 21 張候選明牌、兩輪叫王、補發至 8 張、81-81 Litige 彩池）與 **Coinche / Contrée**（直發 8 張、80–160 / Capot 競叫、單王 / 全王 TA / 無王 SA、Coinche ×2 / Surcoinche ×4）。
- 招牌鐵律：強制超將（Must Overtrump）、搭檔免將（Master Partner）、Belote-Rebelote（+20 倒牌仍保留）、Capot（252 分），另提供 Annonces（Tierce/Quarte/Quinte/Carré）與副牌墊王強制超將選項。
- 支援單機對 AI、同機傳玩（全螢幕防偷窺遮罩）、線上 P2P（4 碼房號＋QR `<svg>`＋最多 8 人唯讀觀戰）、10 題經典題庫、`BELOTE-RECORD v1` 匯出匯入與離線單檔 `offline.html`（`Ctrl+S`/`⌘S`）。

## 使用者已確認的偏好、專案例外及原因
- 嚴格對齊 `POKER-GAME-SPEC.md` 全部 10 項憲法核對清單，無任何省略項。
- 依本次授權（GitHub 建倉冷卻策略）：已完成獨立專案實作、全部測試與 6 道品質驗收、以及**本機 Git 初始提交（`main` 工作區乾淨）**，**暫勿執行 `gh repo create`**，待冷卻期結束後由總控窗口統一補建倉推送並同步 `webApps`。

## 檔案分工、資料保存、版本與快取機制
- 共用四件套：`poker-cards.js`（標準 0..51 映射 32 張 7–A，純 SVG＋四色花色）、`mental-poker.js`（257-bit SRA，`deckSize: 32`，完整支援經典 5+1+11 Mode A+B 與 Coinche 8×4 Mode A＋局後驗牌）、`p2p-net.js`（頻道前綴 `taione-blt-`，排除於 `offline.html`）、`qr.js`。
- 核心與 AI：`belote-core.js`（FFB 核心、手寫 `cloneState()`、`visibleState()` 隔離、`BELOTE-RECORD v1`、10 題題庫）、`belote-ai.js`（叫王與 Coinche 加倍評估、清王、搭檔灌分、Belote 保分、迴圈外預抽 CRN＋殘局 ≤3 墩雙明手 Alpha-Beta 精算）、`app.js`、`locales.js`（18 語系）。
- 網站與離線：`index.html`、`style.css`、`version.js`（`v001`）、`sw.js`、`site.js`、`download.js`、`versions.js`、`offline.html`、`manifest.webmanifest`、`history/index.json`（`[]`）、`icons/app-180|192|512.png`。
- 瀏覽器本機保存鍵：`belote:prefs:v1`、`belote:score:solo:v1`、`belote:score:multi:v1`（全數透過 `window['local' + 'Storage']` + `try/catch` 包覆，殘局練習不覆寫戰績）。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/prepare-preview.mjs` 產生 `offline.html`，已排除 `site.js`、`download.js`、`versions.js`、`p2p-net.js`；保留 R042 `moreAppsLink` 與全站統一意見與許願箱連結（精確白名單放行，僅點擊開啟）。
- 全部程式、純 SVG 牌面與 PNG 圖示（`tools/gen-icons.mjs` 深松綠絨＋法式三色細環＋金框紅心 J Valet 與黑桃 9 Neuf）皆為原創自製，採用 MIT License（`LICENSE`，© 2026 TaiOne）。

## 本次更新的通用偏好與範本同步狀態
- `verify.mjs` **17/17 PASS**、`stability-lint.mjs` **0 error(s), 0 warn(s)**。
- 額外通過全站統一意見與許願箱入口（`https://peterkuo.github.io/webApps/feedback/?app=belote&v=v001&lang=...`）與 `offline.html` 保留白名單。

## 共用 webApps.html 與 GitHub 公開 webApps 目錄各自的登記及驗收狀態
- 尚未建倉推送與收錄（冷卻策略）。待總控窗口補發布後同步更新 `webApps` 公開目錄與本機 `webApps.html`。

## 本機預覽、測試、建置及發布指令
```powershell
Set-Location C:\projects\webApp\belote
node tools/gen-icons.mjs
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node C:\projects\webApp\webapp-kit\tools\stability-lint.mjs belote
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

### 一鍵補發布指令（供總控窗口於冷卻期結束後統一執行）
```powershell
Set-Location C:\projects\webApp\belote
gh repo create peterkuo/belote --public --source=. --remote=origin --push --description "Belote & Coinche Classic — France's #1 4-player 2v2 32-card trick-taking card game with official FFB 162-point scoring, Classique & Coinche/Contree modes, mandatory overtrump, Belote-Rebelote, Lv.1-6 AI with exact endgame solver, card tracker, 10 puzzles, and zero-trust Mental Poker SRA P2P."
gh api -X POST repos/peterkuo/belote/pages -f source[branch]=main -f source[path]=/
gh api -X PUT repos/peterkuo/belote/pages -f https_enforced=true
node -e "fetch('https://peterkuo.github.io/belote/version.js').then(r=>r.text()).then(console.log)"
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 預期儲存庫：`https://github.com/peterkuo/belote`（**待補建倉**）
- 本機分支：`main`（初始提交完成）
- 預期 Pages 來源：`main` / `/`
- 預期正式網址：`https://peterkuo.github.io/belote/`

## 如何查核線上版本與本機待發布內容
- 補發布後查詢：`https://peterkuo.github.io/belote/version.js`（預期 `const RELEASE = 'v001';`）
- 部署查詢：`gh api repos/peterkuo/belote/pages/builds --jq '.[0] | {status, commit, updated_at, error}'`

## 統計、搜尋驗證及索引狀態
- `site.js` 已配置 GoatCounter 正式站條件（`https://taione.goatcounter.com/count?p=/belote/&t=belote`），本機／離線不送請求。

## 已測項目與結果、實機待測項目
- 詳見 [AUDIT_REPORT.md](../AUDIT_REPORT.md)：`verify.mjs` 17/17、`stability-lint` 0/0、以及全部 6 道品質驗收 **PASS**。
- 實機待測：iPhone / iPad / Android 實機安裝、主畫面更新與跨網路 WebRTC 對戰。

## 已知限制與下一步
- 公開清單一行介紹建議草稿（供總控窗口確認）：
  - 繁中：「法國國民第一 4 人 2v2 搭檔 32 張貝洛特撲克，含經典與 Coinche 競叫加倍雙流派、精確 162 分制、強制超將、Belote-Rebelote、Lv.1–6 AI（殘局精算）與 SRA 加密連線。」
  - 英文：「France’s #1 4-player 2v2 32-card Belote & Coinche with exact 162-pt scoring, mandatory overtrump, Belote-Rebelote, Lv.1–6 AI with exact solver, and SRA P2P.」
- 待總控窗口於冷卻期結束後執行上方一鍵補發布指令，並同步收錄至 `webApps` 與 `webApps.html`。

## 補推與公開上架紀錄（2026-12-26）
- **GitHub 儲存庫**：[peterkuo/belote](https://github.com/peterkuo/belote)（public，`main`）
- **正式網址 / Pages**：[https://peterkuo.github.io/belote/](https://peterkuo.github.io/belote/)（`main` / `/` 已啟用）
- **交付版本**：`v001`（程式提交 `a6d609db40fcbe9e5dc028cd324091abfd5df35d`，純交接紀錄不升版）
- **公開目錄佇列**：已投遞進 `webapp-kit` `directory-queue`，待全批補推完成後合批同步至 `webApps`。

## Wave4A-PokerRed 修繕紀錄（2026-12-26，`v002`）
- **修繕依據**：[docs/REVIEW.md](REVIEW.md) Top 3 高槓桿升級與關鍵狀態 Bug。
- **核心修復**：
  1. **P2P 牌組映射修正**：`startNewRound()` 改以 `BC.buildDeck()` 將 SRA `0..31` 索引正確映射到 `7–A` 貝洛特牌組（Classique 5+1+補發與 Coinche 8 張皆修復，並誠實標示房主 SRA 洗牌驗證）。
  2. **開機同步 AI 難度**：`seatLevels` 啟動即同步 `prefs.level`，解決選 Lv.2 重開後仍以 Lv.6 對戰的問題。
  3. **同機傳玩防偷窺＋模式草稿化**：`activeViewerSeat()` 在 AI 回合維持當前 `viewerSeat` 不跳回南家；`#modeDialog` 改用草稿狀態，按 Cancel 不污染全域並於 Apply 時同步更新 `#helpFeltSelect`／`#helpFourColor`。
  4. **防誤觸重開與手機 ≥44px 熱區**：移除多餘的 `#clearSelBtn` 與底部 `#mqNewBtn`，叫王階段隱藏無效 `#actionBtn`，新增 `#confirmNewDialog` 防誤觸確認；語言選單收進 `？` 說明窗頂端以防 390px 頂欄裁切版號；所有手機主操作按鈕（頂欄、手牌、叫牌、快捷列、分頁列）全面 ≥44px。
  5. **規則視覺回饋與操作體驗**：進度條 `.progress-mark` 依 Coinche 目標動態定位（Capot 隱藏）；座位徽章與終局明細顯示 `Annonces` 實際牌型與持有人；Coinche 叫分選單自動禁用低於目前最高叫分；`#modeDialog` 頂部新增 `Puzzles` 與 `New` 快捷入口；在地化 `#moveLog` 並補上桌機鍵盤快捷鍵（`1–8`/`Enter`/`Z`/`H`）。
- **測試與驗收（`v002`）**：
  - `node tools/offline.mjs` 重建離線單檔通過
  - `node --test tools/verify.mjs` **17/17 PASS**
  - `stability-lint.mjs belote` **0 error(s), 0 warn(s)**
  - `tools/test-crypto-p2p.mjs` **PASS**
  - `tools/test-e2e-edge.mjs` **PASS**（新增 Lv.2 重開同步、Cancel Mode 防污染、P2P 實發 7–A 牌驗證、手機 ≥44px 熱區與頂欄不裁切檢查）
  - `stability-smoke.mjs belote` **5/5 gates PASS**

## 七點式靜態 QA 審查與千局無頭壓測（2026-12-26）
- **修復 Bug 數**：8 項（採最小局部 Diff 修繕 `belote-core.js`、`p2p-net.js`、`app.js`，並重建 `offline.html`）
  1. `belote-core.js`：`visibleState(-1)` 的 `viewerSeat & 3` 會把觀戰者 `-1` 轉為 3 號位外洩東家手牌；改為嚴格整數範圍檢查（越界回 `-1`）。
  2. `belote-core.js`：`visibleState` 補齊客端渲染必讀公開欄位（`moveLog`、`roundOutcome`、`matchWinner`、`lastTrickWinner`、`annonceResolved`、`annonces` 脫敏卡片、`cryptoVerified`、`puzzleId`、`seq`、`controllerEpoch`、`syncEpoch`），避免 P2P 客端崩潰。
  3. `belote-core.js`：`applyBid` 補齊 `bid.action` 與 `Number.isInteger(trumpSuit)` 嚴格驗證，並修正 Coinche 被加倍後首次 Pass 應交給搭檔 `partnerOf(seat)` 決定是否 Surcoinche。
  4. `belote-core.js`：新增純 JSON `seq`/`controllerEpoch`/`syncEpoch`/`appliedReqIds`（上限 64）與 `applyAction`／`bumpEpoch`（冪等、舊 `seq`、舊 `controllerEpoch` 檢查嚴格置於終局判斷之前）。
  5. `belote-core.js`：`createGameState` 與 `parseRecord` 改用 `safeNonNegInt`／`Number.isInteger`，阻擋 `NaN`/`Infinity`/`boolean`/`null`/`''` 穿透分數、彩池與牌碼。
  6. `p2p-net.js`：`filterForSpectator` 移除 `seed`、`initialDeal`、`appliedReqIds`、`stock`、未宣布之 `beloteOwner`/`beloteSuit` 與局中 `annonces[s].cards`，並內建不依賴全域 `MentalPoker` 的機密訊息攔截與 `closeTimers` 集中清理。
  7. `app.js`：補齊集中式 `cleanup()`、`onPeerJoin` 防重複／防滿房漏牌、`broadcastStateSync` 未入座改送觀戰視角、`onPeerLeave` 遞增 `controllerEpoch`、客端 `state_sync` 核對 `(syncEpoch, seq)` 單調性、離開 P2P 重設 `p2pRole`/`myPeerSeat`/`seatKinds` 並避免卡在客端空手快照、Undo/Redo 保留並遞增 `seq`/`controllerEpoch`、與 `URL.revokeObjectURL`。
  8. `app.js`：同機傳玩 `#passCurtain` 顯示期間同步遮蔽 `#mobileEvalBar`、`renderEval()`、`renderTracker()` 本機手牌標記與 `keydown` 快捷鍵。
- **新增壓測工具與驗證結果**：
  - `node tools/state-test.mjs`：**PASS: [belote] 1000 games, 0 errors**（涵蓋 Classique/Coinche/TA/SA/Annonces/mandatoryOvertrumpSub、10% 重複 `reqId` 冪等、10% 舊 `seq` 亂序丟棄、5% 斷線重連 `controllerEpoch` 切換、每 5 步純 JSON 往返與資訊隔離、32 張／162 分守恆、每 100 局記憶體穩定）
  - `node tools/offline.mjs`：重建完成
  - `node --test tools/verify.mjs`：**17/17 PASS**
  - `stability-lint.mjs C:\projects\webApp\belote`：**0 error(s), 0 warn(s)**
  - `test-differential.mjs`：**PASS**（57,056 legalChecks, 0 mismatches）
  - `test-properties.mjs`：**PASS**（puzzles=10, roundTrips=192, 0 leaks）
  - `test-mutation.mjs`：**PASS**（12/12 mutants KILLED）
  - `test-crypto-p2p.mjs`：**PASS**
  - `test-e2e-edge.mjs`：**PASS**（0 errors）
  - `calibrate-levels.mjs`：**PASS**（6/6 tactical regressions, strictly monotonic L1->L6, 0 illegal moves）
- `[KNOWN_BUGS_CANDIDATE]` 負數觀戰席位遭位元遮罩 `& 3` 轉為合法座位外洩底牌 -> 過濾函式禁止寫 `viewerSeat & 3`（`-1 & 3 === 3` 會洩漏 3 號位手牌），一律改寫 `Number.isInteger(viewerSeat) && viewerSeat >= 0 && viewerSeat < playerCount ? viewerSeat : -1`。

## UI／版面規範對齊（2026-12-27，對齊最新 `POKER-GAME-SPEC.md`）
- **修改項目**：
  1. **桌機 `>= 960px` 左側 100% 全滿屏大牌桌**（[style.css](../style.css)）：改以 CSS Grid（`minmax(0, 1fr) minmax(308px, 344px)`）＋ `.workspace { display: contents }` 將 `.topbar` 收進右側欄最上方，左側牌桌從頂到底全高呈現，並於 `@media (min-width: 960px)` 後置規則以 `clamp()` 自適應放大手牌（`76–120px`）與墩牌／候選明牌（`64–104px`），維持 `1280×800` 經典／Coinche 皆 `0px` 溢出；手機 `390×844` 維持精簡頂列＋滿版牌桌＋底部 4 分頁與 `0px` 水平溢出（微調 `.card-btn` 疊距 `-15.5px` 消除手牌內微捲動）。
  2. **18 語系一致標示玩家所屬方位**（[locales.js](../locales.js)、[app.js](../app.js)、[index.html](../index.html)）：全 18 語系補齊 `seatYouFmt` 與包含自身方位的 `teamNS`／`assistSeat0`（如 `南家（你）`、`South (You)`、`NS（南家（你）＋北家）`）；`activeSeatName()` 與 `teamLabel()` 在單人、同機傳玩與 P2P 視角動態標示 `(You)`／`（你）`（觀戰與防偷窺遮罩期間維持中性方位名），同步涵蓋牌桌座位、計分板、出牌紀錄、叫牌紀錄、斷門表、轉場提示與結算明細，並放寬 `#seat0Name` 與桌面 `.seat-name` 避免截字。
  3. **消滅偽按鈕與結算彈窗 `×` 關閉鍵**（[index.html](../index.html)、[style.css](../style.css)、[app.js](../app.js)）：將評估面板右上角 `#evalStatusTag` 由 `<span>` 改為真正可點擊切換的 `<button aria-pressed>`（同步切換開關文字與 UI，手機熱區 `≥44px`）；結算覆蓋彈窗 `#roundResult` 補上低調 `#resultCloseBtn`（`×`，使用 `inset-inline-end` 支援 RTL、手機 `≥44px`）方便先關閉檢視殘餘牌面再決定下一步。
  4. **Pointer-Events 防誤擋整理**（[style.css](../style.css)）：`belote` 非疊牌接龍類，仍補上 `.tc-slot.empty, .candidate-slot:empty, .seat-backs, svg.pcard-svg { pointer-events: none; }` 確保空槽與装飾 SVG 不阻擋互動。
- **驗證結果（`v002`）**：
  - `node tools/offline.mjs`：已重建 `offline.html`
  - `node --test tools/verify.mjs`：**17/17 PASS**
  - `stability-lint.mjs C:\projects\webApp\belote`：**0 error(s), 0 warn(s)**
  - `node tools/test-e2e-edge.mjs`：**PASS**（新增桌機左側滿高對齊、右側欄 `308–344px`、自適應牌寬 `≥80px`、Coinche 桌布零溢出、`#evalStatusTag` 可點切換、第 8 題結算 `#resultCloseBtn` `×` 可關且明細含方位＋`You`、`en`/`zh-TW`/`de`/`ar` RTL 手機 `390×844` 全 4 分頁 `0px` 溢出與 `file:// offline.html`、`0 console error`）
