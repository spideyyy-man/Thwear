/** What the web views (3D try-on, shared picture) need of a garment: they cannot read files themselves. */
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { COLOR_SWATCHES } from '../garments/colors';

/** A small JPEG of a stored photo as a data: URI, or null when the file is missing. */
export async function photoData(path: string, width: number): Promise<string | null> {
  try {
    const image = await ImageManipulator.manipulate(path).resize({ width }).renderAsync();
    const { base64 } = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: true });
    return base64 ? `data:image/jpeg;base64,${base64}` : null;
  } catch {
    return null; // a missing photo still leaves the garment its colour
  }
}

/** The stored colour name as a hex value, or a plain cloth tone when it is not one of ours. */
export const garmentHex = (color: string | null) =>
  COLOR_SWATCHES.find((c) => c.name.toLowerCase() === color?.trim().toLowerCase())?.hex ?? '#b8afa3';
