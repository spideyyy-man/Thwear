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
  {
    version: 4,
    name: 'planner_and_wear_history',
    // Plans (intent) and wear log (fact) are separate. Dates are local calendar days, 'YYYY-MM-DD'.
    // wear_log_garments snapshots what was worn, so editing an outfit never rewrites history.
    up: `
      CREATE TABLE IF NOT EXISTS outfit_plans (
        date TEXT PRIMARY KEY,
        outfit_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (outfit_id) REFERENCES outfits(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS wear_log (
        id TEXT PRIMARY KEY,
        date TEXT NOT NULL UNIQUE,
        outfit_id TEXT,
        outfit_name TEXT NOT NULL,
        note TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (outfit_id) REFERENCES outfits(id) ON DELETE SET NULL
      );
      CREATE TABLE IF NOT EXISTS wear_log_garments (
        wear_id TEXT NOT NULL,
        garment_id TEXT NOT NULL,
        PRIMARY KEY (wear_id, garment_id),
        FOREIGN KEY (wear_id) REFERENCES wear_log(id) ON DELETE CASCADE,
        FOREIGN KEY (garment_id) REFERENCES garments(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_wearg_garment ON wear_log_garments(garment_id);
      CREATE INDEX IF NOT EXISTS idx_garments_ingestion ON garments(ingestion_id);
    `,
  },
  {
    version: 5,
    name: 'outfit_garment_position',
    up: `ALTER TABLE outfit_garments ADD COLUMN position INTEGER;`,
  },
  {
    version: 6,
    name: 'garment_favorite',
    up: `ALTER TABLE garments ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;`,
  },
  {
    version: 7,
    name: 'garment_in_laundry',
    // Laundry is a reason for being unavailable, so `available` stays the one availability flag.
    up: `ALTER TABLE garments ADD COLUMN in_laundry INTEGER NOT NULL DEFAULT 0;`,
  },
  {
    version: 8,
    name: 'outfit_collections',
    up: `
      CREATE TABLE IF NOT EXISTS collections (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS collection_outfits (
        collection_id TEXT NOT NULL,
        outfit_id TEXT NOT NULL,
        PRIMARY KEY (collection_id, outfit_id),
        FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
        FOREIGN KEY (outfit_id) REFERENCES outfits(id) ON DELETE CASCADE
      );
    `,
  },
  {
    version: 9,
    name: 'garment_purchase',
    // When and for how much a garment was bought, for cost-per-wear. All additive and nullable, so
    // every existing garment stays valid with the fields unset. The price is stored in minor units
    // (cents) as an integer so money is never a float. The whole block and the version bump commit
    // in one transaction, so it is effectively run once.
    up: `
      ALTER TABLE garments ADD COLUMN purchase_date TEXT;
      ALTER TABLE garments ADD COLUMN purchase_price_cents INTEGER;
      ALTER TABLE garments ADD COLUMN purchase_currency TEXT;
    `,
  },
  {
    version: 10,
    name: 'outfit_photo',
    // An optional photo of the finished outfit. Additive and nullable, so every existing outfit
    // stays valid with no photo. Kept as a single ADD COLUMN so re-application is safe.
    up: `ALTER TABLE outfits ADD COLUMN image_path TEXT;`,
  },
  {
    version: 11,
    name: 'outfit_archive',
    // Taking an outfit out of the list keeps its wear history, plans and photo. Additive and
    // nullable: NULL means active. The UI archives instead of deleting.
    up: `ALTER TABLE outfits ADD COLUMN archived_at TEXT;`,
  },
  {
    version: 12,
    name: 'garment_laundry_since',
    // When the garment went into the wash, so time spent there is visible. Additive and nullable:
    // NULL means "not in laundry, or marked before this column existed".
    up: `ALTER TABLE garments ADD COLUMN laundry_since TEXT;`,
  },
  {
    version: 13,
    name: 'packing_lists',
    // Trips pack clothes from the closet. A garment can be on several lists, and removing either
    // side removes the item row (foreign keys are ON in both adapters). Dates are local calendar
    // days, NULL when the trip has none.
    up: `
      CREATE TABLE IF NOT EXISTS packing_lists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        start_date TEXT,
        end_date TEXT,
        note TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS packing_list_items (
        list_id TEXT NOT NULL,
        garment_id TEXT NOT NULL,
        packed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        PRIMARY KEY (list_id, garment_id),
        FOREIGN KEY (list_id) REFERENCES packing_lists(id) ON DELETE CASCADE,
        FOREIGN KEY (garment_id) REFERENCES garments(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_packing_items_garment ON packing_list_items(garment_id);
    `,
  },
  {
    version: 14,
    name: 'retired_garments_and_wishlist',
    // A garment that left the wardrobe keeps its history instead of being deleted. NULL = still owned.
    // Wishlist rows are things not owned yet, so they live apart from garments and never affect counts.
    up: `
      ALTER TABLE garments ADD COLUMN retired_at TEXT;
      ALTER TABLE garments ADD COLUMN retired_reason TEXT;
      CREATE TABLE IF NOT EXISTS wishlist (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        class_id INTEGER,
        color TEXT,
        price_cents INTEGER,
        currency TEXT,
        note TEXT,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 15,
    name: 'blocked_pairs',
    // Two garments never to suggest together. The smaller id is stored first, so a pair has one row.
    up: `
      CREATE TABLE IF NOT EXISTS blocked_pairs (
        garment_a TEXT NOT NULL,
        garment_b TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (garment_a, garment_b),
        FOREIGN KEY (garment_a) REFERENCES garments(id) ON DELETE CASCADE,
        FOREIGN KEY (garment_b) REFERENCES garments(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_blocked_pairs_b ON blocked_pairs(garment_b);
    `,
  },
];

/** Apply pending migrations. Returns the resulting schema version. */
export async function migrate(db: SQLiteDB): Promise<number> {
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let current = row?.user_version ?? 0;
  const pending = MIGRATIONS.filter((m) => m.version > current).sort((a, b) => a.version - b.version);
  for (const m of pending) {
    // The version is bumped in the SAME transaction as the schema change, so a killed app can never
    // leave one without the other. PRAGMA cannot be parameterized; version is our own integer.
    await db.withTransactionAsync(async () => {
      try {
        await db.execAsync(m.up);
      } catch (e) {
        // Older builds wrote the version after the commit: a column may already be there. Only the
        // single-statement ADD COLUMN migrations can hit this, so skipping the statement is safe.
        if (!String(e).includes('duplicate column name')) throw e;
      }
      await db.execAsync(`PRAGMA user_version = ${m.version}`);
    });
    current = m.version;
  }
  return current;
}
