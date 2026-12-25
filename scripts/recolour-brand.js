// Repaints the icon in the theme colours, keeping its shape, and makes the splash pictures from it. Safe to run again.
// Run: node scripts/recolour-brand.js, then prebuild so the native copies are remade.
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const VIOLET = '#5B3DF5';
const asset = (name) => path.join(__dirname, '..', 'assets', name + '.png');
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function repaint(name, paint) {
  const file = asset(name);
  const png = PNG.sync.read(fs.readFileSync(file));
  const at = (x, y) => [...png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3)];
  const colour = paint(at);
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) png.data.set(colour(x, y), (y * png.width + x) * 4);
  }
  // 2 is opaque RGB, as the app icon has always been; 6 keeps the transparency of the others.
  fs.writeFileSync(file, PNG.sync.write(png, { colorType: name === 'icon' ? 2 : 6 }));
}

// The icon is opaque: how far a pixel sits between background and shirt gives its smooth edge.
repaint('icon', (at) => {
  const back = at(0, 0), ink = at(512, 700), from = rgb(VIOLET), to = rgb('#FFFFFF');
  return (x, y) => {
    const t = Math.min(1, Math.max(0, (at(x, y)[0] - back[0]) / (ink[0] - back[0])));
    return from.map((c, i) => Math.round(c + (to[i] - c) * t));
  };
});
repaint('adaptive-icon', () => () => rgb('#FFFFFF'));

// The splash shows the mark alone, cut from the launcher foreground and centred with some air around it.
const icon = PNG.sync.read(fs.readFileSync(asset('adaptive-icon')));
let [left, top, right, bottom] = [icon.width, icon.height, 0, 0];
for (let y = 0; y < icon.height; y++) {
  for (let x = 0; x < icon.width; x++) {
    if (icon.data[(y * icon.width + x) * 4 + 3] < 8) continue;
    [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + 1), Math.max(bottom, y + 1)];
  }
}
const [w, h] = [right - left, bottom - top];
for (const [name, colour] of [['splash-icon', VIOLET], ['splash-icon-dark', '#A996FF']]) {
  const side = Math.round(Math.max(w, h) * 1.3);
  const png = new PNG({ width: side, height: side });
  PNG.bitblt(icon, png, left, top, w, h, (side - w) >> 1, (side - h) >> 1);
  for (let i = 0; i < png.data.length; i += 4) png.data.set(rgb(colour), i);
  fs.writeFileSync(asset(name), PNG.sync.write(png));
}
