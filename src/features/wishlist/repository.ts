import type { SQLiteDB } from '../../db/port';

export interface Wish {
  id: string;
  name: string;
  class_id: number | null;
  color: string | null;
  price_cents: number | null;
  currency: string | null;
  note: string | null;
  created_at: string;
}

/** Things not owned yet. Kept apart from garments so they never count towards the wardrobe. */
export class WishlistRepository {
  constructor(private readonly db: SQLiteDB) {}

  list(): Promise<Wish[]> {
    return this.db.getAllAsync<Wish>('SELECT * FROM wishlist ORDER BY created_at DESC, id');
  }

  get(id: string): Promise<Wish | null> {
    return this.db.getFirstAsync<Wish>('SELECT * FROM wishlist WHERE id = ?', [id]);
  }

  async add(w: Wish): Promise<void> {
    if (!w.name.trim()) throw new Error('Give it a name.');
    await this.db.runAsync(
      'INSERT INTO wishlist (id, name, class_id, color, price_cents, currency, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [w.id, w.name.trim(), w.class_id, w.color?.trim() || null, w.price_cents, w.currency, w.note?.trim() || null, w.created_at],
    );
  }

  async remove(id: string): Promise<void> {
    await this.db.runAsync('DELETE FROM wishlist WHERE id = ?', [id]);
  }
}
