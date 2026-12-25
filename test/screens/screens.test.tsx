/** Screens rendered against a real (in-memory) database; only navigation and the provider are faked. */
import React from 'react';
import { Alert, Share } from 'react-native';
import { configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NodeSqliteDB } from '../nodeSqliteAdapter';
import { migrate } from '../../src/db/migrations';
import { seedTaxonomy } from '../../src/taxonomy/taxonomy';
import { GarmentRepository } from '../../src/features/garments/repository';
import { OutfitRepository } from '../../src/features/outfits/repository';
import { IngestionRepository } from '../../src/features/ingestion/repository';
import { PreferencesRepository } from '../../src/features/preferences/repository';
import { PlannerRepository } from '../../src/features/planner/repository';
import { CollectionRepository } from '../../src/features/collections/repository';
import { PackingRepository } from '../../src/features/packing/repository';
import { WishlistRepository } from '../../src/features/wishlist/repository';
import { UndoProvider } from '../../src/components/Undo';
import { flyToCloset, takeFlights } from '../../src/components/motion';
import { toDateKey } from '../../src/features/planner/dates';
import HomeScreen from '../../app/(tabs)/index';
import ClosetScreen from '../../app/(tabs)/closet';
import OutfitsScreen from '../../app/(tabs)/create';
import PlanScreen from '../../app/(tabs)/plan';
import GarmentScreen from '../../app/garment/[id]';
import OutfitDetailScreen from '../../app/outfit/[id]';
import SearchScreen from '../../app/search';
import WearHistoryScreen from '../../app/history';
import ImportQueueScreen from '../../app/ingest/queue';
import ProfileScreen from '../../app/(tabs)/profile';
import PackingIndexScreen from '../../app/packing/index';
import PackingListScreen from '../../app/packing/[id]';
import ShuffleScreen from '../../app/shuffle';
import LaundryScreen from '../../app/laundry';
import DeclutterScreen from '../../app/declutter';
import WishlistScreen from '../../app/wishlist';
import InsightsScreen from '../../app/insights';
import StudioScreen from '../../app/studio';

// A loaded or slow machine can take well over the 1 s default to settle a screen.
configure({ asyncUtilTimeout: 15000 });

const mockPush = jest.fn();
const mockDismissTo = jest.fn();
let mockParams: Record<string, string> = {};
let mockDb: Awaited<ReturnType<typeof makeDb>>;

jest.mock('../../src/providers/DatabaseProvider', () => ({ useDb: () => mockDb }));
// Export writes through the real file system and a folder picker; the screen only needs the result.
const mockExportCsv = jest.fn();
jest.mock('../../src/features/export/device', () => ({
  exportCsv: (...args: unknown[]) => mockExportCsv(...args),
}));
// The backup path pulls in @noble's ESM crypto, which this Jest runner cannot load; Profile only
// needs the buttons to render, so the device layer is stubbed.
jest.mock('../../src/features/backup/device', () => ({
  exportBackup: jest.fn(),
  pickBackup: jest.fn(),
  openBackup: jest.fn(),
  addFromBackup: jest.fn(),
  replaceWithBackup: jest.fn(),
}));
// The password modal imports the minimum length from the crypto module, which is ESM-only here.
jest.mock('../../src/features/backup/crypto', () => ({
  PASSWORD_MIN: 8,
  isEncrypted: jest.fn(),
  encryptingWriter: jest.fn(),
  decryptingReader: jest.fn(),
}));
// Asks Android for a photo taken before the app was closed; there is never one here.
jest.mock('../../src/services/recovered-photos', () => ({ recoverPhotos: async () => 0 }));
// The 3D view is a web view; what the screen hands it is the thing to check.
const mockMannequin = jest.fn();
jest.mock('../../src/components/Mannequin3D', () => ({
  __esModule: true,
  default: (props: unknown) => {
    mockMannequin(props);
    return null;
  },
}));
jest.mock('../../src/components/OutfitPicture', () => ({ __esModule: true, default: () => null }));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    useRouter: () => ({ push: mockPush, dismissTo: mockDismissTo, replace: jest.fn(), back: jest.fn(), setParams: jest.fn() }),
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (effect: () => void | (() => void)) => useEffect(effect, [effect]),
    useNavigation: () => ({ dispatch: jest.fn() }),
    useScrollToTop: () => {},
    usePreventRemove: () => {},
  };
});

