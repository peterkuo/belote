# 貝洛特 (`belote`) 專屬規範與例外說明

- 本專案屬於撲克牌類家族第三十五款作品（法國國民第一 4 人 2v2 搭檔 32 張吃墩撲克 — Belote & Coinche / Contrée），嚴格遵循 `C:\projects\webApp\webapp-kit\docs\POKER-GAME-SPEC.md` 全部 10 項憲法核對清單。
- 語系分類：**(B) 文化／各國經典遊戲**，支援完整 18 語系（預設 `en`），不標記硬地區限定 `data-region`。
- 牌組：標準 52 張 ID `0..51` 映射為 32 張（`7, 8, 9, 10, J, Q, K, A` × 4 花色），經典單王牌制、全王（TA）與無王（SA）皆採 FFB 精確 **162 分制**（牌面 152 ＋ Dix de Der 最後一墩 +10 = 162；Belote-Rebelote 固定 +20 分）。
- 授權與署名：MIT License（`LICENSE`，© 2026 TaiOne），純文字 `v001 by TaiOne`（R042），「？」說明底部保留公開清單與全站統一意見與許願箱連結。
- 開發與驗收指令：
  - `node tools/gen-icons.mjs`
  - `node tools/prepare-preview.mjs`
  - `node tools/preview.mjs`
  - `node --test tools/verify.mjs`
  - `node tools/test-differential.mjs`
  - `node tools/test-properties.mjs`
  - `node tools/calibrate-levels.mjs`
  - `node tools/test-mutation.mjs`
  - `node tools/test-crypto-p2p.mjs`
  - `node tools/test-e2e-edge.mjs`
