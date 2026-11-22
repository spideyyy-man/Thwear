import type { SQLiteDB } from './port';

export interface Migration {
  version: number;
  name: string;
  up: string;
}

/**
 * Forward-only migrations. Applied in order; current version tracked via PRAGMA user_version.
 * All DDL uses IF NOT EXISTS so re-application is harmless. Add new migrations with higher versions;
 * never edit a shipped migration.
 */
export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    up: `
      CREATE TABLE IF NOT EXISTS macro_categories (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        definition TEXT
      );

      CREATE TABLE IF NOT EXISTS garment_classes (
        id INTEGER PRIMARY KEY,
        macro_category_id INTEGER,
        parent_category TEXT NOT NULL,
        name TEXT NOT NULL,
        scope TEXT,
        FOREIGN KEY (macro_category_id) REFERENCES macro_categories(id)
      );

      CREATE TABLE IF NOT EXISTS ingestion_records (
        id TEXT PRIMARY KEY,
        image_id TEXT NOT NULL,
        source TEXT NOT NULL,
        original_path TEXT NOT NULL,
        content_hash TEXT NOT NULL UNIQUE,
        width INTEGER,
        height INTEGER,
        bytes INTEGER,
        detection_provider TEXT NOT NULL,
        detection_status TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ingestion_status ON ingestion_records(detection_status);
      CREATE INDEX IF NOT EXISTS idx_ingestion_created ON ingestion_records(created_at);

      CREATE TABLE IF NOT EXISTS garments (
        id TEXT PRIMARY KEY,
        class_id INTEGER,
        name TEXT NOT NULL,
        color TEXT,
        notes TEXT,
        image_path TEXT,
        ingestion_id TEXT,
        available INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (class_id) REFERENCES garment_classes(id),
        FOREIGN KEY (ingestion_id) REFERENCES ingestion_records(id)
      );
      CREATE INDEX IF NOT EXISTS idx_garments_class ON garments(class_id);
      CREATE INDEX IF NOT EXISTS idx_garments_available ON garments(available);

      CREATE TABLE IF NOT EXISTS garment_attributes (
        id TEXT PRIMARY KEY,
        garment_id TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT,
        FOREIGN KEY (garment_id) REFERENCES garments(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_attr_garment ON garment_attributes(garment_id);

      CREATE TABLE IF NOT EXISTS image_metadata (
        id TEXT PRIMARY KEY,
        owner_type TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        path TEXT NOT NULL,
        kind TEXT NOT NULL,
        width INTEGER,
        height INTEGER,
        bytes INTEGER,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_imgmeta_owner ON image_metadata(owner_type, owner_id);

      CREATE TABLE IF NOT EXISTS outfits (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS outfit_garments (
        outfit_id TEXT NOT NULL,
        garment_id TEXT NOT NULL,
        slot TEXT,
        PRIMARY KEY (outfit_id, garment_id),
        FOREIGN KEY (outfit_id) REFERENCES outfits(id) ON DELETE CASCADE,
        FOREIGN KEY (garment_id) REFERENCES garments(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_outfitg_garment ON outfit_garments(garment_id);

      CREATE TABLE IF NOT EXISTS preferences (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `,
  },
  {
    version: 2,
    name: 'garment_image_bytes',
    // Size of the original photo a manually-added garment copied and OWNS, so storage usage can be
    // summed from the DB instead of walking the filesystem. NULL for import-linked garments (their
    // file is owned and counted by the ingestion record) and for any garment added before this
    // migration. ALTER ADD COLUMN runs once, gated by user_version.
    up: `ALTER TABLE garments ADD COLUMN bytes INTEGER;`,
  },
  {
    version: 3,
    name: 'outfit_occasion',
    // Optional occasion tag for an outfit (Casual / Work / Formal / …). Additive and nullable, so
    // every existing outfit keeps working with occasion left unset. ALTER ADD COLUMN runs once,
    // gated by user_version — no data is touched or lost.
    up: `ALTER TABLE outfits ADD COLUMN occasion TEXT;`,
  },
];

/** Apply pending migrations. Returns the resulting schema version. */
export async function migrate(db: SQLiteDB): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let current = row?.user_version ?? 0;
  const pending = MIGRATIONS.filter((m) => m.version > current).sort((a, b) => a.version - b.version);
  for (const m of pending) {
    await db.withTransactionAsync(async () => {
      await db.execAsync(m.up);
    });
    // PRAGMA cannot be parameterized; version is an integer from our own constant list.
    await db.execAsync(`PRAGMA user_version = ${m.version}`);
    current = m.version;
  }
  return current;
}
