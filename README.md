# thwear — V1 Mobile App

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
Layered and feature-based. Where things live and how to change them is in [CONTRIBUTING.md](CONTRIBUTING.md).

```
app/            Expo Router screens: tabs (Home, Closet, Outfits, Plan, Profile), add/import flows,
                detail screens and tools (3D try-on, shuffle, laundry, packing, wishlist, declutter…)
src/features/   SQL repositories and pure logic, one folder per feature
src/components/ shared UI
src/db/         database port, device adapter, migrations
src/services/   photo files, hashing, ids
src/taxonomy/   the 66 garment classes (derived from research/phase3-taxonomy-spec)
src/theme/      colour, type and spacing tokens
test/           data and feature checks (real SQLite), screen tests
```

## Database
SQLite, forward-only migrations tracked by `PRAGMA user_version` (see `src/db/migrations.ts`). Only paths and metadata are stored, never image bytes; photos live in `documentDirectory/wardrobe/originals`.

## 3D try-on
Seven built-in bodies wear the chosen garments. Each garment class maps to a simple 3D shape with the garment's photo projected onto its front; a plain background is cut away on the device. It is a preview of colour and combination, **not** a reconstruction of the garment or a fit prediction. It runs in an Expo DOM component (three.js in a web view), so photos never leave the phone.

## Ingestion workflow (verified logic)
Integrated camera (`app/ingest/camera.tsx`, live preview → capture → retake/use → multi-shot session) **or** gallery (multi-select) → review grid (remove individually) → confirm → per-photo: hash → dedupe (UNIQUE) → copy original locally → persist record + image metadata. Each photo commits independently, so an interrupted batch keeps everything already imported and re-running skips duplicates. Captured shots are handed to the review grid via `cameraBuffer` (drained on focus). Progress is shown; the UI is never blocked. Imported photos list how many garments came from each; open one to add a garment (the stored original is referenced, not re-copied), and repeat for every garment in the photo. Deleting a garment removes its image file only when the garment owns it — a garment created from an import leaves the shared ingestion original in place.

## Known limitations (V1)
- **Android-first — the web target is not supported.** thwear uses the native SQLite module (`expo-sqlite`), which does not exist in a plain web runtime. Running `expo start` and pressing `w` will load the app but then show a friendly "SQLite is unavailable in this runtime" screen. Run on an Android device or emulator (press `a` / scan the QR in Expo Go).
- Backups can be password protected; format in `docs/BACKUP_FORMAT.md`.
- Not yet verified on an Android device; see `docs/TESTING_AND_ACCEPTANCE.md`.

## Next milestone
See `docs/IMPLEMENTATION_ROADMAP.md`.
