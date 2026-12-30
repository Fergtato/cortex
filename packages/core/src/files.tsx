import type { ImgHTMLAttributes } from "react";
import { api } from "./api";

/** Stored files are referenced as `cortex-file:<id>` in entity data. */
export const FILE_REF_PREFIX = "cortex-file:";

export function isFileRef(src: string | null | undefined): src is string {
  return !!src && src.startsWith(FILE_REF_PREFIX);
}

/** Uploads a file for the signed-in user and returns its `cortex-file:` ref. */
export async function uploadFile(file: Blob, name = "file"): Promise<string> {
  const form = new FormData();
  form.append("file", file, name);
  const { id } = await api<{ id: string }>("/files", { method: "POST", body: form });
  return FILE_REF_PREFIX + id;
}

/**
 * The URL an `<img>` can load for a stored src. Refs map to the server's file
 * route, which checks the session cookie, so no signed URLs are needed.
 * Data URLs and external URLs pass through unchanged.
 */
export function storedSrc(src: string | null | undefined): string | undefined {
  if (!src) return undefined;
  if (isFileRef(src)) return `/api/files/${encodeURIComponent(src.slice(FILE_REF_PREFIX.length))}`;
  return src;
}

/** Hook form kept for parity with v0 call sites. */
export const useStoredSrc = storedSrc;

/** Drop-in `<img>` that understands `cortex-file:` refs. */
export function StoredImg({
  src,
  ...rest
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & { src: string | undefined | null }) {
  const resolved = storedSrc(src);
  if (!resolved) return null;
  return <img src={resolved} {...rest} />;
}

/* ---- picking + downscaling images ---- */

// Images are uploaded to the Cortex server and entities store a
// `cortex-file:<id>` ref, rendered with <StoredImg>. Large images are
// downscaled in the browser first so a phone photo doesn't cost 8 MB.

const MAX_DIM = 1600;
const JPEG_QUALITY = 0.85;

export interface ImageOptions {
  /** Longest edge to keep, in pixels (default 1600). Use more for full-width banners. */
  maxDim?: number;
}

/** Downscales a picked image (if needed) and uploads it; returns its `cortex-file:` ref. */
export async function storeImageFile(file: File, opts: ImageOptions = {}): Promise<string> {
  const blob = await downscale(file, opts.maxDim ?? MAX_DIM);
  return uploadFile(blob, file.name || "image");
}

export interface PickImageOptions extends ImageOptions {
  /** Which way to open on (default "upload"). */
  tab?: "upload" | "link" | "search";
  /** Let several files be uploaded at once. */
  multiple?: boolean;
  /** File types the Upload tab takes (default images). */
  accept?: string;
  /** Hands over uploaded files as they are, for a caller that stores them itself. Nothing is resolved then. */
  onFiles?: (files: File[]) => void;
}

type Picker = (opts: PickImageOptions) => Promise<string[]>;
let picker: Picker | null = null;

/** The shell provides the dialog `pickImage()` opens; returns a cleanup. */
export function provideImagePicker(p: Picker): () => void {
  picker = p;
  return () => {
    if (picker === p) picker = null;
  };
}

/** Asks for pictures (upload, link or search) and resolves to their stored refs; empty when cancelled. */
export function pickImages(opts: PickImageOptions = {}): Promise<string[]> {
  return picker ? picker(opts) : Promise.resolve([]);
}

/** Asks for one picture; null when cancelled. */
export async function pickImage(opts: PickImageOptions = {}): Promise<string | null> {
  return (await pickImages({ ...opts, multiple: false }))[0] ?? null;
}

/** Resizes to at most `maxDim` on the long edge. GIF/SVG and small images pass through untouched. */
function downscale(file: File, maxDim: number): Promise<Blob> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return Promise.resolve(file);
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      if (scale >= 1) return resolve(file);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(file);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const mime = file.type === "image/png" ? "image/png" : "image/jpeg";
      canvas.toBlob((b) => resolve(b ?? file), mime, JPEG_QUALITY);
    };
    img.src = url;
  });
}
