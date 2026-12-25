# Engineering decisions

- **No AI in the product.** `src/detection/` is deleted and `IngestionService` is constructed as
  `new IngestionService(db, { hashFile, images: ImageService })` — there is no detector argument, no
  model, no inference call and no placeholder provider. Nothing in the UI mentions detection.
- **Legacy ingestion columns stay.** `ingestion_records.detection_provider` / `detection_status` are
  `NOT NULL` and indexed and appear in backups already exported, so new rows write the constants
  `'manual'` / `'manual'` (`LEGACY_INGESTION_PROVIDER` / `LEGACY_INGESTION_STATUS`). The UI never reads
  them. Removing the columns would be a destructive migration against shipped data, so they are kept.
- **Money is integer cents.** `purchase_price_cents` is an integer, never a float; parsing and formatting
  live in `features/garments/money.ts` so they are unit-testable. Purchase fields are nullable.
- **One photo, many garments** through `garments.ingestion_id`. A photo with garments cannot be deleted.
- **Photo ownership.** A garment owns its file if added by hand (`ingestion_id IS NULL`) or if its photo
  was replaced / has `bytes` set. Imported originals are never deleted by garment actions. Rotate writes
  a new file. Duplicating a garment **shares** the photo path (`image_path`) and does not copy bytes;
  `totalOwnedImageBytes` groups by `image_path` so a shared photo is counted once. Availability, laundry
  and favourite flags reset on the copy.
- **Schema version is written inside the migration transaction**; `duplicate column name` is skipped to
  repair databases left half-upgraded by older builds. Migrations are forward-only and additive; shipped
  ones are never edited.
- **Planned and worn are separate tables**, one of each per local day (`YYYY-MM-DD`). The wear log
  snapshots garments and the outfit name. Nothing is marked worn automatically.
- **Wear conflicts are explicit.** `PlannerRepository.markWorn(date, outfitId, note, createdAt, opts?)`:
  an identical outfit+note repeat is a no-op; a different outfit or note throws `WearConflictError`
  unless an explicit "Change wear" path passes `replace: true`. `WearConflictError` is declared outside
  the repository class. `useAction()` surfaces it as a readable alert.
- **A wear can exist without a saved outfit.** Rather than make `wear_log.outfit_id` optional in a planned
  way, `markWornGarments(date, ids, note, createdAt, opts?)` writes `outfit_id = NULL` and derives
  `outfit_name` from the garments (`adHocWearName()`: the first label, or "first + N more"). Every
  existing history query, `outfit_name NOT NULL` constraint and planner view keeps working unchanged, and
  the conflict rules mirror `markWorn`: same set + note is a no-op, anything else needs `replace: true`.
- **Cost per wear is one helper.** `costPerWearCents(priceCents, wears)` in `money.ts` returns `null`
  unless the garment is priced **and** worn, and rounds once per wear. The garment screen and Insights
  both call it so the same garment can never show two figures.
- **Wear-aware browsing joins only when needed.** `GarmentRepository.query()` adds a
  `wear_log_garments → wear_log` aggregate (`wears`, `last_worn`) only when `neverWorn`, `notWornSince`
  or one of the two wear sorts is used; ordinary browse and search keep their original plan. A garment
  with no wear row counts as never worn and therefore as "not worn since". The six-month chip is
  `dateKeyMonthsAgo(6)` in `money.ts`, which clamps month ends (31 Mar → 28/29 Feb) rather than
  spilling into the next month. `neverWorn` and `notWornSince` are mutually exclusive in the UI.
- **An outfit photo belongs to the outfit.** Unlike garments there is no `bytes` column, so any
  `outfits.image_path` is owned and can be cleaned up — but only when `unreferenced()` finds no other
  garment, outfit, import record or thumbnail pointing at the same file, so duplicates and shared files
  survive. Replacing a photo writes the new file first, repoints the row, then deletes the old file; a
  failure before the repoint leaves the old photo in place. Outfit photos are part of backup
  (`PATH_COLUMNS.outfits`) and of the `referencedPaths()` union.
