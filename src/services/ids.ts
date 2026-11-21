/**
 * Local ID generation. Pure JS (no native crypto dependency) so it works in Hermes, web, and node tests.
 * RFC-4122-shaped v4 UUID; sufficient for local-first row identity.
 */
export function newId(): string {
  let out = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      out += '-';
    } else if (i === 14) {
      out += '4';
    } else if (i === 19) {
      out += ((Math.random() * 4) | 8).toString(16);
    } else {
      out += ((Math.random() * 16) | 0).toString(16);
    }
  }
  return out;
}

export function nowIso(): string {
  return new Date().toISOString();
}
