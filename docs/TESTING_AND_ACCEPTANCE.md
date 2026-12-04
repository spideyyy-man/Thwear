# Testing and acceptance

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` | clean |
| Data and logic tests | `npm test` | 138 + 37 passed (baseline 132) |
| Screen tests (real database) | `npm run test:screens` | 7 passed |
| Dates in a second timezone | `TZ=Pacific/Auckland` | passed |
| Backup opens in another tool | Python `zipfile.testzip()` | no bad entries |
| Android bundle | `npx expo export --platform android` | succeeds |
| Browser smoke test | temporary web config, 390 px, then removed | 12 screens rendered, no console errors; plan, wear, note, reorder, duplicate, brand edit, bulk, search verified |

Scale (Node, not a phone): 1,500 garments, 400 outfits, 1,095 wear days. Slowest query 68 ms.

## Not verified (needs an Android device)
The browser cannot run photo files, camera, pickers or system dialogs.

- [ ] Import from gallery and camera; permission denial messages
- [ ] Add two garments from one photo; photo shows "2 garments"; deleting it is refused
- [ ] Replace, camera, crop and rotate a garment photo; old photo gone, imported original kept
- [ ] Crop a portrait camera photo: the result matches the unshaded area, right way up
- [ ] Profile: Light, Dark and System switch the colours, and survive an app restart
- [ ] Back with unsaved edits asks first; after saving it does not
- [ ] **Back up** to a folder; open the ZIP on a computer
- [ ] **Delete all data**, then **restore** that ZIP; photos and plans return
- [ ] Restore a non-backup file: clear error, nothing changed
- [ ] Android back button in closet selection and camera
- [ ] Keyboard does not cover fields; large system font; TalkBack
- [ ] Plan across midnight; scroll a large closet
- [ ] No screen mentions detection or a model
- [ ] Icon on the home screen and splash screen, light and dark
- [ ] Back up **with a password**, then restore it; wrong password changes nothing; note how long it takes
- [ ] Restore with **Add**: nothing already on the phone changes
- [ ] Delete a garment, tap **Undo**: photo and outfit links return
- [ ] Closet with many photos scrolls smoothly; thumbnails appear
- [ ] Favourite, In laundry, collections, Save and add another

Back up nothing important on a first run until export and restore have passed on your phone.
