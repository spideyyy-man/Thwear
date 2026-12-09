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
  remaining 22 moderate advisories are dev/build tooling (`jest`, `babel`, `@expo/fingerprint` →
  `minimatch`); `npm audit fix --force` would downgrade Expo to 52, so it is not run.
- **Home accessibility.** Empty state and getting-started guide are not shown together (the empty state
  already leads with the same first steps). `link()` cards carry an explicit `accessibilityLabel` and
  decorative icons are hidden. Screen/section titles are marked as headings so a screen reader can jump
  between them.
- **Scale check measures the median of three warm samples** against the same < 1 s budget, so an
  unrelated machine-wide stall does not fail a check that the operation itself is fast.
- **`android.package` is `com.wardrobeos.app`.** iOS `bundleIdentifier` matches. There is no `eas.json`
  yet, which is the real packaging gap.
- **`expo-file-system/legacy`** is imported deliberately; SDK 58 moved the API.
- **One editorial design system.** The look is a printed lookbook: warm paper, ink, serif headings and
  square edges. `src/theme` owns every colour, type size (with line height) and spacing step, plus the
  `numeric` tabular-numeral style for stats; `src/components/ui.tsx` owns every surface, rule, chip,
  field and button. Depth is a hairline border, never a shadow. Content inside a surface is divided by
  `Rule` (the `rule` token), not by nested cards. Controls sitting over a photo or the camera preview use
  the single `scrim` token, which stays dark in both themes so white glyphs remain legible. Screens add
  no raw colour, font size or border; a change to the look belongs in the tokens or the kit.
