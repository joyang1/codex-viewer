import { Decompress } from 'fzstd';

// Node 18/20 have no native Zstd. Bound the decoder's window *before*
// fzstd allocates it, and bound each emitted block even for unsized frames.
export function decodeZstdFrame(bytes, { maxOutputLength }) {
  function limit() {
    throw Object.assign(new Error('Zstd capture exceeds decoding limit'), { code: 'ERR_BUFFER_TOO_LARGE' });
  }
  if (bytes.length < 6 || bytes.readUInt32LE() !== 0xfd2fb528) throw new Error('Invalid Zstd frame');
  const descriptor = bytes[4];
  const single = Boolean(descriptor & 32);
  if (!single) {
    const window = 2 ** (10 + (bytes[5] >> 3)) * (1 + (bytes[5] & 7) / 8);
    if (window > Math.max(maxOutputLength, 8 * 1024 * 1024)) limit();
  }
  const sizeLength = [Number(single), 2, 4, 8][descriptor >> 6];
  let offset = (single ? 5 : 6) + [0, 1, 2, 4][descriptor & 3];
  const expected = sizeLength === 8 ? Number(bytes.readBigUInt64LE(offset))
    : sizeLength ? bytes.readUIntLE(offset, sizeLength) + (sizeLength === 2 ? 256 : 0) : null;
  if (expected > maxOutputLength) limit();
  offset += sizeLength;
  // Only decode one frame: concatenation could introduce an unchecked window.
  let header;
  do {
    header = bytes.readUIntLE(offset, 3);
    const kind = (header >> 1) & 3;
    if (kind === 3 || header >> 3 > 131072) throw new Error('Invalid Zstd block');
    offset += 3 + (kind === 1 ? 1 : header >> 3);
  } while (!(header & 1));
  if (offset + (descriptor & 4 ? 4 : 0) !== bytes.length) throw new Error('Expected one complete Zstd frame');
  const parts = [];
  let length = 0;
  new Decompress(chunk => {
    length += chunk.length;
    if (length > maxOutputLength) limit();
    parts.push(chunk);
  }).push(bytes, true);
  if (expected != null && length !== expected) throw new Error('Incorrect Zstd content size');
  return Buffer.concat(parts, length);
}
