# Testing and acceptance

## Automated checks (current)

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | clean (`tsc --noEmit`) |
| Data-layer and logic checks | `npm test` | **165** checks passed |
| Feature checks (planner, insights, backup, scale) | `npm test` | **40** checks passed |
| Screen tests (real SQLite) | `npm run test:screens` | **8** passed |
| Android bundle | `npx expo export --platform android` | succeeds (Metro `.hbc`) |

Scale (Node, not a phone): 1,500 garments, 400 outfits, 1,095 wear days. Warm median of three:
closet query 8 ms, outfit list 82 ms, insights 13 ms, bulk update 64 ms, backup 61 ms (budget < 1 s each).

## Editorial UI pass
The interface was rebuilt on one token set (`src/theme`) and one component kit (`src/components/ui.tsx`): warm paper and ink, serif headings, hairline rules, square edges, tabular numerals for every stat, and a single `scrim` token for controls over photos. Every screen and shared component was swept for raw colours, font sizes and ad-hoc borders. This is a source-level audit: typecheck, tests and the Android bundle all pass, but the visual result has not been seen on a device.

- [ ] Type scale, spacing rhythm and rules read as one system on Home, Closet, Insights and Profile
- [ ] Light and dark both keep text legible on the `card` surface; `faint` placeholders still readable
- [ ] Long garment names and long brand names truncate or wrap without breaking a row
- [ ] Tab bar labels and the accent underline render correctly at the largest system font
- [ ] Class, colour and garment pickers open, scroll and select in both themes
- [ ] Camera scrim keeps the close/flip controls visible against a bright scene

## Earlier evidence still on record
These ran earlier in the branch and have not been invalidated by the phases since:
- Dates in a second timezone (`TZ=Pacific/Auckland`): passed.
- Backup ZIP opened with Python `zipfile.testzip()`: no bad entries.
- Damaged backups (600 random truncations / bit flips): each rejected, or read back identical.
- Crafted photo path in a backup: rejected, nothing written.
- Browser smoke test at 390 px: screens rendered, main flows worked, no console errors.
- Browser at 1,000 garments: closet showed in about 2.5 s, only visible tiles rendered.

## New checks added this round
- `wear: a different outfit cannot overwrite a recorded day without consent`.
- `insights: cost per wear and unused value come straight from purchase prices`.
- `backup: purchase details survive a round trip into a fresh install` (and merge path).
- Closet filter checks for `material`/`season` alone, combined, and case-insensitive.
- `money: real dates pass, impossible ones fail`.

## Not verified (needs an Android device)
The browser cannot run photo files, camera, pickers or system dialogs.

- [ ] Import from gallery and camera; permission denial messages
- [ ] Add two garments from one photo; photo shows "2 garments"; deleting it is refused
- [ ] Replace, camera, crop and rotate a garment photo; old photo gone, imported original kept
- [ ] Crop a portrait camera photo: the result matches the unshaded area, right way up
- [ ] Enter purchase date and price; cost per wear and closet value show the expected figures
- [ ] Duplicate a garment: copy appears, one photo on disk, flags reset
- [ ] Profile: Light, Dark and System switch the colours, and survive an app restart
- [ ] Back with unsaved edits asks first; after saving it does not
- [ ] **Back up** to a folder; open the ZIP on a computer
- [ ] **Delete all data**, then **restore** that ZIP; photos, plans and purchase fields return
- [ ] **Add** a second backup: nothing already on the phone changes
- [ ] Restore a non-backup file: clear error, nothing changed
- [ ] Android back button in closet selection and camera
- [ ] Keyboard does not cover fields; large system font; TalkBack reaches headings and cards
- [ ] Plan across midnight; scroll a large closet
- [ ] Change a planned day's wear and confirm the conflict prompt appears
- [ ] No screen mentions detection or a model
- [ ] Icon on the home screen and splash screen, light and dark
- [ ] Back up **with a password**, then restore it; wrong password changes nothing; note how long it takes
- [ ] Delete a garment, tap **Undo**: photo and outfit links return
- [ ] Favourite, In laundry, collections, material/season filters, Save and add another

Back up nothing important on a first run until export and restore have passed on your phone.
