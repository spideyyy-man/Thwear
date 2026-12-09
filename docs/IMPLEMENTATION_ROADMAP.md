# Implementation roadmap

Branch `feature/manual-first`, uncommitted work on top of `7a8dd9b` ("Rebrand to thwear and add motion
across the app"). Nothing has been committed, pushed or merged.
**No phase is verified on an Android device.** See `TESTING_AND_ACCEPTANCE.md`.

## Goal

A manual-first wardrobe app with **no AI, ML models, inference services or model downloads**. Importing a
photo is a plain file operation; garments are entered by hand. There is no detector, no model, no
"re-run detection" and no placeholder result anywhere in the active product.

## Phases

| Phase | Delivered | Status |
|---|---|---|
| 0 Audit | Baseline captured before changing anything: typecheck clean, 138 data + 37 feature checks, 7 screen tests. No pre-existing failures to attribute. | Done |
| 1 Manual-first | Detection architecture removed: `src/detection/` deleted, `IngestionService` takes `(db, deps)` with no detector. Import is photo → permission → validate → local copy → content hash → duplicate check → import record → manual garment. Legacy `detection_*` columns kept and written with `'manual'` constants only so shipped backups stay valid. | Done, tested |
| 2 Garments | Migration v9 adds nullable `purchase_date`, `purchase_price_cents`, `purchase_currency`. Money stored as integer cents, parsed/formatted in `features/garments/money.ts`. Create and edit wired, "Duplicate garment" added (shares the photo file), `ClassPicker` offers only real garment classes. | Done, tested |
| 3 Closet filters | Added `material` and `season` filters (case-insensitive), combined with the existing colour/brand/season availability/laundry/favourite filters and multi-select bulk actions. `filterOptions()` returns colours, brands, materials and seasons. | Done, tested |
| 4 Outfits | Ordered, reorderable items, duplicate, searchable picker, occasion filter, sort including recently worn, and a `>= 2` garment guard on save and on removing an item. | Done, tested |
| 5 Planner + wear | Week view, one plan per day, separate wear log. `markWorn` is now conflict-aware: an identical repeat is a no-op, a different outfit/note throws `WearConflictError` unless an explicit "Change" path passes `replace: true`. Nothing is ever marked worn automatically. | Done, tested |
| 6 Insights | Totals, most/least/never worn, recent wear, categories, colours, plus **cost per wear** (worst value first) and **closet value / unused value** split per currency. Money is never summed across currencies. | Done, tested |
| 7 Backup | Export/validate/preview, replace restore with rollback, **merge restore** (device wins), password-protected archives, delete all data. Purchase fields survive a round trip and merge. Folder stamps use `Date.now()-random` so a same-millisecond retry cannot collide. | Done, tested |
| 8 Home + Profile + design system | Empty state and getting-started guide no longer duplicate; `link()` cards carry explicit accessibility labels with decorative icons hidden; shared `errorText`; `AppText`/`SectionHeader`/`ScreenHeader` expose headings. | Done, tested |
| 8b Editorial UI | One token set and one component kit for the whole app: warm paper/ink, serif headings, hairline rules, square edges, tabular numerals, focused fields, `scrim` for controls over photos. Every screen and shared picker/modal restyled. No raw colours or font sizes left in screens. | Done at source level; **not device-verified** |
| 9 Security / performance / packaging | Removed unused runtime `query-string` (sole source of both high advisories). Scale check stable at 1,500 garments. Android bundle exports; `android.package` is set. | Done off-device; packaging needs `eas.json` |
| 10 Docs | These four documents rewritten to match what shipped. | Done |

## Migrations

Shipped through v8 (v4 planner, v5 wear log, v6 favourite, v7 laundry, v8 collections). v9 adds the
`garment_purchase` columns as forward-only, nullable, additive. Shipped migrations are never edited.

## Verification

- `npm run typecheck`: clean.
- `npm test`: 165 data-layer/logic checks and 40 feature checks pass.
- `npm run test:screens`: 8 screen tests pass against a real SQLite database.
- `npx expo export --platform android`: succeeds.
- Scale at 1,500 garments / 400 outfits / 3 years of wear: closet query 8 ms, outfit list 82 ms,
  insights 13 ms, bulk update 64 ms, backup 61 ms (median of three warm samples).

## Remaining

- Device pass: the whole checklist in `TESTING_AND_ACCEPTANCE.md`, backup/restore first.
- Build setup for an installable APK/AAB: no `eas.json` yet; no signed build has been made.
- Later (not started): 3D garment preview, packing lists.
- Bulk brand/material are free text, so spellings can still split filters.
- `npm audit` still reports 22 dev/build moderate advisories; forcing a "fix" downgrades Expo, so they
  stay (see `RELEASE_READINESS.md`).
