# Backup format 1

One ZIP file, `wardrobe-backup-<UTC timestamp>.zip`. Entries are stored (not compressed). With a
password the same bytes are encrypted and the name ends `.zip.enc` (see below).

| Entry | Content |
|---|---|
| `assets/<n>.<ext>` | Photos, numbered |
| `data.json` | `{ "<table>": [rows] }` for every user table |
| `manifest.json` | Described below |

Tables, in insert order: `ingestion_records`, `garments`, `garment_attributes`, `image_metadata`,
`outfits`, `outfit_garments`, `outfit_plans`, `wear_log`, `wear_log_garments`, `collections`,
`collection_outfits` (both since schema 8; older backups lack them), `packing_lists`, `packing_list_items` (both
since schema 13), `wishlist` (since schema 14), `blocked_pairs` (since schema 15), `preferences` (without
`wipe_pending` and `pending_shots`, which are about files on one phone).
Taxonomy tables are seeded by the app and are not included. There are no credentials in the app.

Photo path columns hold the asset name (`assets/3.jpg`), or `missing/<n>` for a photo that was already
gone from the device at export time.

`manifest.json`: `app` (`"wardrobe-os"`), `format` (1), `appVersion`, `exportedAt` (ISO 8601),
`schemaVersion` (database version), `counts` (rows per table), `assets` (`name`, `size`),
`missingAssets`.

## Restore

1. Validate first, changing nothing: archive structure, `app`, `format`, `schemaVersion` not newer than
   the app, a readable `exportedAt`, row counts, scalar values only, a text `id` in every table that has one, every referenced photo present with a matching CRC-32.
2. Show the contents and let the user choose **Add** or **Replace** (Replace asks again).
3. Write photos to a new `wardrobe/restored-<time>/` folder.
4. Swap the database contents in one transaction.
5. On any failure, roll back and delete the new folder. Delete old photos only after commit.

## Add (merge)

Records already on the device are never changed. A backup record is skipped when the device has the
same id, the same photo (content hash), a plan or wear record on the same day, the same collection
name or the same preference key. Child records follow their parent: nothing is attached to an outfit
or garment the device already had. A blocked pair is added only when at least one of its garments is new.

## Encryption

`"WOSENC01"` (8) · log2(N) (1) · salt (16) · nonce prefix (16) · chunks.

Key: scrypt(password NFKC, salt, N=2^15, r=8, p=1, 32 bytes). Each chunk is up to 1 MB of the ZIP,
sealed with XChaCha20-Poly1305 (16-byte tag). Nonce = prefix (16) + chunk number (uint32 LE) + zeros.
Associated data = header + one byte, 1 on the last chunk, so cutting or reordering is detected.
A forgotten password cannot be recovered.

A backup from an older schema restores; columns it lacks take their defaults.

Limits: 65,535 files and 4 GB (no ZIP64).
