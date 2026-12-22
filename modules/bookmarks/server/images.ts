/*
 * Picture bytes: what they really are (never trust a Content-Type), how big
 * they are (so the grid can reserve the right height), and the PNG inside a
 * favicon.ico. Only types /api/files serves inline are kept.
 */

export type ImageType = "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/avif";

export interface ImageInfo {
  type: ImageType;
  width: number;
  height: number;
}

const be16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const be32 = (b: Uint8Array, i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const le16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const le24 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const le32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

/** Type and size from the bytes, or null when it isn't a picture we keep. */
export function sniffImage(b: Uint8Array): ImageInfo | null {
  if (b.length < 16) return null;
  // PNG
  if (b[0] === 0x89 && ascii(b, 1, 3) === "PNG") return { type: "image/png", width: be32(b, 16), height: be32(b, 20) };
  // GIF
  if (ascii(b, 0, 4) === "GIF8") return { type: "image/gif", width: le16(b, 6), height: le16(b, 8) };
  // WebP
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") {
    const chunk = ascii(b, 12, 4);
    if (chunk === "VP8X") return { type: "image/webp", width: le24(b, 24) + 1, height: le24(b, 27) + 1 };
    if (chunk === "VP8 " && b.length > 30) return { type: "image/webp", width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
    if (chunk === "VP8L" && b.length > 25) {
      const bits = le32(b, 21);
      return { type: "image/webp", width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    return { type: "image/webp", width: 0, height: 0 };
  }
  // AVIF (ISO BMFF with an avif/avis brand)
  if (ascii(b, 4, 4) === "ftyp" && /avi[fs]/.test(ascii(b, 8, Math.min(32, be32(b, 0) - 8)))) {
    const at = findBox(b, "ispe");
    return { type: "image/avif", width: at > 0 ? be32(b, at + 12) : 0, height: at > 0 ? be32(b, at + 16) : 0 };
  }
  // JPEG: walk the segments to the frame header
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = be16(b, i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { type: "image/jpeg", width: be16(b, i + 7), height: be16(b, i + 5) };
      }
      i += 2 + len;
    }
    return { type: "image/jpeg", width: 0, height: 0 };
  }
  return null;
}

function findBox(b: Uint8Array, name: string): number {
  const limit = Math.min(b.length - 20, 64 * 1024);
  for (let i = 0; i < limit; i++) if (b[i] === name.charCodeAt(0) && ascii(b, i, 4) === name) return i - 4;
  return -1;
}

/** The largest PNG stored inside a .ico file (modern favicons embed one), or null. */
export function pngFromIco(b: Uint8Array): Uint8Array | null {
  if (b.length < 22 || le16(b, 0) !== 0 || le16(b, 2) !== 1) return null;
  const count = Math.min(le16(b, 4), 64);
  let best: { size: number; off: number; len: number } | null = null;
  for (let n = 0; n < count; n++) {
    const e = 6 + n * 16;
    if (e + 16 > b.length) break;
    const size = b[e] || 256;
    const len = le32(b, e + 8);
    const off = le32(b, e + 12);
    if (off + len > b.length || len < 16) continue;
    if (b[off] !== 0x89 || ascii(b, off + 1, 3) !== "PNG") continue;
    if (!best || size > best.size) best = { size, off, len };
  }
  return best ? b.slice(best.off, best.off + best.len) : null;
}

export const EXT: Record<ImageType, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/avif": "avif" };
