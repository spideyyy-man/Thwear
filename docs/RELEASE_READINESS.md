# Release readiness

**Verdict: not ready to release. Ready for device testing.**

Everything that can be built and checked without an Android phone is done. Camera, photo files,
pickers, system dialogs, theme switching and TalkBack have never run on a device.

## Blockers before release (2026-12-24)

1. **The published 1.0.0 APK is signed with the public Android debug key.** Signing support is in place
   (`BUILDING_ANDROID.md`); the key's passwords must be added locally and a new APK built and released.
2. Run the device checklist in `TESTING_AND_ACCEPTANCE.md`, backup and restore first. Nothing here has
   been verified on a phone, including gallery import now that no storage permission is requested.
3. For Google Play: build an AAB, publish `PRIVACY.md` at a public URL with a contact address.

## Changed in 1.1.0

- Release signing plugin; microphone, overlay and media-library permissions removed.
- Fixed `Â·` showing instead of a separator on Home and Packing.
- New garment: save buttons pinned to the bottom; the last currency is remembered.
- Dates are typed on a number pad with dashes inserted.
- Readable category names, higher-contrast tab labels, Home actions moved up.

Automated: typecheck clean, 270 data checks, 42 feature checks, 21 screen tests.

## Also in 1.1.0: 25 functional additions (schema v14)
Sizes (with a closet filter), patterns, care notes and where bought; retiring sold, donated or discarded
clothes without losing history; wishlist with "I bought it"; "you already own similar"; outfit shuffle;
declutter review; "Wore it today"; rediscover card; more closet sorts and a denser grid; 90-day use,
streak, monthly days, spend by year, brands and a shareable summary; laundry screen and optional
auto-laundry; copy last week and clear week; pack an outfit; duplicate a packing list.

Backups made by this version cannot be restored by 1.0.0. None of these screens has been tried on a phone.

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