async function makeDb() {
  const db = new NodeSqliteDB();
  await migrate(db);
  await seedTaxonomy(db);
  return {
    db,
    garments: new GarmentRepository(db),
    outfits: new OutfitRepository(db),
    ingestion: new IngestionRepository(db),
    prefs: new PreferencesRepository(db),
    planner: new PlannerRepository(db),
    collections: new CollectionRepository(db),
    packing: new PackingRepository(db),
    wishlist: new WishlistRepository(db),
  };
}

const NOW = '2026-01-01T00:00:00.000Z';
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
const show = (node: React.ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <UndoProvider>{node}</UndoProvider>
    </SafeAreaProvider>,
  );

async function addGarments() {
  for (const [id, name] of [['g1', 'Oxford shirt'], ['g2', 'Black jeans']] as const) {
    await mockDb.garments.create({ id, class_id: id === 'g1' ? 101 : 201, name, color: 'Navy', created_at: NOW, updated_at: NOW });
  }
}

beforeEach(async () => {
  mockDb = await makeDb();
  mockParams = {};
  mockPush.mockClear();
  mockDismissTo.mockClear();
  mockExportCsv.mockReset();
});

test('home: an empty wardrobe leads with the empty state, not a duplicate guide', async () => {
  await show(<HomeScreen />);
  expect(await screen.findByText('Your wardrobe is empty')).toBeTruthy();
  expect(screen.getByText('Import photos')).toBeTruthy();
  expect(screen.queryByText('Getting started')).toBeNull();
  expect(screen.queryByText('Never backed up')).toBeNull();
});

test('home: with data it asks for a backup, and the guide can be hidden for good', async () => {
  await addGarments();
  await show(<HomeScreen />);
  expect(await screen.findByText('Never backed up')).toBeTruthy();
  await fireEvent.press(screen.getByText('Hide'));
  await waitFor(() => expect(screen.queryByText('Getting started')).toBeNull());
  expect(await mockDb.prefs.get('guide_dismissed')).toBe('true');
});

/** A local calendar day shifted from today, for the trip the home screen should notice. */
function dayKey(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return toDateKey(d);
}

test('home: a trip close enough to pack for is offered with its progress', async () => {
  await addGarments();
  await mockDb.packing.create('near', { name: 'Lisbon', start_date: dayKey(5), end_date: dayKey(9), note: '' }, NOW);
  await mockDb.packing.add('near', ['g1', 'g2'], NOW);
  await mockDb.packing.setPacked('near', 'g1', true);
  await mockDb.packing.create('far', { name: 'Far', start_date: dayKey(60), end_date: '', note: '' }, NOW);
  await mockDb.packing.create('past', { name: 'Past', start_date: dayKey(-10), end_date: dayKey(-8), note: '' }, NOW);

  await show(<HomeScreen />);
  expect(await screen.findByText('Pack for Lisbon')).toBeTruthy();
  expect(screen.getByText('In 5 days \u00b7 1 of 2 packed')).toBeTruthy();
  expect(screen.queryByText('Pack for Far')).toBeNull();
  expect(screen.queryByText('Pack for Past')).toBeNull();
});

