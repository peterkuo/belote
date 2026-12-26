# 產品評審團審查意見：`belote`

> 修繕進度：已於 v002 完成 Top 3 與關鍵 Bug 修繕
> 審閱日期：2026-12-26｜審閱模式：多觀點產品評審團（唯讀審閱，未修改任何程式碼）
> 綜合評分：**74 / 100**（🔴 <75 需重構或大修）｜美學 80 · 介面合理性 68 · 極簡 72 · 傳播 66 · 護城河 83
> 一句總評：法式規則核心極度紮實，卻被 P2P 錯發 2–6 點數牌、開機難度不同步、無防呆一鍵清空戰局與手機三排矮鈕拖垮體驗。

---

## 1. 一句總評與五維短評

> **法式規則核心極度紮實，卻被 P2P 發牌映射錯誤、開機難度不同步、無防呆一鍵清空戰局，以及手機底部三排矮按鈕擠壓操作手感拖垮。**

| 評審維度 | 分數 | 一句短評 |
| --- | :---: | --- |
| 🎨 美學與視覺質感 | **80** | 無印松綠／亞麻絨布與純 SVG 牌面氣質出色，但 390px 手機頂欄溢位裁切版號、`m82` 刻度線寫死且 Coinche 選單偏表單感。 |
| 🖐️ 互動與介面合理性 | **68** | 藏著 P2P 錯發 2–6 點數牌、開機忽略已存 AI 難度、傳玩偷窺南家手牌、誤觸 `↺ New` 零確認洗白整場等實質互動與狀態缺陷。 |
| ✂️ 80/20 極簡克制 | **72** | 桌機右欄三頁籤分流得宜，但手機底部同時疊三排共 12 顆 30–38px 矮鈕，頂欄塞雙下拉選單與重複的 `Clear`／`Appearance` 控件。 |
| 🚀 病毒傳播與分享 | **66** | 有獨立 `#shareDialog` QR 碼與 10 題 `?puzzle=` 深連結，但戰績分享連結不帶牌局或戰報、`BELOTE-RECORD` 殘局匯出會壞，且主力賣點 P2P 無法正常打牌。 |
| 🎯 領域差異化護城河 | **83** | 同時拿下經典 `5+1+補牌`（含 `Litige 81-81` 彩池）與 Coinche `TA/SA` 精確 162 分制、L1–L6 公平視野 AI 與王牌置頂 `4×8` 記牌器，專業度極高。 |

**綜合總分：`74 / 100`（🔴 <75 需重構或大修）**

---

## 2. 七問直擊

### Q1. 賣點是什麼？誰在什麼情境下最受益？
- **核心賣點**：零相依、可離線的法式 32 張 2v2 貝洛特（Classique ＋ Coinche/Contrée 雙流派），附帶王牌置頂 `4×8` 記牌器、L1–L6 公平視野 AI（含 `◎ Eval`）與 10 題經典戰術題庫。
- **最受益族群**：想認真練法式 Belote / Coinche 算王牌、強制超將（Monter）與搭檔免將灌分（Schmiere）的**單機進階／入門玩家**，遠勝過拿它來跟朋友連線。因為「線上零信任 P2P」雖然在 README 與介面徽章上寫得很響亮，實際程式碼卻還沒打通真正的貝洛特牌組與多方協定，現階段純屬單機練習強、連線體驗斷裂的狀態。

### Q2. 功能有達到宣稱嗎？（功能核實）
逐條比對 `README.md`、`docs/HANDOFF.md` 與介面按鈕 vs 實際 JS，抓出 **6 個實質漏洞與宣稱落差**：
1. **【嚴重】P2P 連線模式錯發 2–6 點數牌且非真正多方 SRA（`app.js:253-285` ＋ `mental-poker.js:77-86`）**：
   `MP.runFullProtocol(pids, { deckSize: 32, handSize: 5 })` 吐出的卡片 ID 是 `0..31`；但 `belote-core.js` 的 32 張牌定義在 `PokerCards` 的 `0..51` 區間（`7–A`，例如黑桃是 `39..51`）。`app.js` **直接把 `0..31` 塞進 `BC.createGameState`** 而未經過 `BC.buildDeck()` 映射，導致 P2P 房玩家拿到的是 `♣2..♣6`、`♦2..♦6`、`♥2..♥6` 且**全場沒有黑桃**，`cardPoints` 與 `PLAIN_RANK` 全部失準！更甚者，房主單機執行 `MP.runFullProtocol` 一口氣替 4 位玩家生出全部金鑰，客端根本沒有參與洗牌或上鎖，與「零信任多方 SRA」宣稱不符。
