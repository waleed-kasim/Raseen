# STATE.md — Current Operational Truth

## Environment Facts
- Project: Raseen
- OS: Windows

## Done
- Initialized workspace
- Launched Graphify interactive visual interface (`graphify-out/graph.html`) and Local Edge Agent Cockpit (`http://127.0.0.1:8181`)
- Reorganized project architecture into strict 5-Tier Taxonomy (T1 core/services, T2 components/ui, T3 regions, T4 pages, T5 app)
- Extracted data pipeline scripts into `scripts/data-pipeline/` and reference datasets into `data-sources/`
- Verified clean build (`npm run build` exited with code 0)
- Integrated Tilawa v2 (`@tilawa/core@2.0.1` + `onnxruntime-web@1.30.0` by `yazinsai`) headless offline voice recitation across T1–T4 (`tilawa-contract.test.mjs` 16/16 PASS)
- Implemented Weekly Statistics & Pages Heatmap (`statsService.js`, `StatsPage.jsx`, `stats-page.css`)
- Implemented 15-line Madinah Mushaf layout (`mushafLayout.js`, `MushafScaledFrame.jsx`) with precomputed per-font JSONs (`Amiri Quran`, `Scheherazade New`, `Hafs`), Kashida stretching, `لَا` word-split fix, and vector-like mobile scaling (`verify-all-mushaf-dom.mjs`: 0 overflows / 0 wrapped lines across 551 pages × 3 fonts = 24,795 lines)
- Redesigned review header into a single compact unified bar (`VoiceRecitationButton` + conditional active `VoiceRecitationBar` tray)
- Documented attribution (`@tilawa/core` by `yazinsai`, MIT + CC BY 4.0) and release notes in `README.md`
- Released v0.0.4 (`package.json`, `docs/versions docs/release_report_0_0_4.md`): circular opening pages 1–2, Day Mushaf Paper theme, two-page isolation, on-demand voice loading, Smart Discovery prefix reveal, passed-region error suppression, dismiss-latest-mistake button, and GitHub Pages + `quranraseen.online` custom domain workflow (`tilawa-contract.test.mjs` 22/22 PASS)
- Released v0.0.4.1 (`package.json`, `docs/versions docs/release_report_0_0_4_1.md`): mobile `lite` tier + cache eviction, `coi-serviceworker` multi-thread WASM on GitHub Pages, lazy background prewarm + live loading bar, zero-rerender `VoiceMicMeter`, memoized annotations/weights/Kashida/Mutashabihat, acquiring-state continuity, and masked-word click fix (`tilawa-contract.test.mjs` 22/22 PASS)

## In-Flight
- None

## Blocked
- None