- **Archive instead of delete.** `outfits.archived_at` (NULL = in the list) hides an outfit without
  touching its photo, plans or wear history, and `list()`, `listSummaries()` and `count()` exclude
  archived rows unless asked. Deleting stays available for archived outfits, takes an undo snapshot, and
  removes the photo file only after the undo window commits.
- **Laundry time is stamped once.** `garments.laundry_since` records when the item went into the wash, so
  time spent there is visible without a history table. Entering laundry sets it only when it is not
  already in laundry (`CASE WHEN in_laundry = 1 THEN laundry_since ELSE ? END` and
  `COALESCE(laundry_since, ?)`), and every path that leaves laundry — `setAvailable`, `update` with
  `in_laundry: 0` — clears it to NULL. Age is computed in the UI by `laundryAgeDays()`, comparing UTC
  day-parts of local calendar dates so a daylight-saving change cannot add or drop a day. Rows marked
  before v12 have NULL, which reads as "in laundry, date unknown" rather than a wrong date.
- **Search reuses the browse queries; it adds no index or table.** The search screen calls the closet's
  `query({ search })` (name, colour, class name) and the outfit list's `listSummaries({ search })` (name,
  notes, occasion), an existing `LIKE %term%` scan that is fast at this data size. Typing is debounced
  180 ms and grouped results are capped at 25 rows per kind with a "narrow it down" note, so a large
  wardrobe stays responsive and thousands of rows are never rendered. Active outfits only, matching the
  outfit list; archived outfits are reached through their own list.
- **Wear history reads in pages.** `historyPage(limit, offset)` orders by date DESC and fetches the
  garments for that page's wears in one `IN` query, so the screen never runs a query per row or loads
  years of records at once. Each request asks for one row beyond the page to know whether older days
  exist, and a replaced day reports the garments actually worn.
- **A packing list is a trip note, not a closet state.** Migration v13 adds `packing_lists` and
  `packing_list_items` (composite primary key, both foreign keys `ON DELETE CASCADE`, an index on
  `garment_id`); both tables are additive and use `IF NOT EXISTS` so the upgrade re-runs safely. Adding a
  garment never changes `garments`; ticking is a flag on the join row. A garment can sit on many lists,
  and deletion flows one way: removing it from the closet removes it everywhere, while deleting a list
  never touches the closet. Undo snapshots a whole list (rows plus ticks) and re-inserts only rows whose
  list and garment still exist; `snapshotGarments` also restores a garment's list memberships, so undo
  after a garment delete does not quietly drop it from a trip. Dates are local calendar days or NULL,
  taken as text and compared by text (an end-before-start range is refused in `validation.ts`), and the
  length is counted in UTC day-parts, so a daylight-saving change cannot add a day. Backup treats the
  lists as ordinary tables, parents first, marked `SINCE` 13; merge adds a whole list with its ticks
  when the list id is new, leaving an existing list — and its ticks — to the device.
- **CSV is written by hand, not by a library.** `features/export/csv.ts` quotes a field when it contains
  a comma, a quote, a carriage return or a line feed, or when it starts/ends with whitespace (so a
  spreadsheet cannot trim it), doubles embedded quotes, joins records with CRLF and ends with one.
  Values are written as stored, so a name with a comma, a quote or a newline survives the round trip. The
  column sets live in `export.ts`, money is decimal via `centsToPriceText`, cost per wear is empty unless
  the garment is priced and worn (the same rule the garment screen and Insights use), and flags are
  `yes`/`no`. `ExportRepository` reads the closet in one query and the wear log in two (rows plus one
  `IN` query for the snapshot clothes), ordered category-then-name and newest-day-first. The file is
  built in cache with a UTF-8 BOM so Excel shows accents, then copied to the user-picked folder with the
  shared `copyFileInChunks` (backup and export now use the same 1 MB copy). Nothing is written when the
  closet or log is empty, and canceling the picker is a no-op, not an error.