2. **【中】開機讀取已儲存 AI 難度卻無效（`app.js:88, 1221, 1495`）**：
   全域 `seatLevels` 寫死 `[6, 6, 6, 6]`；`boot()` 的 `applyLocalization()` 只把頂欄 `#levelSelect` 選單設為 `prefs.level`（例如玩家上次選的 `Lv.2`），**卻沒同步更新 `seatLevels`**。結果玩家看著頂欄寫 `Lv.2`、`◎ Eval` 也用 `Lv.2`，三家 AI 卻默默以 `Lv.6` 血洗玩家，直到手動重切一次下拉選單才生效。
3. **【中】同機傳玩（Pass & Play）在 AI 回合洩漏南家手牌（`app.js:510`）**：
   當南（Seat 0）與西（Seat 1）為真人、北／東為 AI 時，西家出完牌輪到北家 AI 思考，`activeViewerSeat()` 不看 `viewerSeat` 而直接回傳 `firstHuman`（Seat 0），導致螢幕當場在西家面前無遮罩跳回南家手牌！
4. **【中】`Annonces`（Tierce／Quarte／Quinte／Carré）有算分卻零視覺呈現（`belote-core.js:414` ＋ `app.js:461, 972`）**：
   勾選 `#rAllowAnnonces` 後，引擎會結算組合加分並直接灌進 `#progressStrip` 與終局 `#resultBreakdown` 的 `+A20`，但牌桌上（`#seat0..3Badges`、`#moveLog`、`#roundResult`）完全不顯示「誰宣告了什麼牌型、贏了哪幾張」，玩家只會看到分數莫名其妙多 20～200 分。
5. **【輕】P2P 悔棋同意視窗只在房主本地彈出（`app.js:405-417`）**：
   `doUndo()` 在多人模式會彈出 `#undoReqDialog`，但房主按悔棋只在自己螢幕問自己 Accept/Decline；客端因為出牌只送 `action_play` 而未 `pushUndo()`，`undoStack` 永遠是空的。
6. **【輕】題庫中盤匯出無法還原 ＋ 殘局精算門檻文書不符**：
   題庫使用 `makePlayPuzzle()`（`initialDeal: null`），若於作答中途開 `#ioDialog` 匯出 `BELOTE-RECORD v1`，`serializeRecord()` 會把剩餘 4 張手牌與已出 4 墩混存且漏掉合約，貼回 `#ioImportBtn` 無法還原。另 `README.md` 與 `belote-ai.js` 檔頭寫 `≤ 4` 墩雙明手精算，實際 `LEVEL_CFG[6].exactDepth` 為 `3`（`remainTricks <= 3`）。

### Q3. 操作方式、任務流程與介面配置合理且最佳化了嗎？
- **手機端（`<= 959px`）觸控與誤觸風險高**：
  - `.hand-actions`（4 鈕，34px 高）、`.mobile-quick-strip`（4 鈕，30px 高）、`.mobile-tabs`（4 鈕，38px 高）**三排共 12 顆按鈕垂直死磕在畫面最底端**，全數低於 44×44px 最低觸控標準；另外頂欄 `#shareBtn`、`#help`（32px）與叫牌鈕 `.call-btn`（32px）同樣過矮。
  - 更危險的是 **30px 高的 `#mqNewBtn`（`↺ New`）緊貼在 `↶ Undo`、`◎ Eval`、`☰ Mode` 之間**，按下直接執行 `startNewRound(false)`，**零確認視窗、零保護地清空 `undoStack` 與整場 1000 分制累積比分**（桌機右欄 `#newRoundBtn` 亦同）。
- **Coinche 叫牌流程繞遠路且回饋錯置**：
  玩家在 `#coinchePanel` 必須先操作兩個 `<select>`（`#coincheValSelect` ＋ `#coincheSuitSelect`）再按 `Bid`（3 步），且 `#coincheValSelect` 不會自動禁用低於目前最高叫品的數字；選錯送出時還借用 `t('illegalCard')`（「不合法的牌」）吐司提示，語意錯亂。
- **狀態未確定先污染 ＋ 雙處偏好不同步**：
  打開 `#modeDialog` 點選 `#modeSegRow`（例如切換成 `Pass & Play`）當場就直接改寫全域 `playMode` 與 `seatKinds`，點「Cancel」並不會復原；在 `#modeDialog` 修改牌桌絨布或四色花色並套用後，`#helpDialog` 內的 `#helpFeltSelect`／`#helpFourColor` 不會同步更新（僅在 `boot()` 初始化寫入一次）。
