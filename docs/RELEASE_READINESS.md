# Release readiness

**Verdict: not ready to release. Ready for device testing.**

Everything that can be built and checked without an Android phone is done. Camera, photo files,
pickers, system dialogs, theme switching and TalkBack have never run on a device.

## Evidence

| Check | Result |
|---|---|
| Typecheck | clean |
| Tests | 270 data checks, 40 feature checks, 21 screen tests passed |
| Android bundle | `npx expo export --platform android` succeeds |
| Damaged backups (600 random truncations/bit flips) | each rejected, or read back identical |
| Crafted photo path in a backup | rejected, nothing written |
| Merge restore | device wins; nothing already present changes |
| Purchase fields | survive export, restore and merge |
| Browser, 390 px | screens render, main flows work, no console errors |
| Browser, 1,000 garments | closet showed in about 2.5 s, only visible tiles rendered |
| Text colour contrast | changed colours are 4.5:1 or better |
| Scale, 1,500 garments | warm median: closet 8 ms, outfits 82 ms, insights 13 ms, bulk 64 ms, backup 61 ms |
| Editorial UI pass | every screen and shared component rebuilt on one token set; source-level only, not seen on a device |

## What changed this round
- Detection architecture removed; import is manual-first with no model or placeholder result.
- Migration v9 adds purchase date/price/currency; cost per wear and currency-separated spend in insights.
- Closet filters gained material and season.
- Wear records are protected by `WearConflictError`; nothing is auto-marked worn.
- A "finish your import" queue adds garments to photos that were imported without one.
- Garment details show wear count, last worn and cost per wear.
- A wear can be logged from individual clothes without saving an outfit first.
- The closet can filter to never-worn or not-worn-in-6-months garments and sort by least worn or cost per wear.
- Outfits can carry a photo, and archiving replaces deleting so an outfit keeps its photo, plans and wear history.
- A garment shows how many days it has been in the wash, on its screen and in the closet.
- Search from Home finds garments and outfits in one place, reusing the existing queries.
- Wear history browses every recorded day in pages, with the clothes worn and a jump into Plan.
- Packing lists: name a trip, add clothes from the closet, tick them off with a progress bar; a garment
  can be on several lists, deleting a list keeps the clothes and can be undone, and lists travel in backup.
- Export the closet or the wear log as a CSV spreadsheet to a folder the user picks; records only, no
  photos, with an Excel-safe UTF-8 BOM and correct quoting for commas, quotes and line breaks.
- Share an outfit as plain text through the system share sheet (`Share.share`, built in); the photo is
  never attached, so nothing leaves the phone by itself.
- Home offers **Pack for <trip>** with how soon it starts and how much is packed, for a trip two weeks
  out or under way, and hides it once everything is packed or the trip ends.
- Backup gained merge restore and collision-safe folder stamps.
- Home no longer double-promotes onboarding; accessibility labels and headings added.
- Unused `query-string` removed, eliminating both high advisories.
- Interface rebuilt as one editorial system: warm paper, serif headings, hairline rules, tabular
  numerals, focused inputs, and a single `scrim` for controls over photos. All screens restyled.

## Defects found by adversarial testing, now fixed
- Two writes at once (fast taps) failed, and on the device could roll back the first one.
- The crop preview distorted the photo.
- Leaving with an unsaved outfit edit or unimported photos lost them without asking.
- A restore killed part-way left an unused folder; it is now removed at the next start.
- Light-theme accent, success and warning text, and dark-theme danger, were below 4.5:1.
- "Worn today" could silently replace that day's record (now a conflict unless explicit `replace`).

## Blockers before release
1. Run the device checklist in `TESTING_AND_ACCEPTANCE.md`, backup and restore first, and confirm the
   editorial UI reads correctly in light and dark.
2. No `eas.json` / build setup, and no signed release build has been made or tried.
3. Phases 0–10 are committed as `db2c8b7`; the feature work since (import queue, wear stats, ad-hoc
   wear, closet wear filters, outfit photo/archive, laundry dates, global search, wear-history browse,
   packing lists, CSV export, text share, trip reminder) is uncommitted on `feature/manual-first`. Nothing has been pushed or merged.

## Known limitations
- Backups are encrypted only if a password is set; no ZIP64 (4 GB, 65,535 files).
- Password key derivation and encryption run in JavaScript; speed on a phone is unmeasured.
- Undo covers deleting garments, outfits and packing lists, for 8 seconds.
- CSV export is checked at the logic and screen level; the Android folder picker and the written file
  opening in a spreadsheet have not been tried on a device.
- Sharing is text only by design; attaching the outfit photo needs a native module and a build.
- There is no true home-screen widget. The trip reminder is an on-screen Home row, not a push
  notification or a widget; both need a native module, a permission and an installable build.
- One database connection: a write made while a transaction is open joins it. Screens block actions
  while busy, but nothing enforces this across screens.
- Bulk brand and material are free text, so spellings can split filters.
- `npm audit` reports 22 moderate advisories, all dev/build tooling (`jest`, `babel`,
  `@expo/fingerprint` → `minimatch`). `npm audit fix --force` would downgrade Expo to 52, so it is not
  applied. The two high advisories were removed with the unused `query-string` dependency.
