// SDK 58: the functional file API (readAsStringAsync/EncodingType) lives on `/legacy`.
import * as FileSystem from 'expo-file-system/legacy';
import * as Crypto from 'expo-crypto';

/**
 * Content fingerprint of an image file (SHA-256 of its bytes). Same bytes -> same hash, so the
 * ingestion UNIQUE(content_hash) index prevents importing the same photo twice.
 */
export async function hashFile(uri: string): Promise<string> {
  const base64 = await FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, base64);
}
