# Wardrobe OS — V1 Mobile App

A local-first, Android-first personal wardrobe manager. React Native 0.88 + **Expo SDK 58** + TypeScript (strict) + Expo Router + SQLite. Built inside the existing research monorepo at `apps/mobile/`; all research/taxonomy/dataset work under `research/` is untouched.

> **Manual-first:** the app needs no model, AI service or network. Progress is tracked in `docs/IMPLEMENTATION_ROADMAP.md`.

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
# Data layer, planner, insights, backup and scale against real SQLite
npm test
npm run test:screens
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

## Database (SQLite, migrations v1–v8, tracked by PRAGMA user_version)
`macro_categories`, `garment_classes` (seeded: 7 + 69), `ingestion_records` (UNIQUE `content_hash`), `garments`, `garment_attributes`, `image_metadata`, `outfits`, `outfit_garments` (PK `outfit_id,garment_id`), `preferences`. Foreign keys ON; `ON DELETE CASCADE` from garments/outfits into link + attribute tables. Only paths/metadata are stored — never image binaries. Originals live in `documentDirectory/wardrobe/originals`; processed assets get a separate folder for the future pipeline. Each original's byte size is recorded in the DB (on `ingestion_records` for imports, on `garments.bytes` for manually-added photos), so the Profile storage figure is summed with two O(1) queries — `SUM(ingestion_records.bytes)` + `SUM(garments.bytes WHERE ingestion_id IS NULL)` — each original counted once, instead of stat-ing every file on disk.

## Ingestion workflow (verified logic)
Integrated camera (`app/ingest/camera.tsx`, live preview → capture → retake/use → multi-shot session) **or** gallery (multi-select) → review grid (remove individually) → confirm → per-photo: hash → dedupe (UNIQUE) → copy original locally → persist record + image metadata. Each photo commits independently, so an interrupted batch keeps everything already imported and re-running skips duplicates. Captured shots are handed to the review grid via `cameraBuffer` (drained on focus). Progress is shown; the UI is never blocked. Imported photos list how many garments came from each; open one to add a garment (the stored original is referenced, not re-copied), and repeat for every garment in the photo. Deleting a garment removes its image file only when the garment owns it — a garment created from an import leaves the shared ingestion original in place.

## Known limitations (V1)
- **Android-first — the web target is not supported.** Wardrobe OS uses the native SQLite module (`expo-sqlite`), which does not exist in a plain web runtime. Running `expo start` and pressing `w` will load the app but then show a friendly "SQLite is unavailable in this runtime" screen. Run on an Android device or emulator (press `a` / scan the QR in Expo Go).
- Backups can be password protected; format in `docs/BACKUP_FORMAT.md`.
- Not yet verified on an Android device; see `docs/TESTING_AND_ACCEPTANCE.md`.

## Next milestone
See `docs/IMPLEMENTATION_ROADMAP.md`.
