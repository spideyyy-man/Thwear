import React, { createContext, useContext, useEffect, useState } from 'react';
import { View } from 'react-native';
import { initDatabase } from '../db';
import type { SQLiteDB } from '../db/port';
import { IngestionRepository } from '../features/ingestion/repository';
import { IngestionService } from '../features/ingestion/service';
import { cleanUpPhotos } from '../services/photo-cleanup';
import { ImageService } from '../services/images';
import { hashFile } from '../services/hash';
import { GarmentRepository } from '../features/garments/repository';
import { OutfitRepository } from '../features/outfits/repository';
import { PlannerRepository } from '../features/planner/repository';
import { CollectionRepository } from '../features/collections/repository';
import { PackingRepository } from '../features/packing/repository';
import { WishlistRepository } from '../features/wishlist/repository';
import { finishWipe } from '../features/backup/backup';
import { rebaseImagePaths, unusedRestoreDirs } from '../features/backup/paths';
import { PreferencesRepository } from '../features/preferences/repository';
import { AppText, Button, LoadingView } from '../components/ui';
import { applyAppearance, spacing, useTheme } from '../theme';

interface Db {
  db: SQLiteDB;
  ingestion: IngestionRepository;
  ingestionService: IngestionService;
  garments: GarmentRepository;
  outfits: OutfitRepository;
  prefs: PreferencesRepository;
  planner: PlannerRepository;
  collections: CollectionRepository;
  packing: PackingRepository;
  wishlist: WishlistRepository;
}

const Ctx = createContext<Db | null>(null);

export function DatabaseProvider({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  const [value, setValue] = useState<Db | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const db = await initDatabase();
        await rebaseImagePaths(db, ImageService.root);
        applyAppearance(await new PreferencesRepository(db).get('appearance'));
        // Housekeeping only: a failure here must not stop the wardrobe opening.
        try {
          await finishWipe(db, ImageService);
        } catch (e) {
          console.warn('Could not finish deleting all data', e);
        }
        try {
          for (const dir of await unusedRestoreDirs(db, ImageService.root, await ImageService.list())) {
            await ImageService.deleteFile(dir);
          }
        } catch (e) {
          console.warn('Could not clean up old restore folders', e);
        }
        await cleanUpPhotos(db);
        if (!active) return;
        setValue({
          db,
          ingestion: new IngestionRepository(db),
          ingestionService: new IngestionService(db, { hashFile, images: ImageService }),
          garments: new GarmentRepository(db),
          outfits: new OutfitRepository(db),
          prefs: new PreferencesRepository(db),
          planner: new PlannerRepository(db),
          collections: new CollectionRepository(db),
          packing: new PackingRepository(db),
          wishlist: new WishlistRepository(db),
        });
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      active = false;
    };
  }, [attempt]);

  if (error) {
    return (
      <View style={{ flex: 1, backgroundColor: t.bg, padding: spacing.xl, justifyContent: 'center', gap: spacing.lg }}>
        <AppText variant="title">Couldn’t open the wardrobe database</AppText>
        <AppText variant="body" color={t.muted}>{error}</AppText>
        <Button
          title="Retry"
          onPress={() => {
            setError(null);
            setAttempt((a) => a + 1);
          }}
        />
      </View>
    );
  }
  if (!value) return <LoadingView message="Preparing your wardrobe…" />;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useDb(): Db {
  const c = useContext(Ctx);
  if (!c) throw new Error('useDb must be used within DatabaseProvider');
  return c;
}
