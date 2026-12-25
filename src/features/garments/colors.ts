export interface ColorSwatch {
  name: string;
  hex: string;
}

/** A compact, common garment-colour palette. The stored value is the colour NAME (human, searchable). */
export const COLOR_SWATCHES: ColorSwatch[] = [
  { name: 'Black', hex: '#111318' },
  { name: 'White', hex: '#F5F5F7' },
  { name: 'Grey', hex: '#9CA3AF' },
  { name: 'Navy', hex: '#1E3A5F' },
  { name: 'Blue', hex: '#3B82F6' },
  { name: 'Teal', hex: '#0F9B8E' },
  { name: 'Green', hex: '#2FA84F' },
  { name: 'Olive', hex: '#6B7A3A' },
  { name: 'Yellow', hex: '#EAB308' },
  { name: 'Orange', hex: '#EA7317' },
  { name: 'Red', hex: '#DC2626' },
  { name: 'Pink', hex: '#EC9BB6' },
  { name: 'Purple', hex: '#7C3AED' },
  { name: 'Brown', hex: '#7C4A2D' },
  { name: 'Beige', hex: '#D8C4A0' },
  { name: 'Cream', hex: '#F1E8D0' },
  { name: 'Khaki', hex: '#A3946B' },
  { name: 'Maroon', hex: '#7A1F2B' },
];
