import type { SQLiteDB } from '../../db/port';
import { likeTerm } from '../../db/like';
import { newId } from '../../services/ids';
import type { Garment, GarmentQuery, GarmentUpdate, MacroCount, NewGarment, RetireReason } from './types';

/**
 * Structured attribute keys stored in garment_attributes. `season` is no longer collected in the UI but
 * stays readable so existing data survives and the field can return without a migration.
 */
export const GARMENT_ATTRIBUTE_KEYS = ['brand', 'material', 'season', 'size', 'store', 'care', 'pattern', 'kept_at', 'repair', 'repair_since'] as const;
export type GarmentAttributeKey = (typeof GARMENT_ATTRIBUTE_KEYS)[number];
export type GarmentAttributes = Partial<Record<GarmentAttributeKey, string>>;

export class GarmentRepository {
  constructor(private readonly db: SQLiteDB) {}

  async create(g: NewGarment): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO garments
         (id, class_id, name, color, notes, image_path, ingestion_id, bytes, available,
          purchase_date, purchase_price_cents, purchase_currency, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        g.id, g.class_id ?? null, g.name?.trim() ?? '', g.color ?? null, g.notes ?? null,
        g.image_path ?? null, g.ingestion_id ?? null, g.bytes ?? null, g.available ?? 1,
        g.purchase_date ?? null, g.purchase_price_cents ?? null, g.purchase_currency ?? null,
        g.created_at, g.updated_at,
      ],
    );
  }

  /** Create a garment and its structured attributes (brand/material/season) atomically. */
  async createWithAttributes(g: NewGarment, attrs: GarmentAttributes): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      await this.create(g);
      await this.writeAttributes(g.id, attrs);
    });
  }

  /** All structured attributes for a garment, as a key→value map (blank values are omitted). */
  async getAttributes(garmentId: string): Promise<GarmentAttributes> {
    const rows = await this.db.getAllAsync<{ key: string; value: string | null }>(
      'SELECT key, value FROM garment_attributes WHERE garment_id = ?',
      [garmentId],
    );
    const out: GarmentAttributes = {};
    for (const r of rows) {
      if (r.value != null && r.value !== '' && (GARMENT_ATTRIBUTE_KEYS as readonly string[]).includes(r.key)) {
        out[r.key as GarmentAttributeKey] = r.value;
      }
    }
    return out;
  }

  /** Replace the given attribute keys (a blank value clears that key). Atomic. */
  async setAttributes(garmentId: string, attrs: GarmentAttributes, updatedAt?: string): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      await this.writeAttributes(garmentId, attrs);
      if (updatedAt) await this.db.runAsync('UPDATE garments SET updated_at = ? WHERE id = ?', [updatedAt, garmentId]);
    });
  }

  /** Put a piece on the mending list, or take it off with null. `since` is an ISO timestamp. */
  async setRepair(id: string, repair: { note: string; since: string } | null, updatedAt: string): Promise<void> {
    // The note is what marks the piece, so it is never left blank.
    await this.setAttributes(id, { repair: repair ? repair.note.trim() || 'Needs repair' : '', repair_since: repair?.since ?? '' }, updatedAt);
  }

  /** Owned garments waiting for a repair, longest wait first. */
  async mending(): Promise<(Garment & { repair: string; repair_since: string | null })[]> {
    return this.db.getAllAsync(
      `SELECT g.*, r.value AS repair, s.value AS repair_since FROM garments g
         JOIN garment_attributes r ON r.garment_id = g.id AND r.key = 'repair'
         LEFT JOIN garment_attributes s ON s.garment_id = g.id AND s.key = 'repair_since'
        WHERE g.retired_at IS NULL
        ORDER BY s.value IS NULL, s.value, g.id`,
    );
  }

  /** Upsert-by-key, deleting any key whose value is blank. Call inside a transaction. */
  private async writeAttributes(garmentId: string, attrs: GarmentAttributes): Promise<void> {
    for (const key of Object.keys(attrs) as GarmentAttributeKey[]) {
      await this.db.runAsync('DELETE FROM garment_attributes WHERE garment_id = ? AND key = ?', [garmentId, key]);
      const value = (attrs[key] ?? '').trim();
      if (value) {
        await this.db.runAsync(
          'INSERT INTO garment_attributes (id, garment_id, key, value) VALUES (?, ?, ?, ?)',
          [newId(), garmentId, key, value],
        );
      }
    }
  }

  async getById(id: string): Promise<Garment | null> {
    return this.db.getFirstAsync<Garment>('SELECT * FROM garments WHERE id = ?', [id]);
  }

  /** Garments created from one imported photo, oldest first. */
  async listByIngestion(ingestionId: string): Promise<Garment[]> {
    return this.db.getAllAsync<Garment>(
      'SELECT * FROM garments WHERE ingestion_id = ? ORDER BY created_at, id',
      [ingestionId],
    );
  }

  async list(limit = 500, offset = 0): Promise<Garment[]> {
    return this.db.getAllAsync<Garment>(
      'SELECT * FROM garments WHERE retired_at IS NULL ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?',
      [limit, offset],
    );
  }

  async listByMacro(macroId: number): Promise<Garment[]> {
    return this.db.getAllAsync<Garment>(
      `SELECT g.* FROM garments g
         JOIN garment_classes c ON c.id = g.class_id
        WHERE c.macro_category_id = ? AND g.retired_at IS NULL
        ORDER BY g.created_at DESC`,
      [macroId],
    );
  }

  async search(query: string): Promise<Garment[]> {
    const like = likeTerm(query.trim());
    return this.db.getAllAsync<Garment>(
      `SELECT g.* FROM garments g
         LEFT JOIN garment_classes c ON c.id = g.class_id
        WHERE g.retired_at IS NULL AND (g.name LIKE ? ESCAPE '\\' OR g.color LIKE ? ESCAPE '\\' OR REPLACE(c.name, '_', ' ') LIKE ? ESCAPE '\\')
        ORDER BY g.created_at DESC`,
      [like, like, like],
    );
  }

  /**
   * The Closet's one browse query: text search (name / colour / class), category filter and an
   * availability filter all COMBINE (unlike the older mutually-exclusive search vs. listByMacro), with
   * a chosen sort order — all pushed into SQL with LIMIT/OFFSET so it stays fast at thousands of rows.
   */
  async query(q: GarmentQuery = {}): Promise<Garment[]> {
    const where: string[] = [q.retired ? 'g.retired_at IS NOT NULL' : 'g.retired_at IS NULL'];
    const params: (string | number | null)[] = [];
    const search = q.search?.trim();
    if (search) {
      const like = likeTerm(search);
      where.push(
        "(g.name LIKE ? ESCAPE '\\' OR g.color LIKE ? ESCAPE '\\' OR REPLACE(c.name, '_', ' ') LIKE ? ESCAPE '\\' OR EXISTS " +
          "(SELECT 1 FROM garment_attributes a WHERE a.garment_id = g.id AND a.key IN ('brand', 'pattern') AND a.value LIKE ? ESCAPE '\\'))",
      );
      params.push(like, like, like, like);
    }
    if (q.macroId != null) {
      where.push('c.macro_category_id = ?');
      params.push(q.macroId);
    }
    if (q.availableOnly) where.push('g.available = 1');
    if (q.favoritesOnly) where.push('g.favorite = 1');
    if (q.laundryOnly) where.push('g.in_laundry = 1');
    if (q.color) {
      where.push('LOWER(TRIM(g.color)) = LOWER(?)');
      params.push(q.color);
    }
    if (q.brand) {
      where.push("EXISTS (SELECT 1 FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'brand' AND LOWER(a.value) = LOWER(?))");
      params.push(q.brand);
    }
    if (q.material) {
      where.push("EXISTS (SELECT 1 FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'material' AND LOWER(a.value) = LOWER(?))");
      params.push(q.material);
    }
    if (q.season) {
      where.push("EXISTS (SELECT 1 FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'season' AND LOWER(a.value) = LOWER(?))");
      params.push(q.season);
    }
    if (q.size) {
      where.push("EXISTS (SELECT 1 FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'size' AND LOWER(a.value) = LOWER(?))");
      params.push(q.size);
    }
    // Wear-based filters and sorts need a per-garment wear count and newest wear day.
    const needsWear =
      q.neverWorn === true || !!q.notWornSince || q.sort === 'least-worn' || q.sort === 'most-worn' || q.sort === 'cost-per-wear';
    if (q.neverWorn) where.push('wr.garment_id IS NULL');
    if (q.notWornSince) {
      where.push('(wr.last_worn IS NULL OR wr.last_worn < ?)');
      params.push(q.notWornSince);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const wearJoin = needsWear
      ? `LEFT JOIN (
           SELECT wg.garment_id, COUNT(*) AS wears, MAX(w.date) AS last_worn
             FROM wear_log_garments wg
             JOIN wear_log w ON w.id = wg.wear_id
            GROUP BY wg.garment_id
         ) wr ON wr.garment_id = g.id`
      : '';
    const order =
      q.sort === 'oldest'
        ? 'g.created_at ASC, g.id ASC'
        : q.sort === 'most-worn'
          ? 'COALESCE(wr.wears, 0) DESC, g.created_at DESC'
          : q.sort === 'price'
            ? 'g.purchase_price_cents IS NULL, g.purchase_price_cents DESC, g.created_at DESC'
            : q.sort === 'name'
        ? "g.name = '' ASC, g.name COLLATE NOCASE ASC, g.created_at DESC" // unnamed garments last
        : q.sort === 'category'
          ? 'c.parent_category COLLATE NOCASE ASC, g.name COLLATE NOCASE ASC'
          : q.sort === 'least-worn'
            ? 'COALESCE(wr.wears, 0) ASC, g.created_at DESC, g.id DESC'
            : q.sort === 'cost-per-wear'
              ? // Worst value first; unpriced and unworn garments sort last, since they have no figure.
                'CASE WHEN g.purchase_price_cents IS NULL OR COALESCE(wr.wears, 0) < 1 THEN 1 ELSE 0 END ASC, ' +
                'CAST(g.purchase_price_cents AS REAL) / MAX(COALESCE(wr.wears, 0), 1) DESC, g.created_at DESC'
              : 'g.created_at DESC, g.id DESC';
    params.push(q.limit ?? 500, q.offset ?? 0);
    return this.db.getAllAsync<Garment>(
      `SELECT g.* FROM garments g
         LEFT JOIN garment_classes c ON c.id = g.class_id
         ${wearJoin}
         ${whereSql}
        ORDER BY ${order}
        LIMIT ? OFFSET ?`,
      params,
    );
  }

  async update(id: string, patch: GarmentUpdate, updatedAt: string): Promise<void> {
    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    const add = (col: string, val: string | number | null) => {
      sets.push(`${col} = ?`);
      params.push(val);
    };
    if (patch.class_id !== undefined) add('class_id', patch.class_id);
    if (patch.name !== undefined) add('name', patch.name);
    if (patch.color !== undefined) add('color', patch.color);
    if (patch.notes !== undefined) add('notes', patch.notes);
    if (patch.image_path !== undefined) add('image_path', patch.image_path);
    if (patch.available !== undefined) add('available', patch.available);
    if (patch.in_laundry !== undefined) {
      add('in_laundry', patch.in_laundry);
      // Going into the wash stamps the day once; coming out clears it.
      sets.push('laundry_since = CASE WHEN ? = 1 THEN COALESCE(laundry_since, ?) ELSE NULL END');
      params.push(patch.in_laundry, updatedAt);
    }
    if (patch.purchase_date !== undefined) add('purchase_date', patch.purchase_date);
    if (patch.purchase_price_cents !== undefined) add('purchase_price_cents', patch.purchase_price_cents);
    if (patch.purchase_currency !== undefined) add('purchase_currency', patch.purchase_currency);
    if (sets.length === 0) return;
    add('updated_at', updatedAt);
    params.push(id);
    await this.db.runAsync(`UPDATE garments SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  /**
   * Apply an edit (column patch + brand/material attributes) atomically. A no-op when nothing changed,
   * so saving an untouched form does not even bump updated_at.
   */
  async updateWithAttributes(id: string, patch: GarmentUpdate, attrs: GarmentAttributes, updatedAt: string): Promise<void> {
    if (Object.keys(patch).length === 0 && Object.keys(attrs).length === 0) return;
    await this.db.withTransactionAsync(async () => {
      await this.update(id, patch, updatedAt);
      await this.writeAttributes(id, attrs);
      await this.db.runAsync('UPDATE garments SET updated_at = ? WHERE id = ?', [updatedAt, id]);
    });
  }

  async setAvailable(id: string, available: boolean, updatedAt: string): Promise<void> {
    await this.db.runAsync('UPDATE garments SET available = ?, in_laundry = 0, laundry_since = NULL, updated_at = ? WHERE id = ?', [
      available ? 1 : 0,
      updatedAt,
      id,
    ]);
  }

  async setFavorite(id: string, favorite: boolean, updatedAt: string): Promise<void> {
    await this.db.runAsync('UPDATE garments SET favorite = ?, updated_at = ? WHERE id = ?', [favorite ? 1 : 0, updatedAt, id]);
  }

  /** In the wash since `since`: unavailable until marked available again. All or nothing. */
  async setLaundryMany(ids: string[], updatedAt: string, since = updatedAt): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      for (const id of ids) {
        await this.db.runAsync(
          `UPDATE garments
              SET in_laundry = 1, available = 0,
                  laundry_since = CASE WHEN in_laundry = 1 THEN laundry_since ELSE ? END,
                  updated_at = ?
            WHERE id = ?`,
          [since, updatedAt, id],
        );
      }
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.runAsync('DELETE FROM garments WHERE id = ?', [id]);
  }

  /**
   * Copy a garment — same photo, category, colour, brand/material/season and purchase details — into a
   * new row the user can then adjust. Availability, laundry and favourite are reset so the copy is a
   * fresh, wearable item. The photo itself is shared, not duplicated: {@link unreferenced} counts every
   * row that points at a path, so deleting one copy never removes a file another still uses.
   * Returns the new id, or null when the source no longer exists.
   */
  async duplicate(id: string, newGarmentId: string, updatedAt: string): Promise<string | null> {
    const src = await this.getById(id);
    if (!src) return null;
    // The copy is a new piece: the original's "Keep" in Declutter and its repair do not carry over.
    const { kept_at: _kept, repair: _repair, repair_since: _since, ...attrs } = await this.getAttributes(id);
    await this.db.withTransactionAsync(async () => {
      await this.create({
        id: newGarmentId,
        class_id: src.class_id,
        name: src.name,
        color: src.color,
        notes: src.notes,
        image_path: src.image_path,
        ingestion_id: src.ingestion_id,
        bytes: src.bytes,
        available: 1,
        purchase_date: src.purchase_date,
        purchase_price_cents: src.purchase_price_cents,
        purchase_currency: src.purchase_currency,
        created_at: updatedAt,
        updated_at: updatedAt,
      });
      await this.writeAttributes(newGarmentId, attrs);
    });
    return newGarmentId;
  }

  /**
   * A garment owns its photo when it was added by hand, or its photo was replaced (which records
   * `bytes`). Otherwise it only references an imported original, which must survive.
   */
  private ownedPath(row: Garment | null): string | null {
    return row && (row.ingestion_id == null || row.bytes != null) ? row.image_path : null;
  }

  /** The path, when no garment or imported photo points at it any more — safe to delete from disk. */
  private async unreferenced(path: string | null): Promise<string | null> {
    if (!path) return null;
    const row = await this.db.getFirstAsync<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM garments WHERE image_path = ?)
            + (SELECT COUNT(*) FROM ingestion_records WHERE original_path = ?) AS n`,
      [path, path],
    );
    return row?.n ? null : path;
  }

  /**
   * Delete a garment and report the image file that is now orphaned, so the caller can remove it from
   * disk (the repository stays filesystem-free). An imported original is never reported.
   */
  async removeWithImage(id: string): Promise<{ orphanImagePath: string | null }> {
    const row = await this.getById(id);
    await this.remove(id);
    return { orphanImagePath: await this.unreferenced(this.ownedPath(row)) };
  }

  /**
   * Point a garment at a new photo file. Returns the old file if nothing else uses it, and what the
   * garment pointed at before, so passing that back undoes the change.
   */
  async replaceImage(
    id: string,
    path: string | null,
    bytes: number | null,
    updatedAt: string,
  ): Promise<{ orphanImagePath: string | null; previous: Pick<Garment, 'image_path' | 'bytes'> }> {
    const row = await this.getById(id);
    if (!row) throw new Error('Garment not found.');
    await this.db.runAsync('UPDATE garments SET image_path = ?, bytes = ?, updated_at = ? WHERE id = ?', [path, bytes, updatedAt, id]);
    return { orphanImagePath: await this.unreferenced(this.ownedPath(row)), previous: { image_path: row.image_path, bytes: row.bytes } };
  }

  /** Bulk availability change, all or nothing. */
  async setAvailableMany(ids: string[], available: boolean, updatedAt: string): Promise<void> {
    await this.db.withTransactionAsync(async () => {
      for (const id of ids) await this.setAvailable(id, available, updatedAt);
    });
  }

  /** Bulk brand / material / season. Blank values are ignored so a bulk edit can never wipe data. */
  async setAttributesMany(ids: string[], attrs: GarmentAttributes, updatedAt: string): Promise<void> {
    const filled = Object.fromEntries(Object.entries(attrs).filter(([, v]) => v?.trim())) as GarmentAttributes;
    if (Object.keys(filled).length === 0) return;
    await this.db.withTransactionAsync(async () => {
      for (const id of ids) {
        await this.writeAttributes(id, filled);
        await this.db.runAsync('UPDATE garments SET updated_at = ? WHERE id = ?', [updatedAt, id]);
      }
    });
  }

  /** Bulk delete, all or nothing; returns the image files that are now orphaned. */
  async removeMany(ids: string[]): Promise<{ orphanImagePaths: string[] }> {
    const paths = new Set<string>();
    await this.db.withTransactionAsync(async () => {
      for (const id of ids) {
        const row = await this.getById(id);
        const owned = this.ownedPath(row);
        if (owned) paths.add(owned);
        await this.remove(id);
      }
    });
    const orphanImagePaths: string[] = [];
    for (const p of paths) if (await this.unreferenced(p)) orphanImagePaths.push(p);
    return { orphanImagePaths };
  }

  /** Distinct colours, brands, materials and seasons in use, for filters and suggestions. */
  async filterOptions(): Promise<{ colors: string[]; brands: string[]; materials: string[]; seasons: string[]; sizes: string[] }> {
    const colors = await this.db.getAllAsync<{ v: string }>(
      "SELECT MIN(TRIM(color)) AS v FROM garments WHERE retired_at IS NULL AND TRIM(COALESCE(color, '')) <> '' GROUP BY LOWER(TRIM(color)) ORDER BY v",
    );
    const attr = (key: string) =>
      this.db.getAllAsync<{ v: string }>(
        `SELECT MIN(a.value) AS v FROM garment_attributes a JOIN garments g ON g.id = a.garment_id
          WHERE a.key = ? AND a.value <> '' AND g.retired_at IS NULL GROUP BY LOWER(a.value) ORDER BY v`,
        [key],
      );
    const [brands, materials, seasons, sizes] = await Promise.all([attr('brand'), attr('material'), attr('season'), attr('size')]);
    return {
      colors: colors.map((r) => r.v),
      brands: brands.map((r) => r.v),
      materials: materials.map((r) => r.v),
      seasons: seasons.map((r) => r.v),
      sizes: sizes.map((r) => r.v),
    };
  }

  /** Take a garment out of the wardrobe while keeping its wear history, photo and outfits. */
  async retire(id: string, reason: RetireReason, at: string): Promise<void> {
    await this.db.runAsync('UPDATE garments SET retired_at = ?, retired_reason = ?, updated_at = ? WHERE id = ?', [at, reason, at, id]);
  }

  async unretire(id: string, at: string): Promise<void> {
    await this.db.runAsync('UPDATE garments SET retired_at = NULL, retired_reason = NULL, updated_at = ? WHERE id = ?', [at, id]);
  }

  /**
   * Owned garments that have sat unused: added before `addedBefore` and either never worn or last worn
   * before `wornBefore`. Never-worn come first, then longest ago. Days are 'YYYY-MM-DD'.
   */
  async unworn(addedBefore: string, wornBefore: string, keptSince = '9999'): Promise<(Garment & { last_worn: string | null })[]> {
    return this.db.getAllAsync<Garment & { last_worn: string | null }>(
      `SELECT g.*, MAX(w.date) AS last_worn FROM garments g
         LEFT JOIN wear_log_garments wg ON wg.garment_id = g.id
         LEFT JOIN wear_log w ON w.id = wg.wear_id
        WHERE g.retired_at IS NULL AND substr(g.created_at, 1, 10) <= ?
          AND NOT EXISTS (SELECT 1 FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'kept_at' AND a.value >= ?)
        GROUP BY g.id
       HAVING MAX(w.date) IS NULL OR MAX(w.date) < ?
        ORDER BY MAX(w.date) IS NOT NULL, MAX(w.date), g.created_at, g.id`,
      [addedBefore, keptSince, wornBefore],
    );
  }

  /** Owned garments of the same category and colour: "do I already have one of these?" */
  async similar(classId: number, color: string): Promise<Garment[]> {
    return this.db.getAllAsync<Garment>(
      'SELECT * FROM garments WHERE retired_at IS NULL AND class_id = ? AND LOWER(TRIM(color)) = LOWER(TRIM(?)) ORDER BY created_at DESC, id',
      [classId, color],
    );
  }

  async count(): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM garments WHERE retired_at IS NULL');
    return row?.n ?? 0;
  }

  /**
   * Total bytes of original photos OWNED by garments — manual adds, which copy their own file.
   * Import-linked garments (`ingestion_id` set) only reference the ingestion original, which is
   * summed by {@link IngestionRepository.totalOriginalBytes}, so they are excluded here to avoid
   * double-counting. Self-syncing: deleting a garment drops its bytes from this sum automatically.
   * (Rows added before the `bytes` migration have NULL bytes and are skipped by SUM.)
   *
   * Grouped by path so a duplicated garment (which shares its photo rather than copying the bytes)
   * is counted once, never twice.
   */
  async totalOwnedImageBytes(): Promise<number> {
    const row = await this.db.getFirstAsync<{ n: number }>(
      `SELECT COALESCE(SUM(bytes), 0) AS n FROM (
         SELECT MAX(bytes) AS bytes FROM garments
          WHERE image_path IS NOT NULL
            AND (ingestion_id IS NULL OR image_path NOT IN (SELECT original_path FROM ingestion_records))
          GROUP BY image_path
       )`,
    );
    return row?.n ?? 0;
  }

  /** Clothes without a category are counted together, with a null category. */
  async countByMacro(): Promise<MacroCount[]> {
    return this.db.getAllAsync<MacroCount>(
      `SELECT c.macro_category_id AS macro_category_id, c.parent_category AS parent_category, COUNT(*) AS n
         FROM garments g
         LEFT JOIN garment_classes c ON c.id = g.class_id
        WHERE g.retired_at IS NULL
        GROUP BY c.macro_category_id, c.parent_category
        ORDER BY n DESC`,
    );
  }
}
