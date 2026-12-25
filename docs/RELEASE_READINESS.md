# Release readiness

**Verdict: not ready to release. Ready for device testing.**

Nothing has been run on a phone. Camera, photo files, pickers, system dialogs, theme switching,
3D try-on, picture sharing and TalkBack are checked only by code, tests or a browser preview.

## Blockers before release (2026-12-24)

1. **The published 1.0.0 APK is signed with the public Android debug key.** Signing support is in place
   (`BUILDING_ANDROID.md`); the key's passwords must be added locally and a new APK built and released.
   Every later APK, up to 1.4.1, is debug-signed too.
2. Run the device checklist in `TESTING_AND_ACCEPTANCE.md`, backup and restore first. Nothing here has
   been verified on a phone, including gallery import. Gallery import asks for no storage permission. On Android 9 and
   older, the system camera asks for one.
3. For Google Play: build an AAB, publish `PRIVACY.md` at a public URL with a contact address.

## Changed in 1.4.1 (schema v15)

- Leftover sample days can no longer block real days when a backup is added.
- Undo for bulk brand, material and season, for packing ticks, and for marking laundry clean.
- "Not worn" or replacing today's record takes the clothes back out of the wash.
- Photos taken just before Android closed the app are offered on Home. An interrupted "Delete all data" finishes
  at the next start.
- Transparent pictures keep their transparency. A failed copy leaves no partial file.
- Selected chips show a tick, buttons wrap on small screens, and dates outside this year show the year.

## Changed in 1.4.0 (schema v15)

- Outfit suggestions with garment pairs you never want together.
- **Share picture** sends an outfit as one image.
- A sample wardrobe that can be added and removed.
- A privacy and licences screen. "Delete all data" also empties the camera, picker, editor and image-loader
  copies in the app cache.
- Violet accent, Fraunces headlines, new icon and splash colours.
- The build settings leave out expo-camera's barcode and document scanners.

Backups made by 1.4.0 (schema 15) cannot be restored by 1.3.0 or older.

## Changed in 1.1.0

- Release signing plugin; microphone, overlay and media-library permissions removed.
- Fixed `Â·` showing instead of a separator on Home and Packing.
- New garment: save buttons pinned to the bottom; the last currency is remembered.
- Dates are typed on a number pad with dashes inserted.
- Readable category names, higher-contrast tab labels, Home actions moved up.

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
- Undo covers deletes and some single changes, such as photo swaps, repairs and blocked pairs, for at least
  8 seconds.
- CSV export is checked at the logic and screen level; the Android folder picker and the written file
  opening in a spreadsheet have not been tried on a device.
- An outfit can be shared as text or as one picture. Picture sharing is untested on a phone.
- Some packages ship no licence text (Glide, Fresco, Yoga, libavif, Brotli and a few npm packages). The
  licences screen names their declared licence and links to the source; the C++ libraries inside React
  Native are not listed separately.
- There is no true home-screen widget. The trip reminder is an on-screen Home row, not a push
  notification or a widget; neither is implemented.
- One database connection: a write made while a transaction is open joins it. Screens block actions
  while busy, but nothing enforces this across screens.
- Bulk brand and material are free text, so spellings can split filters.
- When last recorded, `npm audit` reported 22 moderate advisories, all dev/build tooling (`jest`, `babel`,
  `@expo/fingerprint` → `minimatch`). `npm audit fix --force` would downgrade Expo to 52, so it is not
  applied. The two high advisories were removed with the unused `query-string` dependency.
