# DECISION_LOG.md — Technical Architecture & Operational Decisions (Append-Only)

## D-001 — Initial Scaffolding
- **context**: Initializing local memory ledgers for Raseen.
- **options**: (a) Ad-hoc structure, (b) 5-Tier architecture and isolated local ledgers
- **decision**: (b) Adopt isolated project-scoped ledgers.
- **consequence**: All decisions and roadmaps remain 100% private and unique to this project.

## D-002 — 5-Tier Bottom-Up Structural Reorganization
- **context**: Workspace had mixed concerns (JSX component in utils, node pipeline scripts in src/data, loose root docs, and views mixed inside components/game).
- **options**: (a) Keep monolithic components directory, (b) Enforce strict 5-tier taxonomy (T1 core/services/data, T2 components/ui, T3 regions, T4 pages, T5 app) with dedicated scripts/data-pipeline and data-sources.
- **decision**: (b) Reorganize into 5-tier taxonomy with backward-compatibility re-exports.
- **consequence**: Clear downward import hierarchy, zero cyclic dependencies, clean build exit code 0, and optimized Graphify AST knowledge graph.

## D-003 — Headless Tilawa v2 Offline Voice Integration
- **context**: User requested integrating audio memorization & mistake-detection features from `tilawa-main` (MIT + CC BY 4.0 v2 models) without bloating Raseen with Tilawa's frontend.
- **options**: (a) Embed `tilawa-main/web` UI, (b) Install `@tilawa/core@2.0.1` + `onnxruntime-web@1.30.0` headlessly behind a T1 service (`tilawaService.js`) with local `public/tilawa/v2/` assets (`full` 68 MB default, `lite` 25 MB optional in Settings).
- **decision**: (b) Headless T1 microservice + T2 `VoiceRecitationBar` + T3 `useVoiceRecitation` + T4 review/settings integration + Electron `raseen-tilawa://` protocol & Android `RECORD_AUDIO`.
- **consequence**: Zero frontend bloat, 100% offline audio inference on device, non-intrusive SRS rating suggestions, and verified 8/8 contract tests.

## D-004 — Precomputed Per-Font 15-Line Mushaf Layout, Vector Scaling & Unified Header
- **context**: Runtime DP caused layout inconsistencies across fonts (`Amiri Quran`, `Scheherazade New`, `Hafs`), mobile containers wrapped words/ayah separators inside flex items, and the standalone mic bar consumed excessive vertical header space.
- **options**: (a) Runtime font-metric guessing + cqw font scaling, (b) Precomputed Headless Edge DOM 15-line + Kashida layouts per font, fixed 740px `MushafScaledFrame` vector scaling, and inline `VoiceRecitationButton` inside a single unified header.
- **decision**: (b) Precompute per-font JSONs (`mushaf_lines_15*.json`), enforce `white-space: nowrap; flex-shrink: 0;` on word/ayah units, scale uniformly via `MushafScaledFrame`, fix `لَا` merging in `MaskedReview`, and unify the review header.
- **consequence**: 0 DOM overflows and 0 double-height wrapped lines verified across all 551 standard pages × 3 fonts (24,795 lines), 16/16 contract tests passing, and a clean single-row review header when idle.

## D-005 — Release v0.0.4, On-Demand Voice Loading & GitHub Pages Custom Domain
- **context**: Preparing v0.0.4 release with hardened Tilawa voice UX (lazy loading, smart discovery prefix reveal, passed-region error suppression, dismiss-latest-mistake, no auto-stop) and official web hosting at `quranraseen.online`.
- **options**: (a) Commit 75 MB `public/tilawa/v2/` assets into Git and deploy manually, (b) Keep `public/tilawa/v2/` gitignored, sync pinned SHA-256 assets inside GitHub Actions (`.github/workflows/deploy-pages.yml`), and bind `public/CNAME` to `quranraseen.online`.
- **decision**: (b) Automate build and Pages deployment via GitHub Actions with `public/CNAME` (`quranraseen.online`) and bump `package.json` to `0.0.4`.
- **consequence**: Clean Git history without binary bloat, reproducible SHA-256-verified Tilawa assets in CI, and automatic deployment to `https://quranraseen.online` on every push to `main`.
