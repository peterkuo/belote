# 貝洛特 (`belote`) — 6 道品質驗收報告 (`AUDIT_REPORT.md`)

- **版本**：`v001`
- **日期**：2026-12-25
- **環境**：Windows 11 / Node.js `v24.20.0` / 無頭 Microsoft Edge（`1280×800` 桌機 ＋ `390×844` 手機 ＋ `file://` 離線單檔）

## 總覽結果

| 閘門 | 指令 | 結果 | 摘要 |
| --- | --- | --- | --- |
| 基礎與規範驗證 | `node --test tools/verify.mjs` | **PASS** | 17/17 全過（18 語系、無重複 ID、撲克憲法與靜態避坑、`offline.html` 與 R042/許願箱精確白名單、SW/preview 一致性、GoatCounter 隔離、32 張／162 分涵蓋單王／TA／SA） |
| 共用庫靜態掃描 | `node ../webapp-kit/tools/stability-lint.mjs belote` | **PASS** | **0 error(s), 0 warn(s)** |
| 第 1 道｜獨立 Reference Model 差分 | `node tools/test-differential.mjs` | **PASS** | 1,536 組牌力比較、1,783 局完整對局（含 217 次全 Pass 重發）、**57,056 次合法性檢查（強制超將＋搭檔免將＋TA/SA）0 mismatch**；計分矩陣全過（Chute 保 Belote +20、Litige 81-81 彩池、Capot 252、Coinche ×2／Surcoinche ×4） |
| 第 2 道｜不變量與視野隔離 | `node tools/test-properties.mjs` | **PASS** | 10 題經典題庫全數 **32 張無重複且精確 162 分**；187 局牌堆守恆、手寫 `cloneState()` 對稱、AI 零暗牌/牌庫外洩、`BELOTE-RECORD v1` 序列化往返（含開局分數、Litige 彩池與規則）與終局鎖定 |
| 第 3 道｜AI 強度、戰術回歸與分級校準 | `node tools/calibrate-levels.mjs` | **PASS** | 6/6 關鍵戰術回歸全過（P1 拿 ♥9、P2 Pass ♣7、P3 次輪叫 ♠、P4 強制超將 ♥J、P5 搭檔免將灌 ♦10、P9 Coinche ×2）；Duplicate 2v2 輪換搭檔嚴格單調遞增、0 非法出牌、L6 P95 僅 **6.21 ms** |
| 第 4 道｜隔離環境定向突變測試 | `node tools/test-mutation.mjs` | **PASS** | **12/12 mutants KILLED (100%)** |
| 第 5 道｜Mental Poker SRA 與 P2P 對抗 | `node tools/test-crypto-p2p.mjs` | **PASS** | `taione-blt-` 頻道前綴、32 張 SRA Mode A+B（經典 5+1+11 與 Coinche 8×4、缺鑰無法單解）、3 組竄改偵測全擋、交棒金鑰束、觀戰過濾器（隱藏暗牌與牌庫、終局開放攤牌） |
| 第 6 道｜雙視窗無頭 Edge E2E 與按鈕檢查 | `node tools/test-e2e-edge.mjs` | **PASS** | 桌機 `1280×800` 0px 溢出、手機 `390×844` 4 分頁全 0px 溢出、王牌置頂 4×8 矩陣（`J-9-A-10-K-Q-8-7`）、`NS / 82` 進度條、◎ 評估切換、QR `<svg>` 實際渲染、Coinche 8 張切換、Solo→Pass&Play 自動補真人、Record IO 還原、10 題題庫、`de`/`ar` RTL 不爆版、`file://` 實開 `offline.html`、**0 console/page errors** |

## 第 3 道 L1–L6 Duplicate 2v2 校準數據

| 對戰階級 | 對局數 | 淨勝分差 (`hi - lo`) | 平均每局淨勝分 | P95 思考時間 | 非法出牌 |
| --- | ---: | ---: | ---: | ---: | ---: |
| L2 vs L1 | 308 | **+2558** | +8.31 | 0.01 ms | 0 |
| L3 vs L2 | 304 | **+3146** | +10.35 | 0.01 ms | 0 |
| L4 vs L3 | 298 | **+3358** | +11.27 | 0.01 ms | 0 |
| L5 vs L4 | 182 | **+1259** | +6.92 | 3.08 ms | 0 |
| L6 vs L5 | 140 | **+819** | +5.85 | 6.21 ms | 0 |
| L6 vs L1 | 152 | **+5973** | +39.30 | 5.83 ms | 0 |

## 第 4 道 12 組突變體（100% KILLED）

`M01_trump_jack_points`、`M02_trump_nine_points`、`M03_dix_de_der_bonus`、`M04_belote_bonus_20`、`M05_capot_points_252`、`M06_ta_points_162`、`M07_sa_points_162`、`M08_ten_beats_king`、`M09_mandatory_overtrump`、`M10_master_partner_rule`、`M11_belote_kept_on_chute`、`M12_vision_isolation`。

## 已知限制與實機待測

- 本輪為無頭 Edge 模擬驗證；**iPhone / iPad Safari 與 Android Chrome 實機安裝、主畫面更新與跨網路 WebRTC 對戰**待補發布上線後實測。
- 依 GitHub 建倉冷卻策略，本輪僅完成本機 `main` 初始提交，尚未建立遠端儲存庫與 GitHub Pages。
