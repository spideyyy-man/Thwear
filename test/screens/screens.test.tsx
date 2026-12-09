/** Screens rendered against a real (in-memory) database; only navigation and the provider are faked. */
import React from 'react';
import { Alert } from 'react-native';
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
import { UndoProvider } from '../../src/components/Undo';
import { flyToCloset, takeFlights } from '../../src/components/motion';
import HomeScreen from '../../app/(tabs)/index';
import ClosetScreen from '../../app/(tabs)/closet';
import OutfitsScreen from '../../app/(tabs)/create';
import PlanScreen from '../../app/(tabs)/plan';
import GarmentScreen from '../../app/garment/[id]';

// A loaded or slow machine can take well over the 1 s default to settle a screen.
configure({ asyncUtilTimeout: 15000 });

const mockPush = jest.fn();
let mockParams: Record<string, string> = {};
let mockDb: Awaited<ReturnType<typeof makeDb>>;

jest.mock('../../src/providers/DatabaseProvider', () => ({ useDb: () => mockDb }));
jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual('react');
  return {
    useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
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

test('closet: search narrows the grid and filters open in one panel', async () => {
  await addGarments();
  await show(<ClosetScreen />);
  expect(await screen.findByText('2 garments')).toBeTruthy();
  await fireEvent.changeText(screen.getByLabelText('Search name, colour, brand or type'), 'oxford');
  expect(await screen.findByText('1 garment')).toBeTruthy();
  await fireEvent.press(screen.getByText('Filter'));
  expect(await screen.findByText('Show garments')).toBeTruthy();
});

test('garment: shows details first, then favourite and laundry are saved', async () => {
  await addGarments();
  mockParams = { id: 'g1' };
  await show(<GarmentScreen />);
  expect(await screen.findByText('Oxford shirt')).toBeTruthy();
  expect(screen.queryByText('Save changes')).toBeNull();
  await fireEvent.press(screen.getByLabelText('Add to favourites'));
  await waitFor(async () => expect((await mockDb.garments.getById('g1'))?.favorite).toBe(1));
  await fireEvent.press(await screen.findByText('In laundry'));
  await waitFor(async () => expect((await mockDb.garments.getById('g1'))?.available).toBe(0));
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

test('plan: choosing an outfit plans the day without marking it worn', async () => {
  await addGarments();
  await mockDb.outfits.create({ id: 'o1', name: 'Office', created_at: NOW, updated_at: NOW }, ['g1', 'g2']);
  await show(<PlanScreen />);
  await fireEvent.press(await screen.findByText('Choose outfit'));
  await fireEvent.press(await screen.findByText('Office'));
  await waitFor(async () => expect((await mockDb.planner.upcoming('2000-01-01')).length).toBe(1));
  expect(await mockDb.planner.history()).toEqual([]);
});

test('fly-to-closet: queued adds are capped and play only once', () => {
  takeFlights();
  flyToCloset();
  flyToCloset(12);
  expect(takeFlights()).toBe(3);
  expect(takeFlights()).toBe(0);
});
