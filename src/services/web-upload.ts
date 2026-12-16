/**
 * Servicios → HTTP → Subir archivos: what a web server's folder accepts from the user's computer. Known web types only
 * (HTML, CSS, JavaScript and images), each small enough for the web and for a saved lab (the file limit of the
 * simulated disks), and pictures no larger than a full HD screen. An image is kept as a byte string (mime.ts).
 */
import { t } from '../i18n/t.ts';
import { MAX_FILE } from '../bash/vfs.ts';
import { isBinaryType, mimeOf } from '../web/mime.ts';

export const UPLOAD_EXTENSIONS = ['html', 'htm', 'css', 'js', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico'] as const;
/** Largest side of an uploaded picture, in pixels (a full HD screen). */
export const MAX_IMAGE_SIDE = 1920;
/** All the web files together: a saved lab must still fit in the browser's storage. */
export const MAX_WEB_TOTAL = 2 * 1024 * 1024;

const extension = (name: string): string => /\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? '';

/** Whether the file is a picture whose size in pixels must be checked (PNG, JPEG, GIF, WebP). */
export const needsDimensions = (name: string): boolean => ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(extension(name));

/** Why a file may not be uploaded (null: it may): its type and size. */
export function checkUpload(name: string, bytes: number): string | null {
  if (!(UPLOAD_EXTENSIONS as readonly string[]).includes(extension(name))) return t('web.up.type', { name, types: UPLOAD_EXTENSIONS.join(', ') });
  if (bytes > MAX_FILE) return t('web.up.big', { name, max: String(MAX_FILE / 1024) });
  return null;
}

/** Why a picture may not be uploaded (null: it may): it did not decode (no size), or it is too large for the web. */
export function checkPixels(name: string, pixels: { readonly width: number; readonly height: number } | undefined): string | null {
  if (!pixels || pixels.width < 1 || pixels.height < 1) return t('web.up.notImage', { name });
  if (Math.max(pixels.width, pixels.height) > MAX_IMAGE_SIDE) return t('web.up.pixels', { name, width: String(pixels.width), height: String(pixels.height), max: String(MAX_IMAGE_SIDE) });
  return null;
}

/** A file's bytes as the server keeps them: UTF-8 text, or one character per byte for an image. */
export function uploadContent(name: string, bytes: Uint8Array): string {
  if (!isBinaryType(mimeOf(name))) return new TextDecoder().decode(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
}
