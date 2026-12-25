# Implementation roadmap

**No phase is verified on an Android device.** See `TESTING_AND_ACCEPTANCE.md`.

## Goal

A manual-first wardrobe app with **no AI, ML models, inference services or model downloads**. Importing a
photo is a plain file operation; garments are entered by hand. There is no detector, no model, no
"re-run detection" and no placeholder result anywhere in the active product.

## Phases

| Phase | Delivered | Status |
|---|---|---|
| 0 Audit | Baseline captured before changing anything: typecheck and tests passed, with no failures to attribute. | Done |
| 1 Manual-first | Detection architecture removed: `src/detection/` deleted, `IngestionService` takes `(db, deps)` with no detector. Import is photo → permission → validate → local copy → content hash → duplicate check → import record → manual garment. Legacy `detection_*` columns kept and written with `'manual'` constants only so shipped backups stay valid. | Done, tested |
| 2 Garments | Migration v9 adds nullable `purchase_date`, `purchase_price_cents`, `purchase_currency`. Money stored as integer cents, parsed/formatted in `features/garments/money.ts`. Create and edit wired, "Duplicate garment" added (shares the photo file), `ClassPicker` offers only real garment classes. | Done, tested |
| 3 Closet filters | Added `material` and `season` filters (case-insensitive), combined with the existing colour/brand/season availability/laundry/favourite filters and multi-select bulk actions. `filterOptions()` returns colours, brands, materials and seasons. | Done, tested |
| 4 Outfits | Ordered, reorderable items, duplicate, searchable picker, occasion filter, sort including recently worn, and a `>= 2` garment guard on save and on removing an item. | Done, tested |
| 5 Planner + wear | Week view, one plan per day, separate wear log. `markWorn` is now conflict-aware: an identical repeat is a no-op, a different outfit/note throws `WearConflictError` unless an explicit "Change" path passes `replace: true`. Nothing is ever marked worn automatically. | Done, tested |
| 6 Insights | Totals, most/least/never worn, recent wear, categories, colours, plus **cost per wear** (worst value first) and **closet value / unused value** split per currency. Money is never summed across currencies. | Done, tested |
| 7 Backup | Export/validate/preview, replace restore with rollback, **merge restore** (device wins), password-protected archives, delete all data. Purchase fields survive a round trip and merge. Folder stamps use `Date.now()-random` so a same-millisecond retry cannot collide. | Done, tested |
| 8 Home + Profile + design system | Empty state and getting-started guide no longer duplicate; `link()` cards carry explicit accessibility labels with decorative icons hidden; shared `errorText`; `AppText`/`SectionHeader`/`ScreenHeader` expose headings. | Done, tested |
| 8b Editorial UI | One token set and one component kit for the whole app: serif headings, hairline rules, tabular numerals, focused fields, `scrim` for controls over photos. Every screen and shared picker/modal restyled. No raw colours or font sizes left in screens. | Done at source level; **not device-verified**. The colours and corners have since changed: see `ENGINEERING_DECISIONS.md` |
| 9 Security / performance / packaging | Removed unused runtime `query-string` (sole source of both high advisories). Scale check stable at 1,500 garments. Android bundle exports; `android.package` is set. | Done off-device; packaging is in `BUILDING_ANDROID.md` |
| 10 Docs | These four documents rewritten to match what shipped. | Done |

## Features after phase 10

Approved build order; each one is additive and preserves existing data.

