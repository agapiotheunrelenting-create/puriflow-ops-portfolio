import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../lib/errors.js';

/**
 * v161 (OWASP: unrestricted file upload) — a file is what it says it is.
 *
 * Photos and PDFs come in as data URLs (a receipt, a proof of payment, a signature, a supplier's invoice, a request
 * from the customer's own page). Each route checked the label ("data:image/jpeg"), which the sender writes. This
 * checks the file's first bytes against that label, once, for every request, wherever in the body it sits, so a
 * page or a script cannot send something else dressed as a photo. Kinds not listed here (Word, Excel) are checked
 * where they are kept (routes/officeDocuments.ts, routes/library.ts).
 */
const MAGIC: Record<string, (b: Buffer) => boolean> = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  /* A PDF's header may come after a little leading junk: the format allows it within the first 1,024 bytes. */
  'application/pdf': (b) => b.subarray(0, 1024).includes('%PDF-')
};
const DATA_URL = /^data:([a-z]+\/[a-z0-9.+-]+);base64,/i;

const PHOTOS = ['image/jpeg', 'image/png', 'image/webp'];

/** Whether a data URL's bytes match its label; true for a kind this does not know. */
export function fileIsWhatItSays(dataUrl: string): boolean {
  const m = DATA_URL.exec(dataUrl);
  if (!m) return true;
  const label = m[1]!.toLowerCase();
  const check = MAGIC[label];
  if (!check) return true;
  /* Only the start is decoded: 2,048 characters of base64 are 1,536 bytes. */
  const head = Buffer.from(dataUrl.slice(m[0].length, m[0].length + 2048), 'base64');
  /* A real photo under another photo's label (a JPEG saved as ".png" is labelled PNG by the browser) is still a photo. */
  return PHOTOS.includes(label) ? PHOTOS.some((k) => MAGIC[k]!(head)) : check(head);
}

function firstWrong(v: unknown, depth = 0): boolean {
  if (depth > 6 || v === null || v === undefined) return false;
  if (typeof v === 'string') return v.startsWith('data:') && !fileIsWhatItSays(v);
  if (Array.isArray(v)) return v.some((x) => firstWrong(x, depth + 1));
  if (typeof v === 'object') return Object.values(v as Record<string, unknown>).some((x) => firstWrong(x, depth + 1));
  return false;
}

export function checkFiles(req: Request, _res: Response, next: NextFunction) {
  if (req.body && typeof req.body === 'object' && firstWrong(req.body)) {
    throw new ApiError(400, 'invalid_file', 'That file is not a real photo or PDF. Attach the photo or PDF itself.');
  }
  next();
}