- **進度條視覺基準寫死**：
  `#progressStrip` 的 `.progress-mark.m82` 在 CSS 寫死 `left: 50.6%`（`82/162`）。到了 Coinche 模式叫 `120` 或 `Capot` 時，雖然文字變成 `NS 85 / 120`，白色基準刻度線卻還停在 50.6%，讓人誤以為已經過關。
- **桌面鍵盤流空白**：
  全場 `keydown` 僅綁定 `?` 開說明窗，沒有數字鍵 `1–8` 選牌、`Enter` 出牌、`Z` 悔棋或 `H` 提示。

### Q4. KISS 了嗎？最簡了嗎？
- **HTML 按鈕總數達 64 顆，首屏與彈窗邊緣略顯工程堆砌**：
  - `.hand-actions` 的 `Clear`（`#clearSelBtn`）多餘——點另一張牌本就會切換選取，再點已選牌就直接出牌，保留 `Clear` 只會讓手牌下方永遠卡 4 顆鈕；且在叫王階段（`bid1` / `bid2` / `coincheBid`），`Play`（`#actionBtn`）整顆反灰躺在那裡佔位卻不能點。
  - **頂欄在 390px 手機過於擁擠**：`#levelSelect` 與 `#language` 兩個完整 `<select>` 佔去約 175px，右側兩顆圖示鈕再佔 72px，把 `.brand-row` 壓到只剩 ~130px；偏偏 `.brand-row` 設了 `overflow: hidden` 且 `.app-title` 沒有縮放或省略號，導致 `Belote & Coinche Classic` 把 `v001 by TaiOne` 直接擠出視窗切斷。
  - **最精華的「10 題經典題庫（`#puzzleBtn`）」藏太深**：放在 `Record` 分頁的次要標頭裡（`mini-btn`），桌機預設停在 `Tracker`、手機停在 `Table`，新玩家極難發現原來這裡有完整交互式題庫可練。
  - **殘留工程師腔**：`#moveLog` 寫著 `S0: Prendre ♥`、`T1 S0: ♥J (Belote!)`（混用英文代號 `S0`/`T1` 與法文 `Prendre`／英文 `Choose`），一般玩家遠不如直接看「南家：拿 ♥」直覺。

### Q5. 有更好的做法嗎？
1. **合併手機底部操作流**：把 `#mqNewBtn`（危險重開）與 `#mqModeBtn` 移至頂欄或模式／重開單一入口並加二次確認；牌桌上只保留「`Play` ＋ `Hint` ＋ `Sort`」與「底部分頁列（Table / Tracker / Record / Eval）」，立刻把所有按鈕拉回 **≥ 44px** 黃金拇指熱區，消除三排壓迫感。
2. **為 Coinche 叫牌改用「快速階梯按鈕＋花色晶片」**：保留目前叫品以上的合法選項（自動屏蔽低分），點一下數字＋花色即完成叫牌，消除兩顆系統原生 `<select>` 的粗糙感。
3. **建立真正的 `BELOTE_DECK_MAP`（`0..31 → BC.buildDeck()`）並修補 P2P 狀態同步**：把現有 `MP.runFullProtocol` 的 `0..31` 索引正確映射到貝洛特 32 張牌，或暫時標示 P2P 為「Beta（房主公正發牌驗證）」避免誤導成真多方洗牌。

---

## 3. 六大評審犀利點評