test('closet: search narrows the grid and filters open in one panel', async () => {
  await addGarments();
  await show(<ClosetScreen />);
  expect(await screen.findByText('2 garments')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Search name, colour, brand or type'), 'oxford');
  expect(await screen.findByText('1 garment')).toBeTruthy();
  await fireEvent.press(screen.getByText('Filter'));
  expect(await screen.findByText(/^Show \d+ garments?$/)).toBeTruthy();
});

test('closet: never-worn and long-unworn filters narrow the grid', async () => {
  await addGarments();
  // g1 was last worn years ago; g2 has never been worn.
  await mockDb.outfits.create({ id: 'o1', name: 'Old', created_at: NOW, updated_at: NOW }, ['g1']);
  await mockDb.planner.markWorn('2020-01-01', 'o1', null, NOW);
  await show(<ClosetScreen />);
  expect(await screen.findByText('2 garments')).toBeTruthy();

  await fireEvent.press(screen.getByText('Filter'));
  await fireEvent.press(await screen.findByText('Never worn'));
  await fireEvent.press(screen.getByText(/^Show \d+ garments?$/));
  expect(await screen.findByText('1 garment')).toBeTruthy();
  expect(screen.queryByText('Oxford shirt')).toBeNull();

  await fireEvent.press(screen.getByText('Filter (1)'));
  await fireEvent.press(await screen.findByText('Never worn')); // turn off
  await fireEvent.press(screen.getByText('Not worn in 6 months'));
  await fireEvent.press(screen.getByText(/^Show \d+ garments?$/));
  expect(await screen.findByText('2 garments')).toBeTruthy();
});

test('closet: a bulk brand change can be undone, piece by piece', async () => {
  await addGarments();
  await mockDb.garments.setAttributes('g1', { brand: 'Old brand' });
  const brands = async () => [(await mockDb.garments.getAttributes('g1')).brand, (await mockDb.garments.getAttributes('g2')).brand];
  await show(<ClosetScreen />);
  await fireEvent.press(await screen.findByText('Select'));
  await fireEvent.press(await screen.findByText('Select all'));
  await fireEvent.press(await screen.findByText('Set brand'));
  await fireEvent.changeText(await screen.findByLabelText('Set brand for 2'), 'New brand');
  await fireEvent.press(screen.getByText('Apply'));
  await waitFor(async () => expect(await brands()).toEqual(['New brand', 'New brand']));
  await fireEvent.press(await screen.findByText('Undo'));
  await waitFor(async () => expect(await brands()).toEqual(['Old brand', undefined]));
});

test('search: one query finds garments and outfits and opens either', async () => {
  await addGarments();
  await mockDb.outfits.create({ id: 'o1', name: 'Rainy day', notes: 'Oxford and jeans', created_at: NOW, updated_at: NOW }, ['g1']);
  await show(<SearchScreen />);

  // Empty query explains what can be searched rather than showing a blank screen.
  expect(await screen.findByText('Find anything you own.')).toBeTruthy();

  const field = screen.getByLabelText('Search your wardrobe');
  await fireEvent.changeText(field, 'oxford');
  // The shirt matches by name and the outfit by its notes.
  expect(await screen.findByText('Oxford shirt')).toBeTruthy();
  expect(await screen.findByText('Rainy day')).toBeTruthy();
  expect(screen.queryByText('Black jeans')).toBeNull();

  await fireEvent.changeText(field, 'rainy');
  expect(await screen.findByText('Rainy day')).toBeTruthy();
  expect(screen.queryByText('Oxford shirt')).toBeNull();
  await fireEvent.press(screen.getByText('Rainy day'));
  expect(mockPush).toHaveBeenCalledWith('/outfit/o1');

  await fireEvent.changeText(field, 'zzz');
  expect(await screen.findByText('Nothing matches')).toBeTruthy();
});

test('wear history: days list newest first with notes, and opening one goes to that day', async () => {
  await addGarments();
  await mockDb.outfits.create({ id: 'o1', name: 'Rainy day', created_at: NOW, updated_at: NOW }, ['g1']);
  await mockDb.planner.markWorn('2026-01-02', 'o1', 'Cold morning', NOW);
  await mockDb.planner.markWornGarments('2025-12-30', ['g2'], null, NOW);

  await show(<WearHistoryScreen />);
  expect(await screen.findByText('Rainy day')).toBeTruthy();
  expect(screen.getByText('“Cold morning”')).toBeTruthy();
  expect(screen.getByText('Black jeans')).toBeTruthy();
  expect(screen.getByText('clothes')).toBeTruthy();
  // Both days fit on one page, so the list says so instead of offering a dead button.
  expect(screen.getByText('That is every day on record.')).toBeTruthy();

  await fireEvent.press(screen.getByText('Rainy day'));
  expect(mockDismissTo).toHaveBeenCalledWith({ pathname: '/plan', params: { date: '2026-01-02' } });
});

test('garment: shows details first, then favourite and laundry are saved', async () => {
  await addGarments();
  mockParams = { id: 'g1' };
  // A priced garment worn twice must read back its wear count, last-worn day and cost per wear.
  await mockDb.db.runAsync('UPDATE garments SET purchase_price_cents = 9000, purchase_currency = ? WHERE id = ?', ['USD', 'g1']);
  await mockDb.outfits.create({ id: 'o1', name: 'Daily', created_at: NOW, updated_at: NOW }, ['g1']);
  await mockDb.planner.markWorn('2026-01-02', 'o1', null, NOW);
  await mockDb.planner.markWorn('2026-01-04', 'o1', null, NOW);
  await show(<GarmentScreen />);
  expect(await screen.findByText('Oxford shirt')).toBeTruthy();
  expect(screen.queryByText('Save changes')).toBeNull();
  expect(await screen.findByText('2 times')).toBeTruthy();
  expect(screen.getByText('Last worn')).toBeTruthy();
  expect(screen.getByText('45.00 USD')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Add to favourites'));
  await waitFor(async () => expect((await mockDb.garments.getById('g1'))?.favorite).toBe(1));
  await fireEvent.press(await screen.findByText('In laundry'));
  await waitFor(async () => expect((await mockDb.garments.getById('g1'))?.available).toBe(0));
});

test('laundry: the garment screen and closet badge show how long it has been in the wash', async () => {
  await addGarments();
  const threeDaysAgo = new Date();
  threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
  await mockDb.garments.setLaundryMany(['g1'], threeDaysAgo.toISOString());

  mockParams = { id: 'g1' };
  await show(<GarmentScreen />);
  expect(await screen.findByText(/^Since .* · 3 days$/)).toBeTruthy();
  await screen.unmount();

  await show(<ClosetScreen />);
  expect(await screen.findByText('In laundry · 3d')).toBeTruthy();
});

test('garment: deleting offers undo, and undo brings it back', async () => {
  await addGarments();
  mockParams = { id: 'g1' };
  const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
  await show(<GarmentScreen />);
  await fireEvent.press(await screen.findByText('Delete garment'));
  await waitFor(async () => expect(await mockDb.garments.getById('g1')).toBeNull());
  await fireEvent.press(await screen.findByText('Undo'));
  await waitFor(async () => expect(await mockDb.garments.getById('g1')).not.toBeNull());
  alert.mockRestore();
});

test('outfits and plan: empty states explain what to do', async () => {
  await show(<OutfitsScreen />);
  expect(await screen.findByText('No outfits yet')).toBeTruthy();
  await screen.unmount();
  await show(<PlanScreen />);
  expect(await screen.findByText('Create an outfit first, then plan it here.')).toBeTruthy();
});

test('outfits: archiving takes an outfit out of the list and it can be shown again', async () => {
  await addGarments();
  await mockDb.outfits.create({ id: 'o1', name: 'Weekday', created_at: NOW, updated_at: NOW }, ['g1', 'g2']);
  await mockDb.outfits.archive('o1', NOW);

  await show(<OutfitsScreen />);
  expect(await screen.findByText('No outfits yet')).toBeTruthy();
  expect(screen.queryByText('Weekday')).toBeNull();

  await fireEvent.press(screen.getByText('Archived'));
  expect(await screen.findByText('Weekday')).toBeTruthy();
});

test('outfit detail: an archived outfit badges itself and can be restored', async () => {
  await addGarments();
  await mockDb.outfits.create({ id: 'o1', name: 'Weekday', created_at: NOW, updated_at: NOW }, ['g1', 'g2']);
  await mockDb.outfits.archive('o1', NOW);
  mockParams = { id: 'o1' };

  await show(<OutfitDetailScreen />);
  expect(await screen.findByText('Archived')).toBeTruthy();
  await fireEvent.press(screen.getByText('Restore to outfits'));
  await waitFor(async () => expect((await mockDb.outfits.count())).toBe(1));
  expect((await mockDb.outfits.getWithGarments('o1'))?.archived_at).toBeNull();
});

test('outfit detail: share sends the outfit as text, never the photo', async () => {
  await addGarments();
  await mockDb.outfits.create({ id: 'o1', name: 'Oxford day', occasion: 'Work', created_at: NOW, updated_at: NOW }, ['g1', 'g2']);
  mockParams = { id: 'o1' };
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction });

  await show(<OutfitDetailScreen />);
  await fireEvent.press(await screen.findByText('Share outfit'));
  await waitFor(() => expect(share).toHaveBeenCalled());

  const call = share.mock.calls[0];
  expect(call?.[0]).toEqual({
    message: 'Oxford day\nOccasion: Work\n\n- Oxford shirt (Navy)\n- Black jeans (Navy)\n\nShared from thwear',
  });
  expect(call?.[1]).toEqual({ dialogTitle: 'Share outfit' });
  share.mockRestore();
});