- **An outfit is shared as text or as one picture; the trip reminder is a row, not a notification.**
  `outfitShareText` (name, `Occasion: …`, one `- <label>` per garment, `Shared from thwear`) goes through
  React Native's `Share.share`. The picture is drawn on the phone in a DOM component, written to the
  thumbnail folder in the cache and handed to `expo-sharing`. The reminder is
  `tripReminder(lists, today, 14)` on Home: the nearest list with a start date within two weeks or under
  way that is not fully packed. A finished or fully packed trip is silent; an undated list never reminds.
- **Photo copies in the cache go when their import is saved, or with "Delete all data".** expo-camera, expo-image-picker and
  expo-image-manipulator leave full copies in `Camera`, `ImagePicker` and `ImageManipulator`; the image
  loader keeps smaller ones. The import screen deletes its own copies once saved; `ImageService.deleteAll` empties the rest. They are not emptied at startup,
  because a photo taken just before Android closed the app waits there to be recovered.
- **Paths stay absolute in the database** and are re-pointed at startup if the documents folder moves.
  Backups store relative asset names.
- **Own stored-only ZIP** (`features/backup/zip.ts`) instead of a dependency: random access, CRC check.
- **Restore replaces; merge adds.** `restoreBackup` replaces data and removes old photos; `mergeBackup`
  is device-wins and only adds records/photos this device lacks. Both accept older schema versions via
  `SINCE` and reject `schemaVersion > SCHEMA`. Restore/merge folder stamps are `Date.now()-random6`
  (`restoreStamp()` in `device.ts`) so a same-millisecond retry cannot collide.
- **Backup is schema-safe.** `SELECT *` picks up new columns; `PRAGMA table_info` filters unknown names
  on restore/merge, so a newer backup's extra columns cannot be injected into SQL.
- **Currency is never summed across currencies.** `Insights.spend` is a `CurrencySpend[]` grouped by
  `COALESCE(purchase_currency,'')`, each carrying `spentCents`, `neverWornCount`, `unusedCents`.
  `Insights.costPerWear` includes only priced **and worn** garments, worst value first, integer cents.
- **`ClassPicker` offers only real garment classes**; `classById` still resolves legacy rows holding the
  special outcomes 900/901/902 so old data stays editable.
- **Dropped unused runtime dependency.** `query-string` was a direct runtime dependency imported nowhere;
  it was the sole source of both high advisories (`decode-uri-component`). Removed, not replaced. The
  remaining moderate advisories recorded then are dev/build tooling (`jest`, `babel`, `@expo/fingerprint` →
  `minimatch`); `npm audit fix --force` would downgrade Expo to 52, so it is not run.
- **Home accessibility.** Empty state and getting-started guide are not shown together (the empty state
  already leads with the same first steps). `link()` cards carry an explicit `accessibilityLabel` and
  decorative icons are hidden. Screen/section titles are marked as headings so a screen reader can jump
  between them.
- **Scale check measures the median of three warm samples** against the same < 1 s budget, so an
  unrelated machine-wide stall does not fail a check that the operation itself is fast.
- **`android.package` is `com.wardrobeos.app`.** iOS `bundleIdentifier` matches. There is no `eas.json`:
  packages are built locally, as described in `BUILDING_ANDROID.md`.
- **`expo-file-system/legacy`** is imported deliberately; SDK 58 moved the API.
- **One editorial design system.** The look is cool neutrals with one violet accent, Fraunces
  headlines and soft corners. `src/theme` owns every colour, type size (with line height) and spacing step, plus the
  `numeric` tabular-numeral style for stats; `src/components/ui.tsx` owns every surface, rule, chip,
  field and button. Depth is a hairline border, never a shadow. Content inside a surface is divided by
  `Rule` (the `rule` token), not by nested cards. Controls sitting over a photo or the camera preview use
  the single `scrim` token, which stays dark in both themes so white glyphs remain legible. Screens add
  no raw colour, font size or border; a change to the look belongs in the tokens or the kit.
