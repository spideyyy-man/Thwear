# Release readiness

**Verdict: not ready to release. Ready for device testing.**

Everything that can be built and checked without an Android phone is done. Camera, photo files,
pickers, system dialogs, theme switching and TalkBack have never run on a device.

## Evidence

| Check | Result |
|---|---|
| Typecheck | clean |
| Tests | 165 data checks, 40 feature checks, 8 screen tests passed |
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
3. The work is uncommitted on `feature/manual-first`; it has not been committed, pushed or merged.

## Known limitations
- Backups are encrypted only if a password is set; no ZIP64 (4 GB, 65,535 files).
- Password key derivation and encryption run in JavaScript; speed on a phone is unmeasured.
- Undo covers deleting garments and outfits, for 8 seconds.
- One database connection: a write made while a transaction is open joins it. Screens block actions
  while busy, but nothing enforces this across screens.
- Bulk brand and material are free text, so spellings can split filters.
- `npm audit` reports 22 moderate advisories, all dev/build tooling (`jest`, `babel`,
  `@expo/fingerprint` → `minimatch`). `npm audit fix --force` would downgrade Expo to 52, so it is not
  applied. The two high advisories were removed with the unused `query-string` dependency.
