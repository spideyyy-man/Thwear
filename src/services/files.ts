/** Device file helpers shared by backup and export. Local files only; nothing leaves the phone. */
import { File, FileMode } from 'expo-file-system';

/**
 * Copy one file to another 1 MB at a time, so a large archive or export is never held in memory
 * whole and the write goes through the same handle API on both plain and user-picked files.
 */
export function copyFileInChunks(from: File, to: File): void {
  const input = from.open(FileMode.ReadOnly);
  try {
    const output = to.open(FileMode.WriteOnly);
    try {
      for (let left = input.size ?? 0; left > 0; ) {
        const chunk = input.readBytesSync(Math.min(left, 1 << 20));
        if (chunk.length === 0) throw new Error('The file could not be read back completely.');
        output.writeBytesSync(chunk);
        left -= chunk.length;
      }
    } finally {
      output.close();
    }
  } finally {
    input.close();
  }
}