- **🎨 美學與視覺總監**：牌桌絨布配色、四色花色切換與無臉譜幾何花色 Emblem 非常有質感，但 Coinche 叫牌區直接塞兩顆白底表單 `<select>`，加上手機頂欄硬塞雙下拉選單把 `v001 by TaiOne` 擠到被 `overflow: hidden` 裁掉，破壞了整體的無印秩序感。
- **🖐️ 互動／流程與介面合理性審查員**：`boot()` 忘記同步 `seatLevels` 讓選 Lv.2 的人默默打 Lv.6、`↺ New` 緊鄰 `Undo` 一碰就零確認洗掉整場 1000 分、`Pass & Play` 在 AI 回合洩漏南家手牌，再加上 P2P 發出 `2–6` 號廢牌——這四條都是必須立刻修的硬傷。
- **✂️ 80/20 減法極簡師**：手機畫面下方同時出現「手牌操作列＋快捷列＋底部分頁列」三層 12 顆 30–38px 小鈕，完全違反單手極簡原則；先砍掉多餘的 `Clear`、合併 `Mode/New` 入口、把語言選單收進 `？` 彈窗頂端，主畫面就能瞬間喘口氣。
- **🚀 病毒傳播與分享顧問**：10 題題庫配 `?puzzle=` 深連結與向量 QR 碼原本極具教學擴散潛力，但一般戰局分享只給空網址、P2P 無法正常成局，等於把 4 人揪團傳播的引擎熄火一半。
- **😈 魔鬼代言人**：你拿了一個 17/17 綠燈、`0 error` 的 `AUDIT_REPORT.md` 交卷，結果測試腳本只單測模組而沒跑過「開局讀 prefs 難度」、「取消 Mode 對話框」和「進 P2P 真發一副牌」，最核心的用戶路徑反而藏著四個肉眼可見的 Bug。
- **🎯 領域／目標族群專家**：把法式 Belote Classique 的 `Litige 81-81` 彩池、倒牌保留 `Belote +20`、Coinche `TA/SA` 精確 162 分表與王牌置頂 `J-9-A-10-K-Q-8-7` 記牌器做到位非常難得；唯獨開了 `Annonces` 卻沒在牌面秀出誰拿 Tierce／Carré，進階玩家看到分數憑空暴漲會一頭霧水。
- **⚖️ 評審衝突標記**：**✂️ 極簡師**主張把頂欄 `#language` 与部分設定收進 `？` 釋放手機版空間；**🚀 傳播顧問**與 **🎯 領域專家**則要求保留 `Puzzles` 與快捷切桌能力——折衷解是把 `#language` 收進 `？` 頂端（只留 `#levelSelect`＋`#shareBtn`＋`#help`），同時在牌桌空窗或 `Mode` 主選單讓 `Puzzles` 與 `Classique/Coinche` 一鍵直達，不增加主畫面按鈕數。

---

## 4. 🏆 Top 3 最該改的高槓桿升級建議

1. **修正 3 個零成本致命狀態 Bug（P2P 牌組映射 ＋ 開機 `seatLevels` 同步 ＋ 傳玩防偷窺）**
   - **位置**：`app.js` 的 `startNewRound()`（約 L253–285）、`boot()`（約 L1495）、`activeViewerSeat()`（約 L510）與 `openMode()`／`#modeSegRow`（約 L1295–1335）。
   - **做法**：① P2P 發牌將 `MP` 回傳的 `0..31` 透過 `const deckMap = BC.buildDeck(); deckMap[idx]` 映射到真實 `7–A` 貝洛特牌組；② `boot()` 內初始化 `seatLevels = [prefs.level, prefs.level, prefs.level, prefs.level]`；③ `local` 模式在 AI 回合不切換成他家手牌（改維持 `viewerSeat` 並等下一位真人出現遮罩）；④ `#modeSegRow` 改用暫存變數，按下 `#applyModeBtn` 才覆寫全域 `playMode`/`seatKinds` 並同步更新 `#helpFeltSelect`/`#helpFourColor`。
   - **爽度**：10 行級改動直接救活 P2P 模式、AI 難度記憶與同機傳玩隱私。

2. **重整手機底部按鈕與防呆，讓所有主操作站上 ≥ 44px 拇指熱區**
   - **位置**：`index.html` `.hand-actions`／`.mobile-quick-strip`／`.mobile-tabs`、`app.js` `newRoundBtn`/`mqNewBtn`、`style.css` `@media (max-width: 959px)`。
   - **做法**：① 移除多餘的 `#clearSelBtn`（`Clear`），叫王階段隱藏 `#actionBtn`（`Play`）避免假反灰；② 將 `.mobile-quick-strip` 的 `#mqNewBtn`（`↺ New`）與 `#mqModeBtn` 移出底部緊湊列，且在局中點擊「重開新局」且已有進度或累積分數時彈出確認（或進 `undoStack` 可復原）；③ 把 `#actionBtn`、`#hintBtn`、`#sortBtn`、`.call-btn` 與 `.tab-btn` 全數調整至 `min-height: 44px`，並修復 `.brand-row`／`.app-title` 在 390px 下的縮排，避免 `v001 by TaiOne` 被裁切。
   - **爽度**：徹底消除手機單手誤觸洗白戰局的恐懼，點擊命中率與視覺呼吸感倍增。

