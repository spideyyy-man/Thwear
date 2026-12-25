# Working on thwear

## Before you push
```bash
npm run typecheck
npm test              # data and logic checks against real SQLite
npm run test:screens  # screens against real SQLite
```
After changing a dependency or `docs/PRIVACY.md`, run `node scripts/make-about.js`. After changing the icon or the
accent colour, run `node scripts/recolour-brand.js`.

## Where a change goes
| Change | Place |
|---|---|
| Query or business rule | `src/features/<name>/` — no React imports, so `test/checks/<area>.check.ts` can call it |
| Screen | `app/` (the file path is the route); give it a title in `app/_layout.tsx` |
| Shared control | `src/components/` — check `ui.tsx` and `screen-helpers.tsx` first |
| Colour, type, spacing | `src/theme/index.ts` — no literal values in screens |
| New garment class in 3D | `src/features/studio/models.ts` |
| New body model | `BODY_MODELS` in the same file |

## Rules that protect user data
- Never edit a shipped migration; add a new one.
- A new table or column must be added to backup and restore (`BACKUP_TABLES` and `SINCE` in `src/features/backup/backup.ts`), and old backups must still restore.
- A new file-path column must be added to `src/features/backup/paths.ts`, to `PATH_COLUMNS` and `referencedPaths` in `backup.ts`, and to `PHOTO_COLUMNS` in `src/features/ingestion/unusedPhotos.ts`.
- A new place where photo copies are written must be emptied by `ImageService.deleteAll`.
- Delete a photo file only after the database no longer points to it.
- Destructive actions ask first or offer Undo.

## Screen conventions
- Load with `useLoad` and show `LoadingView` and `LoadError`; do not show an empty state while loading.
- Run writes through `useAction` so a double tap cannot repeat them.
- Guard unsaved edits with `useUnsavedGuard`.
- Touch targets at least 44dp, every control with a name a screen reader can say, inputs inside `Field`.
