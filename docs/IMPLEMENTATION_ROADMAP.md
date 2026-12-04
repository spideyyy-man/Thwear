# Implementation roadmap

Branch `feature/manual-first` (stacked on `fix/legacy-garment-edit`, PR #2). Nothing committed yet.
**No phase is verified on an Android device.** See `TESTING_AND_ACCEPTANCE.md`.

| Phase | Delivered | Status |
|---|---|---|
| 0 Audit | Baseline and defect list | Done |
| 1 Manual-first | No detection wording; one photo to many garments | Code done |
| 2 Garments | Replace / camera / rotate / crop-on-pick photo, season, dates, colour and brand filters, multi-select bulk actions | Code done |
| 3 Outfits | Ordered and reorderable items, searchable picker, duplicate, search, occasion filter, sort incl. recently worn | Code done |
| 4 Planner | Week view, one plan per day, separate wear log with notes | Code done (migration v4, v5) |
| 5 Insights | Totals, most / least / never worn, recent wear, categories, colours | Code done |
| 6 Backup | Export, validate, preview, replace-restore with rollback, delete all data | Code done |
| 7 Polish | Load errors with retry, unsaved-change guard, labels, contrast, reduced motion, large text, theme choice, crop | Code done; device accessibility check outstanding |
| 8 Adversarial | Fuzzed backups, concurrent writes, rapid taps, 1,000 garments; see `RELEASE_READINESS.md` | Done off-device; device pass outstanding |

## Improvement round (items 4-23)

| Items | Delivered |
|---|---|
| 4-7 | Icon and splash screen, crash screen, getting-started guide, backup reminder |
| 8-13 | Editorial theme, one filter panel, outfit look layout, week strip, details-first garment screen, tab bar |
| 14-18 | Add another, brand and material suggestions, favourites, laundry, undo, collections |
| 19-21 | Cached thumbnails, password-protected backups, add-without-replacing restore |
| 22-23 | Screen tests, CI workflow (runs once pushed), Expo packages current |

Migrations added: v6 favourite, v7 laundry, v8 collections.

## Remaining
- Device pass (checklist in `TESTING_AND_ACCEPTANCE.md`).
- Build setup for an installable app (no `eas.json` yet); commit and merge.
- Later: shirt preview from a fabric photo and 3D; cost per wear; packing lists.
- Accessibility on device: large text, TalkBack order, keyboard covering fields.
- Brand in bulk edit and filters is free text (suggestions reduce, not prevent, variants).
- `npm audit`: 7 advisories not yet assessed.
