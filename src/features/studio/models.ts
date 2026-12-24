/** The built-in 3D bodies and which 3D shape each kind of garment is drawn as. Pure data. */

export interface BodyModel {
  id: string;
  label: string;
  /** Metres. */
  height: number;
  /** Half-widths in metres. */
  shoulder: number;
  chest: number;
  waist: number;
  hip: number;
  thigh: number;
}

const body = (id: string, label: string, height: number, shoulder: number, chest: number, waist: number, hip: number, thigh: number): BodyModel =>
  ({ id, label, height, shoulder, chest, waist, hip, thigh });

export const BODY_MODELS: BodyModel[] = [
  body('slim', 'Slim', 1.74, 0.19, 0.14, 0.115, 0.15, 0.07),
  body('average', 'Average', 1.72, 0.21, 0.16, 0.135, 0.17, 0.085),
  body('athletic', 'Athletic', 1.78, 0.245, 0.18, 0.135, 0.165, 0.092),
  body('curvy', 'Curvy', 1.66, 0.2, 0.17, 0.13, 0.205, 0.102),
  body('plus', 'Plus', 1.7, 0.235, 0.215, 0.2, 0.225, 0.115),
  body('tall', 'Tall', 1.92, 0.22, 0.16, 0.135, 0.17, 0.085),
  body('petite', 'Petite', 1.55, 0.18, 0.14, 0.115, 0.155, 0.076),
];

export const bodyModel = (id: string | null | undefined): BodyModel => BODY_MODELS.find((m) => m.id === id) ?? BODY_MODELS[1]!;

export type Shape =
  | 'tank' | 'tee' | 'shirt' | 'vest' | 'jacket' | 'coat'
  | 'trousers' | 'shorts' | 'skirt' | 'dress' | 'gown' | 'kurta' | 'kurtaSet' | 'jumpsuit'
  | 'shoes' | 'hat' | 'bag' | 'belt' | 'scarf';

// Keyed by taxonomy class id. Anything absent (watch, glasses, gloves…) is too small to show.
const SHAPES: Record<Shape, number[]> = {
  tee: [101, 102, 105],
  tank: [106, 107, 502],
  shirt: [103, 104, 108, 109],
  vest: [306, 512],
  jacket: [301, 302, 304, 305],
  coat: [303, 307],
  trousers: [201, 202, 203, 205, 206, 208, 515],
  shorts: [204],
  skirt: [207, 513, 514],
  dress: [401, 403],
  jumpsuit: [402],
  gown: [501, 505, 506, 507],
  kurta: [504, 509, 511],
  kurtaSet: [503, 510],
  scarf: [508, 710],
  shoes: [601, 602, 603, 604, 605, 606, 607, 608, 609, 610, 611],
  bag: [701, 702, 703],
  belt: [704],
  hat: [708, 709],
};

export function shapeFor(classId: number | null): Shape | null {
  const found = Object.entries(SHAPES).find(([, ids]) => classId != null && ids.includes(classId));
  return found ? (found[0] as Shape) : null;
}
