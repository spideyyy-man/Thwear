# Engineering decisions

- **Detection stays in the data layer.** `src/detection`, the `detection_*` columns and `redetect()` are
  kept so no data is lost. No screen mentions them.
- **One photo, many garments** through `garments.ingestion_id`. A photo with garments cannot be deleted.
- **Photo ownership.** A garment owns its file if added by hand or if its photo was replaced (`bytes`
  set). Imported originals are never deleted by garment actions. Rotate writes a new file.
- **Schema version is written inside the migration transaction**; `duplicate column name` is skipped to
  repair databases left half-upgraded by older builds.
- **Planned and worn are separate tables**, one of each per local day (`YYYY-MM-DD`). The wear log
  snapshots garments and the outfit name. Nothing is marked worn automatically.
- **Paths stay absolute in the database** and are re-pointed at startup if the documents folder moves.
  Backups store relative asset names.
- **Own stored-only ZIP** (`features/backup/zip.ts`) instead of a dependency: random access, CRC check.
- **Restore replaces, never merges.** Merging invites silent duplicates and conflicts.
- **Insights is a screen, not a sixth tab**; reached from Home and Profile.
- **One new dependency:** `expo-image-manipulator`, for rotation.
- **Transactions are queued** (`src/db/serialize.ts`). Never open one inside another: it would wait forever.
- **Crop is edge-by-edge buttons,** not drag handles: no new dependency and usable with a screen reader.
- **Backup encryption** uses `@noble/hashes` (scrypt) and `@noble/ciphers` (XChaCha20-Poly1305); no
  home-made primitives. Chunked, so large archives are never held whole.
- **Merge restore: the device wins** every conflict, so it can never change what the user has.
- **Undo is snapshot and re-insert,** not soft delete: no query anywhere has to hide deleted rows.
  Photo files are removed when the 8-second chance ends.
- **Laundry is a reason for being unavailable:** `available` stays the one availability flag.
- **Thumbnails live in the cache folder,** made on first view: no migration, never backed up.
- **Lists load all rows** into virtualised lists; 1,500 garments queries in milliseconds under Node.
