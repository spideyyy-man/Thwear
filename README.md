# Wardrobe OS — V1 Mobile App

A local-first, Android-first personal wardrobe manager. React Native 0.88 + **Expo SDK 58** + TypeScript (strict) + Expo Router + SQLite. Built inside the existing research monorepo at `apps/mobile/`; all research/taxonomy/dataset work under `research/` is untouched.

> **AI status (V1):** the garment detection/segmentation model is **not integrated**. The ingestion pipeline is real and works; every imported photo is saved and honestly marked **NOT FOUND** via a replaceable `PlaceholderDetectionProvider` that reports `MODEL_UNAVAILABLE`. No detection results are fabricated.

## Requirements
- **Node ≥ 22.13.0** (required by Expo SDK 58 / React Native 0.88). Node 24 LTS is fine. On an older Node (e.g. 22.12) the Expo CLI prints "outdated and unsupported" and some commands fail.
- An Android device/emulator with **Expo Go for SDK 58** (quickest) or a dev build. Camera + gallery require a real device or an emulator with camera support.
- On Windows, enable long paths before installing (`git config --system core.longpaths true` and the registry `LongPathsEnabled`), or install from a short directory — some deeply-nested native prebuild files exceed the 260-char path limit otherwise.

## Install & run
```bash
cd apps/mobile
npx expo install        # installs & reconciles Expo SDK 58 dependency versions
npx expo start          # press "a" for Android, or scan the QR with Expo Go
# or: npm run android
```
If `expo` isn't found, `npm i` first, then `npx expo install`.

## Tests (run here, no device needed)
```bash
# Data layer + logic against REAL SQLite (schema, migrations, repos, dedup, cascade, detection, validation)
NODE_OPTIONS=--experimental-sqlite npx --yes tsx test/run.ts          # -> ALL ... TESTS PASSED (51 checks)
# Full-app typecheck (strict)
npm run typecheck                                                     # -> clean
```

## Architecture
Feature-based, layered, with a single swappable AI seam:

- **UI** (`app/` routes + `src/components`) — presentation only. The two unbounded browse lists (Closet grid, ingestion History) are virtualized with `FlatList` so only on-screen rows are mounted, keeping them smooth as the wardrobe grows.
- **Providers** (`src/providers/DatabaseProvider`) — opens the DB, wires repositories/services via React context (`useDb()`).
- **Features** (`src/features/*`) — repositories (SQL) + pure logic (`outfits/validation`, `ingestion/service`).
- **DB port** (`src/db/port.ts`) — the one seam that keeps the data layer testable: `ExpoSQLiteAdapter` on device, a `node:sqlite` adapter in tests. Same SQL runs in both.
- **Detection** (`src/detection`) — `DetectionProvider` interface + `PlaceholderDetectionProvider`. Swap in a real model via `setDetectionProvider()` with **zero UI/ingestion changes**.
- **Services** (`src/services`) — `images` (local file storage), `hash` (SHA-256 dedupe), `ids`.
- **Taxonomy** (`src/taxonomy`) — the canonical 66-class taxonomy, **derived from** `research/phase3-taxonomy-spec/canonical_categories.json` (source of truth), seeded idempotently.

## Folder structure
```
apps/mobile/
  app/                       # expo-router routes
    _layout.tsx              # root stack + providers
    (tabs)/                  # Home, Closet, Create, Plan, Profile
    ingest/{index,history}   # bulk ingestion flow + history
    garment/{new,[id]}       # create / detail-edit-delete
    outfit/{new,[id]}        # builder / detail
  src/
    db/        port, migrations, expoAdapter, index
    detection/ types, placeholderProvider, index
    features/  ingestion, garments, outfits, preferences
    services/  images, hash, ids
    taxonomy/  taxonomy.ts + taxonomy.seed.json (derived)
    components/ ui.tsx, ClassPicker.tsx
    providers/ DatabaseProvider.tsx
    theme/     design tokens + useTheme
  test/        nodeSqliteAdapter.ts, run.ts
```

## Database (SQLite, migrations v1–v2, tracked by PRAGMA user_version)
`macro_categories`, `garment_classes` (seeded: 7 + 69), `ingestion_records` (UNIQUE `content_hash`), `garments`, `garment_attributes`, `image_metadata`, `outfits`, `outfit_garments` (PK `outfit_id,garment_id`), `preferences`. Foreign keys ON; `ON DELETE CASCADE` from garments/outfits into link + attribute tables. Only paths/metadata are stored — never image binaries. Originals live in `documentDirectory/wardrobe/originals`; processed assets get a separate folder for the future pipeline. Each original's byte size is recorded in the DB (on `ingestion_records` for imports, on `garments.bytes` for manually-added photos), so the Profile storage figure is summed with two O(1) queries — `SUM(ingestion_records.bytes)` + `SUM(garments.bytes WHERE ingestion_id IS NULL)` — each original counted once, instead of stat-ing every file on disk.

## Ingestion workflow (verified logic)
Integrated camera (`app/ingest/camera.tsx`, live preview → capture → retake/use → multi-shot session) **or** gallery (multi-select) → review grid (remove individually) → confirm → per-photo: hash → dedupe (UNIQUE) → copy original locally → run detection (placeholder → `MODEL_UNAVAILABLE`) → persist record + image metadata. Each photo commits independently, so an interrupted batch keeps everything already imported and re-running skips duplicates. Captured shots are handed to the review grid via `cameraBuffer` (drained on focus). Progress is shown; the UI is never blocked. History lists every photo with its **NOT FOUND** status; tapping one opens the garment editor pre-filled with that photo (the stored original is referenced, not re-copied) so it can be added to the closet by hand while detection is unavailable. Deleting a garment removes its image file only when the garment owns it — a garment created from an import leaves the shared ingestion original in place.

## Known limitations (V1)
- **Android-first — the web target is not supported.** Wardrobe OS uses the native SQLite module (`expo-sqlite`), which does not exist in a plain web runtime. Running `expo start` and pressing `w` will load the app but then show a friendly "SQLite is unavailable in this runtime" screen. Run on an Android device or emulator (press `a` / scan the QR in Expo Go).
- No detection model yet — all imports are NOT FOUND by design.
- Plan tab is an intentional placeholder (no calendar).
- UI/device layer could not be exercised in the build environment (no Android device or emulator attached). Logic + data layers are tested against real SQLite and the project typechecks and bundles for Android (`expo export`); launch on a device to exercise camera capture and the live UI.

## Next milestone
Wire the trained detector behind `DetectionProvider`: a real provider returning `DETECTION_COMPLETED` with per-garment detections → a review/confirm screen → "add to closet" that creates `garments` (+ `garment_attributes`) from confirmed detections, mapped to the canonical taxonomy. No UI or ingestion rewrite required — only a new provider + a confirm screen.
