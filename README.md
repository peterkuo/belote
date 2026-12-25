# Belote & Coinche Classic

Classic French **Belote & Coinche (Contrée)** — a 4-player, 2v2 partnership, 32-card trick-taking game built as a zero-dependency, offline-first static Web App.

- Live site: `https://peterkuo.github.io/belote/` (pending batch publishing)
- Public directory: `https://peterkuo.github.io/webApps/`

## Highlights
- **Official FFB 32-Card Engine (Exact 162 Points)**
  - **Belote Classique** (default): 5 cards + turned trump card (Round 1 take / Round 2 choose another suit, then deal to 8), Dix de Der (+10), **Belote-Rebelote (+20, always kept even on Chute)**, Capot (252), and **Litige (81–81 tie pool)**.
  - **Coinche / Contrée**: Deal 8 cards directly with competitive bidding (`80–160`, `Capot`), single trump / **Tout Atout (TA)** / **Sans Atout (SA)** (all exact 162-point scales!), **Coinche (×2)**, and **Surcoinche (×4)**.
  - Optional **Annonces** (Tierce +20 / Quarte +50 / Quinte +100 / Carré) and **Mandatory Overtrump on partner trump** toggle.
  - Enforces **Mandatory Overtrump (Monter)** and **Master Partner** (no forced trump on partner's winning trick).
- **Flexible Seats & Undo Rules**: 1–4 humans + Lv.1–Lv.6 AI fill in Solo, Pass & Play (with fullscreen anti-peek curtain), or Online P2P. Undo against AI is instant; human-to-human undo asks for consent (`↶ Undo │ ↷ Forward`).
- **Human-Ceiling Fair-Vision AI (`Lv.1–Lv.6`)**: Strictly uses `visibleState` only — CRN determinization (`L5–L6`) and exact double-dummy Alpha-Beta endgame solver (`≤ 4` tricks). Real-time **◎ Eval** and **4×8 Card Tracker** (trump suit pinned top in `J-9-A-10-K-Q-8-7` order).
- **10 Classic Tactical Puzzles & `BELOTE-RECORD v1`**: Export, download `.txt`, share links with QR `<svg>`, and paste records directly to restore.
- **Zero-Trust Online P2P (Mental Poker SRA)**: 257-bit safe prime commutative encryption (`deckSize: 32`) supporting both Classique (5+1+deal) and Coinche (8-card deal) with post-round proof verification and up to 8 read-only spectators.
- **Offline-First & 18 Languages**: Works offline via Service Worker or portable `offline.html` (`Ctrl+S` / `⌘S`). Zero external CDNs.

## Privacy & Casual Play
Pure casual entertainment using virtual scores only — no real money or gambling. Online visits are counted anonymously via GoatCounter on the live GitHub Pages URL only (never locally or offline).

## Add to Home Screen
- **iPhone / iPad (Safari)**: Share → Add to Home Screen → Add.
- **Android (Chrome)**: Menu (⋮) → Install or Add to Home screen.

## Development & Verification
```sh
node tools/gen-icons.mjs
node tools/prepare-preview.mjs
node tools/preview.mjs
node --test tools/verify.mjs
node tools/test-differential.mjs
node tools/test-properties.mjs
node tools/calibrate-levels.mjs
node tools/test-mutation.mjs
node tools/test-crypto-p2p.mjs
node tools/test-e2e-edge.mjs
```

## License & Author
MIT License — Copyright (c) 2026 TaiOne.
I write under the pen name TaiOne, which sounds like Taiwan.