3. **補齊「領域細節與視覺對齊」：進度條動態刻度 ＋ `Annonces` 宣告條 ＋ 顯眼化 `Puzzles`**
   - **位置**：`style.css` `.progress-mark.m82`、`app.js` `renderProgressStrip()`／`renderSeats()`／`renderResultOverlay()`、`index.html` `#modeDialog` 或 `.table-meta-bar`。
   - **做法**：① 在 `renderProgressStrip()` 動態設定 `.progress-mark` 的 `left = (target / denom * 100) + '%'`（`Capot` 則隱藏中線），不再寫死 `50.6%`；② 當 `rules.allowAnnonces` 生效時，於第一墩結束或 `#seat0..3Badges` 與終局明細標註「北家：Tierce +20」等實際牌型與歸屬；③ 把 `Puzzles` 入口同步放進 `Mode` 對話框頂部或牌桌次標籤（不增加主螢幕額外常駐按鈕），並以各語系玩家稱呼取代 `#moveLog` 內的 `S0: Prendre`。
   - **爽度**：Coinche 與 Annonces 規則再無「莫名加分／刻度錯位」的困惑，10 題經典題庫也能真正被新手發現並玩起來。

---

## 5. 💎 最值得保留、千萬別改壞的原亮點

1. **王牌置頂且依 `J-9-A-10-K-Q-8-7` 排列的 `4×8` 記牌矩陣（`#deckMatrix`）**：把貝洛特最反直覺的王牌大小序（J=20、9=14 最大）與副牌序（A-10-K-Q）直接分列固定並標註已出／手持／殘餘點數，實戰價值極高，務必完整保留。
2. **雙流派全 FFB 規則引擎與 `visibleState()` 視野隔離（`belote-core.js` ＋ `belote-ai.js`）**：經典 5+1+補牌（`Litige` 彩池、`Belote-Rebelote` 倒牌保分、強制超將、搭檔免將）加上 Coinche `TA/SA` 精確整數 162 分表，且 AI 嚴格不偷看暗牌、具備確定化模擬與殘局精算，底層架構極其優秀。
3. **兩段式桌機雙欄／手機 4 輕分頁骨架與離線單檔結構**：資訊分工清楚、主牌桌零滾動條、支援 `BELOTE-RECORD v1` 戰報重播與 18 語系（含 RTL）基礎，應在此骨架上做減法與修補，切勿打掉重寫。

---

## 6. 📋 給開發窗口的討論起手式（精準改版指令）

> 請針對 `belote` 進行一輪「功能修復 × 手機觸控減法」精準修訂（不更動 FFB 引擎核心與 4×8 記牌器架構）：
> 1. **修補 4 項實質狀態 Bug**：(a) `app.js` P2P 發牌將 `MentalPoker` 回傳的 `0..31` 透過 `BC.buildDeck()` 映射回 `7–A` 貝洛特牌 ID（並檢視是否需明確標示房主代發或補齊多方交握）；(b) `boot()` 啟動時同步 `seatLevels` 與 `prefs.level`；(c) `local` 傳玩模式修正 `activeViewerSeat()` 於 AI 回合誤跳回南家手牌的洩密問題；(d) `#modeDialog` 改以草稿狀態編輯、按「Apply」才寫回 `playMode`/`seatKinds` 並同步更新 `#helpFeltSelect`/`#helpFourColor`。
> 2. **拯救手機單手熱區與防呆**：移除 `#clearSelBtn`、叫王階段隱藏無效的 `#actionBtn`；精簡 `.mobile-quick-strip` 避免三排按鈕擠壓，為 `newRoundBtn`/`mqNewBtn` 加上局中重開防誤觸確認（或納入可復原），將手機端互動按鈕（`.act-btn`、`.call-btn`、`.tab-btn`、`.icon-btn`）拉高至 `>= 44px`；修復 390px 頂欄 `.brand-row` 裁切 `v001 by TaiOne` 的問題（可評估將 `#language` 收進 `？` 彈窗頂端）。
> 3. **補齊規則視覺回饋**：動態計算 `.progress-mark` 百分比位置以配合 Coinche 叫分；在牌桌徽章與結算明細中顯示 `Annonces` 實際牌型與持有人；統一 `#moveLog` 的在地化玩家與叫牌文案，並為桌機補上基礎鍵盤選牌／出牌快捷鍵。
> 4. 修完後請在 `test-e2e-edge.mjs` 補入「已存 Lv.2 重開驗證」、「P2P 實發牌確認全數為 7–A」、「Cancel Mode 不變動狀態」與「手機按鈕高度與頂欄無裁切檢查」。
