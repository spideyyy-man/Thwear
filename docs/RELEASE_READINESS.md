# Release readiness

**Verdict: not ready to release. Ready for device testing.**

Everything that can be built and checked without an Android phone is done. Camera, photo files,
pickers, system dialogs, theme switching and TalkBack have never run.

## Evidence

| Check | Result |
|---|---|
| Typecheck | clean |
| Tests | 138 + 37 data checks and 7 screen tests passed (baseline 132) |
| Android bundle | builds |
| Damaged backups (600 random truncations and bit flips) | each rejected, or read back identical |
| Crafted photo path in a backup | rejected, nothing written |
| Browser, 390 px | screens render, main flows work, no console errors |
| Browser, 1,000 garments | closet showed in about 2.5 s, only visible tiles rendered |
| Text colour contrast | changed colours are 4.5:1 or better |

## Defects found by adversarial testing, now fixed
- Two writes at once (fast taps) failed, and on the device could roll back the first one.
- The crop preview distorted the photo.
- Leaving with an unsaved outfit edit or unimported photos lost them without asking.
- A restore killed part-way left an unused folder; it is now removed at the next start.
- Light-theme accent, success and warning text, and dark-theme danger, were below 4.5:1.
- "Worn today" could silently replace that day's record.

## Blockers before release
1. Run the device checklist in `TESTING_AND_ACCEPTANCE.md`, backup and restore first.
2. Commit the work and merge PR #2 first (the branch is stacked on it).
3. A signed release build has not been made or tried.

## Known limitations
- Backups are encrypted only if a password is set; no ZIP64 (4 GB, 65,535 files).
- Password key derivation and encryption run in JavaScript; speed on a phone is unmeasured.
- Undo covers deleting garments and outfits, for 8 seconds.
- One database connection: a write made while a transaction is open joins it. Screens block actions
  while busy, but nothing enforces this across screens.
- Bulk brand and material are free text, so spellings can split filters.
- `npm audit` reports 7 advisories (1 critical) that have not been assessed.