| # | Feature | Delivered | Status |
|---|---|---|---|
| 1 | Finish-your-import queue | `IngestionRepository.listWithoutGarment()`; new `app/ingest/queue.tsx` (one photo at a time, oldest first, only category + colour required, photo referenced via `ingestion_id` so no bytes are copied, "Skip for now" rotates the photo to the back and confirms first when the form is dirty). Home's "Finish adding" row and the import summary both open it. | Done, tested |
| 2 | Per-garment wear stats | Garment screen reads wear count, last worn day (`MAX(wear_log.date)`) and cost per wear (`costPerWearCents`, integer cents, only when priced **and** worn); shared helper also drives Insights. Unworn reads "Never worn"; unpriced leaves the row out. | Done, tested |
| 3 | Ad-hoc wear logging | `PlannerRepository.markWornGarments(date, ids, note, createdAt, { replace })` records a wear with `outfit_id = NULL`, named by `adHocWearName()` ("Oxford shirt" / "Oxford shirt + 1 more"), with the same conflict rules as `markWorn`. Planner offers it from the empty state, both wear states and the outfit picker; garments load once on first open. | Done, tested |
| 4 | Closet wear filters and sorts | The closet query gained `neverWorn`, `notWornSince` (a 'YYYY-MM-DD' day; never-worn garments count as not worn) and two sorts: `least-worn` (wear count ascending) and `cost-per-wear` (worst value first; unpriced/unworn last). The wear join is only added when one of these is used, so ordinary browsing keeps its indexes. Filter panel adds "Never worn" and "Not worn in 6 months" (the latter maps to `dateKeyMonthsAgo(6)`), mutually exclusive. | Done, tested |
| 5 | Outfit photo and archive | Migration v10 adds nullable `outfits.image_path`; v11 adds nullable `outfits.archived_at` (NULL = in the list). The outfit screen can take a photo from the library or camera, replace it (new file first, then repoint, then drop the old one) and remove it; a duplicate shares the photo file. Archiving replaces deleting: the outfit leaves the list with its photo, plans and wear history intact, a `Show → Archived` chip brings archived outfits back, and permanent delete stays available for archived outfits with an undo snapshot. Backup now carries outfit photos (`PATH_COLUMNS.outfits`), and photo cleanup counts outfits, garments, imports and thumbnails. | Done, tested |
| 6 | Laundry dates | Migration v12 adds nullable `garments.laundry_since`. Entering the wash stamps it once and re-entering keeps the first stamp; leaving (available/unavailable, or an edit that clears `in_laundry`) clears it. The garment screen reads "In laundry — Since Wed 7 Jan · 3 days" and the closet badge adds the day count, computed by `laundryAgeDays()` in whole local days so a daylight-saving change cannot shift it. | Done, tested |
| 7 | Global search | One screen searches the whole wardrobe: garments by name, colour, category and brand, and active outfits by name and notes, reusing the closet and outfit-list queries instead of a second index. A short pause in typing keeps a large wardrobe smooth, results are grouped with counts, and a row opens the garment or outfit. Reachable from Home. | Done, tested |
| 8 | Wear-history browse | Every recorded day, newest first, grouped by month and loaded 20 at a time with **Load older days**. Each day carries the clothes worn that day (up to five thumbnails) and its note, read from the wear snapshot so editing an outfit later does not rewrite history. Opening a day goes to that date in Plan, where the record can be changed or cleared. | Done, tested |
| 9 | Packing lists | Migration v13 adds `packing_lists` and `packing_list_items` (composite key, both foreign keys `ON DELETE CASCADE`, an index on `garment_id`). A list is a name, optional trip dates and a note; clothes are added from the closet in one picker and ticked off as they are packed, with a progress bar and "Tick all"/"Clear ticks". A garment may be on several lists; removing it from the closet removes it from every list. Deleting a list keeps the clothes and offers undo, and undoing a garment delete puts it back on its lists. Lists travel in backup (merge adds whole lists with their ticks, device wins) and the packing screens sit at `/packing`, `/packing/new` and `/packing/:id`, reachable from Home. | Done, tested |
| 10 | CSV export | Profile's **Export** card writes the closet or the wear log as a spreadsheet to a folder the user picks. `src/features/export/csv.ts` is an RFC 4180 writer (quotes on commas, quotes, line breaks and leading/trailing spaces; doubled quotes; CRLF records); `export.ts` holds the two column sets and money formatting; `repository.ts` reads each export in at most two queries; `device.ts` writes a UTF-8 BOM so Excel shows accents, then copies the cached file to the picked folder through the shared `copyFileInChunks` helper (also used by backup). An empty closet or log shows "Nothing to export yet" and writes nothing; canceling the picker writes nothing. | Done, tested |
| 11 | Share an outfit + trip reminder (zero dependency) | **Sharing** uses React Native's built-in `Share.share` (text only): `src/features/outfits/share.ts` builds the message (name, `Occasion: …`, one `- <label>` per garment, `Shared from thwear`) and an outfit's button opens the system sheet. **Reminder** is a Home row, not a notification: pure `tripReminder(lists, today, 14)` in `src/features/packing/reminder.ts` picks the nearest unpacked trip starting within two weeks or under way and reads `Pack for <name>` / `<when> · <progress>`. The reminder disappears once the trip is fully packed or over. No new package, no permission. | Done, tested; picture sharing came later (row 12) |
| 12 | 3D try-on, sample wardrobe, suggestions, picture sharing | Seven built-in bodies wear the chosen clothes; a sample wardrobe can be added and removed; suggestions respect pairs the user blocked; **Share picture** sends an outfit as one image through `expo-sharing`; the app shows its privacy policy and licences. | Built; not device-verified |

## Migrations

v4 planner, v5 wear log, v6 favourite, v7 laundry, v8 collections, v9 the `garment_purchase` columns,
v10 `outfits.image_path`, v11 `outfits.archived_at`, v12 `garments.laundry_since`, v13 the two packing
tables, v14 the 1.1.0 garment details and wishlist, v15 `blocked_pairs`. All are forward-only and
additive, so an existing database upgrades with no data change. A migration that has shipped is never
edited.

## Verification

The commands and what they cover are in `TESTING_AND_ACCEPTANCE.md`. Nothing has been run on a phone.

## Remaining

- Device pass: the whole checklist in `TESTING_AND_ACCEPTANCE.md`, backup/restore first.
- A release APK signed with the release key, and an AAB for Google Play: `BUILDING_ANDROID.md`.
- A home-screen widget: not implemented.
- Bulk brand/material are free text, so spellings can still split filters.
- `npm audit` advisories in the build tooling: see `RELEASE_READINESS.md`.
