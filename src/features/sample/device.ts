/** The sample wardrobe's pictures, copied into the app's photo folder like any other photo. */
import { Platform } from 'react-native';
import { Asset } from 'expo-asset';
import { ImageService } from '../../services/images';
import { toDateKey } from '../planner/dates';
import { addSample, hasSample, removeSample, type SampleKey, type SampleRepos } from './sample';

const PICTURES: Record<SampleKey, number> = {
  'tee-white': require('../../../assets/sample/tee-white.png'),
  'tee-navy': require('../../../assets/sample/tee-navy.png'),
  'shirt-blue': require('../../../assets/sample/shirt-blue.png'),
  'hoodie-grey': require('../../../assets/sample/hoodie-grey.png'),
  'jeans-blue': require('../../../assets/sample/jeans-blue.png'),
  'chinos-khaki': require('../../../assets/sample/chinos-khaki.png'),
  'shorts-olive': require('../../../assets/sample/shorts-olive.png'),
  'jacket-black': require('../../../assets/sample/jacket-black.png'),
  'coat-beige': require('../../../assets/sample/coat-beige.png'),
  'dress-maroon': require('../../../assets/sample/dress-maroon.png'),
  'skirt-black': require('../../../assets/sample/skirt-black.png'),
  'sneakers-white': require('../../../assets/sample/sneakers-white.png'),
};

export const loadSample = (repos: SampleRepos) =>
  addSample(
    repos,
    async (key, id) => {
      const asset = Asset.fromModule(PICTURES[key]);
      // The browser preview has no file system: point at the bundled picture itself.
      if (Platform.OS === 'web') return { path: asset.uri, bytes: null };
      await asset.downloadAsync();
      await ImageService.ensureDirs();
      // A name of its own each time: an earlier delete may still be clearing the old file.
      return ImageService.saveOriginal(asset.localUri ?? asset.uri, `${id}-${Date.now()}`);
    },
    toDateKey(new Date()),
  );

/** Resolves true when some pieces stayed because the user changed or uses them. */
export async function clearSample(repos: SampleRepos): Promise<boolean> {
  for (const path of await removeSample(repos)) await ImageService.deleteFile(path);
  return hasSample(repos.db);
}
