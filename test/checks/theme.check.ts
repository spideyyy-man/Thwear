import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Check } from './run';

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

export default async function (check: Check) {
  await check('theme: text and control edges stay readable in light and dark', () => {
    // Read as text: the module imports React Native, which Node cannot load.
    const source = readFileSync(path.join(__dirname, '../../src/theme/index.ts'), 'utf8');
    for (const name of ['darkTheme', 'lightTheme']) {
      const block = source.split(`const ${name}`)[1]!.split('};')[0]!;
      const c = Object.fromEntries([...block.matchAll(/(\w+): '(#\w{6})'/g)].map((m) => [m[1]!, m[2]!]));
      const pairs: [string, string, number][] = [
        ...['bg', 'bgElevated', 'card'].flatMap((on) => [
          ...['text', 'muted', 'faint', 'accent', 'success', 'warn', 'danger'].map((ink): [string, string, number] => [ink, on, 4.5]),
          ['controlBorder', on, 3] as [string, string, number],
        ]),
        ['accent', 'accentSoft', 4.5],
        ['text', 'accentSoft', 4.5],
        ['muted', 'accentSoft', 4.5],
        ['onAccent', 'accent', 4.5],
        ['onAccent', 'danger', 4.5],
      ];
      for (const [ink, on, min] of pairs) {
        const got = contrast(c[ink]!, c[on]!);
        assert.ok(got >= min, `${name}: ${ink} on ${on} is ${got.toFixed(2)}, needs ${min}`);
      }
    }
  });
}
