/**
 * Reads everything the exports need in two queries — never one per row — and hands the screen
 * ready-to-write rows. Read-only: exporting changes nothing.
 */
import type { SQLiteDB } from '../../db/port';
import { garmentLabel } from '../garments/display';
import { prettyName } from '../../taxonomy/taxonomy';
import type { GarmentExportRow, WearExportRow } from './export';

interface GarmentRow {
  id: string;
  name: string;
  class_id: number | null;
  class_name: string | null;
  color: string | null;
  notes: string | null;
  purchase_date: string | null;
  purchase_price_cents: number | null;
  purchase_currency: string | null;
  favorite: number;
  available: number;
  in_laundry: number;
  created_at: string;
  wears: number;
  brand: string | null;
  material: string | null;
  season: string | null;
  size: string | null;
  store: string | null;
  care: string | null;
  pattern: string | null;
  retired_reason: string | null;
}

interface WearRow {
  id: string;
  date: string;
  outfit_name: string;
  note: string | null;
}

interface WearLinkRow {
  wear_id: string;
  name: string;
  color: string | null;
  class_id: number | null;
}

export class ExportRepository {
  constructor(private readonly db: SQLiteDB) {}

  /**
   * Every garment with its category, its structured attributes, how many recorded days it was worn,
   * and its purchase fields. Ordered by category then name so the sheet opens in closet order.
   */
  async garments(): Promise<GarmentExportRow[]> {
    const rows = await this.db.getAllAsync<GarmentRow>(
      `SELECT g.id, g.name, g.class_id, g.color, g.notes, g.purchase_date,
              g.purchase_price_cents, g.purchase_currency, g.favorite, g.available,
              g.in_laundry, g.created_at, c.name AS class_name,
              (SELECT COUNT(*) FROM wear_log_garments wg WHERE wg.garment_id = g.id) AS wears,
              (SELECT a.value FROM garment_attributes a
                WHERE a.garment_id = g.id AND a.key = 'brand') AS brand,
              (SELECT a.value FROM garment_attributes a
                WHERE a.garment_id = g.id AND a.key = 'material') AS material,
              (SELECT a.value FROM garment_attributes a
                WHERE a.garment_id = g.id AND a.key = 'season') AS season,
              (SELECT a.value FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'size') AS size,
              (SELECT a.value FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'store') AS store,
              (SELECT a.value FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'care') AS care,
              (SELECT a.value FROM garment_attributes a WHERE a.garment_id = g.id AND a.key = 'pattern') AS pattern,
              g.retired_reason
         FROM garments g
         LEFT JOIN garment_classes c ON c.id = g.class_id
        ORDER BY COALESCE(c.name, ''), g.name, g.created_at, g.id`,
    );
    return rows.map((r) => ({
      id: r.id,
      name: garmentLabel({ name: r.name, color: r.color, class_id: r.class_id }),
      category: r.class_name ? prettyName(r.class_name) : '',
      color: r.color,
      brand: r.brand,
      material: r.material,
      season: r.season,
      purchaseDate: r.purchase_date,
      priceCents: r.purchase_price_cents,
      currency: r.purchase_currency,
      wears: r.wears,
      favorite: r.favorite === 1,
      available: r.available === 1,
      inLaundry: r.in_laundry === 1,
      notes: r.notes,
      createdAt: r.created_at,
      size: r.size,
      store: r.store,
      care: r.care,
      pattern: r.pattern,
      retired: r.retired_reason,
    }));
  }

  /**
   * Every recorded day, newest first, with the clothes logged that day. The clothes come from the
   * wear snapshot, not the outfit, so editing an outfit later cannot rewrite the export.
   */
  async wears(): Promise<WearExportRow[]> {
    const rows = await this.db.getAllAsync<WearRow>(
      'SELECT id, date, outfit_name, note FROM wear_log ORDER BY date DESC, created_at DESC',
    );
    if (rows.length === 0) return [];
    const marks = rows.map(() => '?').join(', ');
    const links = await this.db.getAllAsync<WearLinkRow>(
      `SELECT wg.wear_id, g.name, g.color, g.class_id
         FROM wear_log_garments wg
         JOIN garments g ON g.id = wg.garment_id
        WHERE wg.wear_id IN (${marks})
        ORDER BY g.class_id, g.name, g.id`,
      rows.map((r) => r.id),
    );
    return rows.map((r) => ({
      date: r.date,
      outfitName: r.outfit_name,
      garments: links
        .filter((l) => l.wear_id === r.id)
        .map((l) => garmentLabel({ name: l.name, color: l.color, class_id: l.class_id })),
      note: r.note,
    }));
  }
}
