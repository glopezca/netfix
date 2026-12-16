/**
 * Media types by file extension (Apache's mime.types, the ones a web lab uses), and how the browser shows a binary
 * body. A binary file (an image) is kept as a byte string: one character per byte, 0-255.
 */
const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=UTF-8', htm: 'text/html; charset=UTF-8', css: 'text/css', js: 'text/javascript', json: 'application/json',
  txt: 'text/plain; charset=UTF-8', xml: 'text/xml', svg: 'image/svg+xml', md: 'text/markdown', csv: 'text/csv',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/vnd.microsoft.icon',
};

/** The Content-Type of a file name ('text/plain' for an unknown extension, as Apache's DefaultType used to be). */
export function mimeOf(name: string): string {
  return TYPES[/\.(\w+)$/.exec(name)?.[1]?.toLowerCase() ?? ''] ?? 'text/plain; charset=UTF-8';
}

/** A body that is bytes, not text: the raster images (SVG is text). */
export function isBinaryType(type: string): boolean {
  return /^image\//i.test(type) && !/svg/i.test(type);
}

/** The largest picture drawn: an upload's limit (MAX_FILE, 256 KiB) with room for a server's own files. */
const MAX_IMAGE_BYTES = 512 * 1024;

/** An image body as a data: URL for an <img>; null if it is not an image. */
export function imageDataUrl(body: string, type: string): string | null {
  const mime = type.split(';')[0]?.trim().toLowerCase() ?? '';
  // a picture larger than any upload (a hand-made lab): not drawn, so it cannot hold up the page
  if (!mime.startsWith('image/') || body.length > MAX_IMAGE_BYTES) return null;
  if (!isBinaryType(mime)) return `data:${mime};charset=utf-8,${encodeURIComponent(body)}`;
  if (/[^\x00-\xff]/.test(body)) return null; // not a byte string: it was never an image
  return `data:${mime};base64,${btoa(body)}`;
}
