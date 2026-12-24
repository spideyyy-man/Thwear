# Testing and acceptance

## Automated checks (current)

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | clean (`tsc --noEmit`) |
| Data-layer and logic checks | `npm test` | **270** checks passed |
| Feature checks (planner, insights, backup, scale) | `npm test` | **40** checks passed |
| Screen tests (real SQLite) | `npm run test:screens` | **21** passed |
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
- Six `stats:` checks for wear count, last-worn date, cost per wear (division, rounding, unpriced/unworn).
- Thirteen `adhoc:` checks: no outfit id, derived name, history visibility, repeat no-op, conflict refusal leaving the day intact, replacement, multi-garment naming, and rejected empty/missing-garment writes.
- Nine `wear-filter`/`wear-sort` checks: never-worn only, older-plus-never-worn, boundary day counts as worn, combination with a category filter, least-worn ascending, and cost-per-wear worst-first with unpriced/unworn last.
- Four `months-ago` checks: day preserved, month-end clamp, leap February, and a six-month crossing.
- Thirteen `outfit photo:`/`outfit archive:`/`outfit delete:` checks: photo stored and read back, replaced and cleared files reported, a shared file kept until the last reference, archived outfits hidden from the list and count but kept with their photo and wear history, the archived-only list, restore, and permanent delete reporting the unshared photo.
- Nine `laundry:`/`laundry age:` checks: a fresh garment has no date, entering stamps it, the first stamp survives a second entry, available and `update(in_laundry: 0)` clear it, `update(in_laundry: 1)` stamps it, and age is null for unknown/invalid, 0 same-day, and 2 across a daylight-saving change.
- Screen test: individual clothes are logged from the planner without a saved outfit.
- Screen test: the closet filters to never-worn and long-unworn garments.
- Screen tests: archiving hides an outfit until the **Archived** chip is pressed, and an archived outfit badges itself and restores from its screen.
- Screen test: a garment put in the wash three days ago reads "Since … · 3 days" on its screen and "In laundry · 3d" in the closet.
- Screen test: one search finds a garment by name and an outfit by its notes, narrows to each, opens the outfit, and reports "Nothing matches" for a miss.
- Six `history page:` checks: newest first, clothes and note carried with each day, older days on the next page, empty past the end, and a replaced day reporting every garment.
- Screen test: wear history lists two days newest first with a note and an ad-hoc marker, reports that the log is complete, and opens a day in Plan.
- Twenty-one `packing:`/`packing dates:`/`packing progress:` checks: trimmed fields, undated lists, newest first, a trip cannot end before it starts, an empty name is refused and changes nothing, add dedupes and refuses an unknown garment, items ordered by category then name, tick/untick counts, tick-all, removing a garment off a list, one garment on several lists, cascade when a garment is deleted, list delete removing its items but keeping the clothes, date-range display and inclusive day counts across a daylight-saving change, and the progress wording.
- The backup merge check now asserts a trip list and its tick come across and that a repeat merge adds none; the undo check now restores a deleted packing list and a deleted garment's list membership.
- Screen tests: the packing index shows dates and `1 of 2 packed` and opens the list; a list takes a garment through the picker, ticks it, and is deleted and restored with undo.
- Fifteen `csv:`/`export garments:`/`export wear log:` checks: quoting of commas, quotes, newlines, empty cells and padded values; CRLF records with a trailing newline; non-ASCII passthrough; the documented column order; label, category and brand/material/season; purchase date, price, currency and wear count; yes/no flags; decimal price and cost per wear; a comma-and-quote name surviving the round trip; a newline in a note; the wear log newest first with clothes in one cell; and a header-only document for an empty closet or log.
- Screen test: Profile shows both export buttons, reports the saved file and row count, and shows "Nothing to export yet" when there is nothing to write (the device file layer is stubbed).
- Nine `trip reminder:`/`share:` checks: relative day copy (Today/Tomorrow/In N days/Started …); undated and far-off trips stay quiet; the nearest unpacked trip wins with its progress; a fully packed or finished trip stays quiet; a trip under way outranks a future one; an undated-end trip lives for one window; the exact share text; an outfit with no occasion or clothes; a colour-derived label not repeating its colour.
- Screen tests: Home offers a trip five days out (`Pack for Lisbon` / `In 5 days · 1 of 2 packed`) while a far and a past trip stay hidden; an outfit's **Share outfit** calls `Share.share` with the exact text and `dialogTitle`.