test('plan: choosing an outfit plans the day without marking it worn', async () => {
  await addGarments();
  await mockDb.outfits.create({ id: 'o1', name: 'Office', created_at: NOW, updated_at: NOW }, ['g1', 'g2']);
  await show(<PlanScreen />);
  await fireEvent.press(await screen.findByText('Choose outfit'));
  await fireEvent.press(await screen.findByText('Office'));
  await waitFor(async () => expect((await mockDb.planner.upcoming('2000-01-01')).length).toBe(1));
  expect(await mockDb.planner.history()).toEqual([]);
});

test('plan: a day opened from the wear history stays open instead of jumping to today', async () => {
  await addGarments();
  await mockDb.outfits.create({ id: 'o1', name: 'Office', created_at: NOW, updated_at: NOW }, ['g1', 'g2']);
  await mockDb.planner.markWorn('2026-01-02', 'o1', 'Old day note', NOW);
  mockParams = { date: '2026-01-02' };
  await show(<PlanScreen />);
  expect(await screen.findByDisplayValue('Old day note')).toBeTruthy();
});

test('home: today\'s planned outfit can be marked worn in one tap', async () => {
  await addGarments();
  await mockDb.outfits.create({ id: 'o1', name: 'Office', created_at: NOW, updated_at: NOW }, ['g1', 'g2']);
  const today = toDateKey(new Date());
  await mockDb.planner.setPlan(today, 'o1', NOW);
  await show(<HomeScreen />);
  await fireEvent.press(await screen.findByText('Wear today'));
  await waitFor(async () => expect((await mockDb.planner.wornBetween(today, today)).length).toBe(1));
});

