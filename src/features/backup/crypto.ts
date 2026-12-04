/**
 * Password protection for backups. Standard primitives from @noble: scrypt turns the password into a
 * key, XChaCha20-Poly1305 encrypts 1 MB chunks and detects any change. The chunk number is in the
 * nonce and "is this the last one" is authenticated, so chunks cannot be reordered or cut off.
 * Layout: "WOSENC01" | log2(N) | salt(16) | nonce prefix(16) | chunks (data + 16-byte tag).
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import type { ByteReader, ByteWriter } from './zip';

export const PASSWORD_MIN = 8;
const MAGIC = new TextEncoder().encode('WOSENC01');
const HEADER = MAGIC.length + 1 + 16 + 16;
const CHUNK = 1 << 20;
const TAG = 16;
const DEFAULT_LOG_N = 15; // 32 MB of memory per guess; a few seconds on a phone

const derive = (password: string, salt: Uint8Array, logN: number) =>
  scryptAsync(password.normalize('NFKC'), salt, { N: 2 ** logN, r: 8, p: 1, dkLen: 32 });

function cipher(key: Uint8Array, header: Uint8Array, index: number, last: boolean) {
  const nonce = new Uint8Array(24);
  nonce.set(header.subarray(MAGIC.length + 17), 0);
  new DataView(nonce.buffer).setUint32(16, index, true);
  const aad = new Uint8Array(HEADER + 1);
  aad.set(header);
  aad[HEADER] = last ? 1 : 0;
  return xchacha20poly1305(key, nonce, aad);
}

export async function isEncrypted(r: ByteReader): Promise<boolean> {
  if (r.size < HEADER + TAG) return false;
  const start = await r.read(0, MAGIC.length);
  return MAGIC.every((b, i) => start[i] === b);
}

/** Wrap a writer so everything written is encrypted. Call finish() after the last write. */
export async function encryptingWriter(
  out: ByteWriter,
  password: string,
  random: (n: number) => Uint8Array,
  logN = DEFAULT_LOG_N,
): Promise<ByteWriter & { finish(): Promise<void> }> {
  if (password.length < PASSWORD_MIN) throw new Error(`Use a password of at least ${PASSWORD_MIN} characters.`);
  const header = new Uint8Array(HEADER);
  header.set(MAGIC);
  header[MAGIC.length] = logN;
  header.set(random(32), MAGIC.length + 1);
  const key = await derive(password, header.slice(MAGIC.length + 1, MAGIC.length + 17), logN);
  await out.write(header);

  const buffer = new Uint8Array(CHUNK);
  let used = 0;
  let index = 0;
  const flush = async (last: boolean) => {
    await out.write(cipher(key, header, index++, last).encrypt(buffer.slice(0, used)));
    used = 0;
  };
  return {
    async write(bytes) {
      for (let at = 0; at < bytes.length; ) {
        // A full buffer is only sent once more data proves it was not the last chunk.
        if (used === CHUNK) await flush(false);
        const n = Math.min(CHUNK - used, bytes.length - at);
        buffer.set(bytes.subarray(at, at + n), used);
        used += n;
        at += n;
      }
    },
    finish: () => flush(true),
  };
}

/** A reader over the decrypted contents. Throws on a wrong password or a damaged or cut-off file. */
export async function decryptingReader(source: ByteReader, password: string): Promise<ByteReader> {
  if (!(await isEncrypted(source))) throw new Error('This file is not a password-protected backup.');
  const header = (await source.read(0, HEADER)).slice();
  const logN = header[MAGIC.length]!;
  // The file chooses the cost, so bound it: a crafted value must not exhaust memory.
  if (logN < 4 || logN > 17) throw new Error('Backup is corrupt: unreadable header.');
  const key = await derive(password, header.slice(MAGIC.length + 1, MAGIC.length + 17), logN);

  const body = source.size - HEADER;
  const count = Math.ceil(body / (CHUNK + TAG));
  const size = body - count * TAG;
  let cached = -1;
  let plain: Uint8Array = new Uint8Array(0);
  const chunk = async (i: number) => {
    if (i !== cached) {
      const length = Math.min(CHUNK + TAG, body - i * (CHUNK + TAG));
      const sealed = await source.read(HEADER + i * (CHUNK + TAG), length);
      try {
        plain = cipher(key, header, i, i === count - 1).decrypt(sealed);
      } catch {
        throw new Error('Wrong password, or the backup is damaged.');
      }
      cached = i;
    }
    return plain;
  };
  // The first chunk proves the password; the last proves nothing was cut off.
  await chunk(0);
  await chunk(count - 1);

  return {
    size,
    async read(offset, length) {
      const out = new Uint8Array(Math.max(0, Math.min(length, size - offset)));
      for (let done = 0; done < out.length; ) {
        const at = offset + done;
        const data = await chunk(Math.floor(at / CHUNK));
        const part = data.subarray(at % CHUNK, (at % CHUNK) + (out.length - done));
        if (part.length === 0) throw new Error('Backup is corrupt: it ends early.');
        out.set(part, done);
        done += part.length;
      }
      return out;
    },
  };
}