## Not verified (needs an Android device)
The browser cannot run photo files, camera, pickers or system dialogs.

- [ ] Import from gallery and camera; permission denial messages
- [ ] Add two garments from one photo; photo shows "2 garments"; deleting it is refused
- [ ] Replace, camera, crop and rotate a garment photo; old photo gone, imported original kept
- [ ] Crop a portrait camera photo: the result matches the unshaded area, right way up
- [ ] Add a photo to an outfit from library and camera; replace it, then remove it; old files are gone
- [ ] Duplicate an outfit with a photo: one file on disk, both outfits show it
- [ ] Archive an outfit: it leaves the list, **Show → Archived** finds it, its history and photo are intact; restore puts it back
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
- [ ] Search from Home: type part of a garment name, a colour, a brand and an outfit's notes; results appear without lag on a big wardrobe and each row opens the right screen
- [ ] Wear history from Home: days group by month newest first, thumbnails and notes show, **Load older days** pages a long log, and tapping a day opens it in Plan
- [ ] Log individual clothes without an outfit: the day and history read e.g. "Oxford shirt + 1 more"
- [ ] Packing from Home: make a list with dates, add clothes through the picker, tick them one at a time and with **Tick all**, and watch the progress bar and `N/M` count
- [ ] Delete a packing list, tap **Undo**: the list returns with its clothes and ticks; the clothes never left the closet
- [ ] Put a garment on two lists, then delete it from the closet: it leaves both lists
- [ ] Back up after using packing lists, then restore: the lists, their clothes and ticks return
- [ ] Profile → **Export garments (CSV)**: the Android folder picker opens, the file lands in the chosen folder, and it opens in a spreadsheet with one row per garment
- [ ] Export the wear log: the newest day is first and each day's clothes sit in one cell
- [ ] Cancel the folder picker: nothing is written and no error appears
- [ ] Export on an empty app: "Nothing to export yet" appears and no file is created
- [ ] Open an outfit and tap **Share outfit**: the system share sheet opens with the text (name, occasion, clothes) and nothing is sent on its own; no photo is attached
- [ ] Give a packing list a start date a few days out and leave it partly unpacked: Home shows **Pack for <trip>** with `In N days · X of Y packed`; tick everything or let the trip end and the row goes
- [ ] A name or note with an accent (e.g. "Café") opens correctly in Excel instead of mojibake
- [ ] Closet: "Never worn" and "Not worn in 6 months" return the right garments; "Least worn" and "Cost per wear" reorder the grid
- [ ] Put a garment in laundry: its screen shows "Since … · 0 days"; leave it overnight and the count reads 1; mark it available and the row disappears
- [ ] Change a planned day's wear and confirm the conflict prompt appears
- [ ] No screen mentions detection or a model
- [ ] 3D try-on draws in the installed release build (packaged in the 1.2.0 APK, never run); drag rotates; each body can be chosen
- [ ] 3D try-on shows a real garment photo, with a plain background cut away
- [ ] TalkBack reads the new field names, checkbox states and the Undo announcement
- [ ] Icon on the home screen and splash screen, light and dark
- [ ] Back up **with a password**, then restore it; wrong password changes nothing; note how long it takes
- [ ] Delete a garment, tap **Undo**: photo and outfit links return
- [ ] Favourite, In laundry, collections, material/season filters, Save and add another

Back up nothing important on a first run until export and restore have passed on your phone.

## Blocked (needs a native build)
A true home-screen widget and sharing an outfit as an image (photo attachment) both require a native
module or a config plugin plus an installable build. This workspace has no `eas.json` and no signed
build has ever been produced, so neither is implemented or faked. What ships instead is the on-screen
**Pack for <trip>** row on Home and a text-only **Share outfit** using React Native's built-in
`Share.share`. These two items are tracked as blocked, not as pending work.