test('plan: individual clothes can be logged without a saved outfit', async () => {
  await addGarments();
  await show(<PlanScreen />);
  // With no outfits saved, the empty state still offers the outfit-less path.
  await fireEvent.press(await screen.findByText('Or log what you wore without an outfit'));
  await fireEvent.press(await screen.findByLabelText(/^Oxford shirt/));
  await fireEvent.press(await screen.findByLabelText(/^Black jeans/));
  await fireEvent.press(await screen.findByText('Log 2 garments'));
  await waitFor(async () => {
    const [w] = await mockDb.planner.history();
    expect(w).toMatchObject({ outfit_id: null, outfit_name: 'Oxford shirt + 1 more', note: null });
  });
  expect(await mockDb.db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM wear_log_garments')).toEqual({ n: 2 });
});

test('import queue: refuses a half-filled garment, then saves each photo and finishes', async () => {
  await mockDb.ingestion.insert({ id: 'i1', image_id: 'img1', source: 'gallery', original_path: 'file:///one.jpg', content_hash: 'h1', created_at: NOW });
  await mockDb.ingestion.insert({ id: 'i2', image_id: 'img2', source: 'camera', original_path: 'file:///two.jpg', content_hash: 'h2', created_at: '2026-01-02T00:00:00.000Z' });
  const alert = jest.spyOn(Alert, 'alert');
  await show(<ImportQueueScreen />);

  // Oldest photo first, and only category + colour are required.
  expect(await screen.findByText('0 added, 2 to go')).toBeTruthy();
  await fireEvent.press(screen.getByText('Save and next'));
  await waitFor(() => expect(alert.mock.calls[0]?.[0]).toBe('Almost there'));
  expect((await mockDb.garments.query({})).length).toBe(0);

  await fireEvent.press(screen.getByLabelText('Category: not selected'));
  await fireEvent.press(await screen.findByText('T-shirt'));
  await fireEvent.press(screen.getByLabelText('Navy'));
  await fireEvent.press(screen.getByText('Save and next'));

  // The garment references the import original without owning its bytes.
  await waitFor(async () => {
    const [g] = await mockDb.garments.query({});
    expect(g).toMatchObject({ class_id: 101, color: 'Navy', ingestion_id: 'i1', image_path: 'file:///one.jpg', bytes: null });
  });
  expect(await screen.findByText('1 added, 1 to go')).toBeTruthy();
  expect((await mockDb.ingestion.listWithoutGarment()).map((r) => r.id)).toEqual(['i2']);

  // Clearing the last photo ends the queue; the form starts blank for each photo.
  await fireEvent.press(screen.getByLabelText('Category: not selected'));
  await fireEvent.press(await screen.findByText('Jeans'));
  await fireEvent.press(screen.getByLabelText('Olive'));
  await fireEvent.press(screen.getByText('Save garment'));
  expect(await screen.findByText('Import finished')).toBeTruthy();
  expect(await mockDb.ingestion.listWithoutGarment()).toEqual([]);
  expect((await mockDb.garments.query({})).length).toBe(2);
  alert.mockRestore();
});

test('packing: a trip list shows its dates and how much is packed, and opens', async () => {
  await addGarments();
  await mockDb.packing.create('trip', { name: 'Lisbon', start_date: '2026-05-01', end_date: '2026-05-04', note: '' }, NOW);
  await mockDb.packing.add('trip', ['g1', 'g2'], NOW);
  await mockDb.packing.setPacked('trip', 'g1', true);

  await show(<PackingIndexScreen />);
  expect(await screen.findByText('Lisbon')).toBeTruthy();
  expect(screen.getByText(/1 of 2 packed/)).toBeTruthy();
  await fireEvent.press(screen.getByText('Lisbon'));
  expect(mockPush).toHaveBeenCalledWith('/packing/trip');
});

test('packing list: clothes are added and ticked, and deleting it can be undone', async () => {
  await addGarments();
  await mockDb.packing.create('trip', { name: 'Lisbon', start_date: '', end_date: '', note: '' }, NOW);
  mockParams = { id: 'trip' };
  await show(<PackingListScreen />);
  expect(await screen.findByText('Lisbon')).toBeTruthy();
  expect(await screen.findByText('No clothes on this list')).toBeTruthy();

  // Add a garment from the closet through the picker.
  await fireEvent.press(screen.getByText('Add clothes'));
  await fireEvent.press(await screen.findByLabelText(/^Oxford shirt/));
  await fireEvent.press(await screen.findByText('Add one to the list'));
  await waitFor(async () => expect((await mockDb.packing.get('trip'))?.items.length).toBe(1));

  // Ticking it writes through to the repository.
  await fireEvent.press(await screen.findByLabelText('Mark Oxford shirt as packed'));
  await waitFor(async () => expect((await mockDb.packing.get('trip'))?.items[0]?.packed).toBe(true));

  // Deleting asks first; undo puts the list and its tick back.
  const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
  await fireEvent.press(screen.getByText('Delete this list'));
  await waitFor(async () => expect(await mockDb.packing.get('trip')).toBeNull());
  await fireEvent.press(await screen.findByText('Undo'));
  await waitFor(async () => {
    const back = await mockDb.packing.get('trip');
    expect([back?.items.length, back?.items[0]?.packed]).toEqual([1, true]);
  });
  alert.mockRestore();
});

test('packing list: ticking everything can be undone without losing what was packed', async () => {
  await addGarments();
  await mockDb.packing.create('trip', { name: 'Lisbon', start_date: '', end_date: '', note: '' }, NOW);
  await mockDb.packing.add('trip', ['g1', 'g2'], NOW);
  await mockDb.packing.setPacked('trip', 'g1', true);
  const packed = async () => (await mockDb.packing.get('trip'))?.items.filter((i) => i.packed).map((i) => i.garment_id).sort();
  mockParams = { id: 'trip' };
  await show(<PackingListScreen />);
  await fireEvent.press(await screen.findByText('Tick all'));
  await waitFor(async () => expect(await packed()).toEqual(['g1', 'g2']));
  await fireEvent.press(await screen.findByText('Undo'));
  await waitFor(async () => expect(await packed()).toEqual(['g1']));
});

test('profile: both exports are offered, and the chosen one reports what it saved', async () => {
  await addGarments();
  mockExportCsv.mockResolvedValueOnce({ name: 'wardrobe-garments-2026-01-01-00-00-00.csv', rows: 2 });
  const alert = jest.spyOn(Alert, 'alert');
  await show(<ProfileScreen />);

  expect(await screen.findByText('Export garments (CSV)')).toBeTruthy();
  expect(screen.getByText('Export wear log (CSV)')).toBeTruthy();

  await fireEvent.press(screen.getByText('Export garments (CSV)'));
  await waitFor(() => expect(mockExportCsv).toHaveBeenCalledWith(expect.anything(), 'garments'));
  await waitFor(() => expect(alert.mock.calls[0]?.[0]).toBe('Export saved'));
  expect(String(alert.mock.calls[0]?.[1])).toContain('2 garments');

  // An empty log writes nothing and says so, rather than saving an empty file.
  mockExportCsv.mockResolvedValueOnce({ name: '', rows: 0 });
  await fireEvent.press(screen.getByText('Export wear log (CSV)'));
  await waitFor(() => expect(mockExportCsv).toHaveBeenCalledWith(expect.anything(), 'wears'));
  await waitFor(() => expect(alert.mock.calls[1]?.[0]).toBe('Nothing to export yet'));
  alert.mockRestore();
});

test('fly-to-closet: queued adds are capped and play only once', () => {
  takeFlights();
  flyToCloset();
  flyToCloset(12);
  expect(takeFlights()).toBe(3);
  expect(takeFlights()).toBe(0);
});

test('shuffle: draws a look from clean clothes and saves it as an outfit', async () => {
  await addGarments();
  await show(<ShuffleScreen />);
  await fireEvent.press(await screen.findByText('Save as outfit'));
  await waitFor(async () => expect(await mockDb.outfits.count()).toBe(1));
});

test('laundry: everything can be marked clean at once', async () => {
  await addGarments();
  await mockDb.garments.setLaundryMany(['g1'], NOW);
  await show(<LaundryScreen />);
  await fireEvent.press(await screen.findByText('Mark all clean'));
  expect(await screen.findByText('Nothing in the wash')).toBeTruthy();
});

test('garment: wore it today records the day, retiring keeps the record and can be undone', async () => {
  await addGarments();
  mockParams = { id: 'g1' };
  await show(<GarmentScreen />);
  await fireEvent.press(await screen.findByText('Wore it today'));
  await waitFor(async () => expect(await mockDb.planner.wornGarmentIds(toDateKey(new Date()))).toEqual(['g1']));
  await fireEvent.press(screen.getByText('Retire (sold or donated)'));
  await fireEvent.press(screen.getByText('Donated'));
  expect(await screen.findByText('Return to wardrobe')).toBeTruthy();
  expect(await mockDb.garments.count()).toBe(1);
  await fireEvent.press(screen.getByText('Return to wardrobe'));
  await waitFor(async () => expect(await mockDb.garments.count()).toBe(2));
});

test('declutter: keeping a piece takes it off the review list', async () => {
  await mockDb.garments.create({ id: 'old', class_id: 101, name: 'Dusty shirt', color: 'Navy', created_at: '2020-01-01T00:00:00.000Z', updated_at: NOW });
  await show(<DeclutterScreen />);
  await fireEvent.press(await screen.findByText('Keep for 6 months'));
  expect(await screen.findByText('Nothing to review')).toBeTruthy();
});

test('wishlist: a wish is saved and flags a similar garment already owned', async () => {
  await addGarments();
  await mockDb.wishlist.add({ id: 'w', name: 'Another shirt', class_id: 101, color: 'navy', price_cents: null, currency: null, note: null, created_at: NOW });
  await show(<WishlistScreen />);
  expect(await screen.findByText(/You already own 1 like this: Oxford shirt/)).toBeTruthy();
  await fireEvent.press(screen.getByText('I bought it'));
  expect(mockPush).toHaveBeenCalledWith('/garment/new?wishId=w');
});

test('insights: shows use and can share a summary without prices', async () => {
  await addGarments();
  const spy = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
  await show(<InsightsScreen />);
  expect(await screen.findByText('of your closet worn in 90 days')).toBeTruthy();
  await fireEvent.press(screen.getByText('Share summary'));
  expect(spy).toHaveBeenCalledWith({ message: expect.stringContaining('2 garments') });
  spy.mockRestore();
});

test('3D try-on: the outfit is put on the chosen body, and the choice is remembered', async () => {
  await addGarments();
  await mockDb.outfits.create({ id: 'o3', name: 'Daily', created_at: NOW, updated_at: NOW }, ['g1', 'g2']);
  mockParams = { outfit: 'o3' };
  await show(<StudioScreen />);
  await waitFor(() => expect(mockMannequin.mock.lastCall?.[0].items.map((i: { shape: string }) => i.shape).sort()).toEqual(['tee', 'trousers']));
  await fireEvent.press(screen.getByText('Tall'));
  await waitFor(async () => expect(await mockDb.prefs.get('body_model')).toBe('tall'));
  expect(mockMannequin.mock.lastCall?.[0].body.id).toBe('tall');
});
